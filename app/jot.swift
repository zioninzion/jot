// jot as a Mac app: the live preview, with Vim as a strip of a few lines below it.
// The app runs bin/jot in a terminal of its own and hands the bytes to dist/term.html
// (xterm.js) directly, so nothing on the network can reach the terminal. The preview is the
// page live.mjs serves, on a port the app picks. bin/app builds and opens it.
// Without Vim (PlainWindow), the web app's editor works on the notes folder through desk.mjs.
import Cocoa
import WebKit

let info = Bundle.main.infoDictionary ?? [:]
// the jot folder; a packed app (bin/app) names none and has jot, and Node.js, inside it
let root = info["JotRoot"] as? String ?? Bundle.main.bundlePath + "/Contents/Resources/jot"
let node = info["JotRoot"] == nil ? Bundle.main.bundlePath + "/Contents/Helpers/node" : "node"
// `jot app ls grace` leaves its words in a file here; files from anywhere else are notes to open
let inbox = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/jot/open").resolvingSymlinksInPath()

// ── the look of Terminal ─────────────────────────────────────────────────
struct Look {
  var theme: [String: String] = ["background": "#1e1e1e", "foreground": "#e6e6e6"]
  var font = "Menlo", size = 13.0, meta = true

  /// Font and colors of the profile Terminal opens with
  init() {
    guard let all = UserDefaults(suiteName: "com.apple.Terminal"), let name = all.string(forKey: "Default Window Settings"),
          let set = (all.dictionary(forKey: "Window Settings")?[name]) as? [String: Any] else { return }
    func read<T: NSObject & NSCoding>(_ key: String, _ type: T.Type) -> T? {
      guard let data = set[key] as? Data else { return nil }
      return try? NSKeyedUnarchiver.unarchivedObject(ofClass: type, from: data)
    }
    func color(_ key: String, _ to: String) {
      guard let c = read(key, NSColor.self)?.usingColorSpace(.sRGB) else { return }
      theme[to] = String(format: "#%02x%02x%02x", Int(round(c.redComponent * 255)), Int(round(c.greenComponent * 255)), Int(round(c.blueComponent * 255)))
    }
    color("BackgroundColor", "background"); color("TextColor", "foreground"); color("CursorColor", "cursor"); color("SelectionColor", "selectionBackground")
    for c in ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"] {
      color("ANSI\(c)Color", c.lowercased()); color("ANSIBright\(c)Color", "bright\(c)")
    }
    if theme["cursor"] == nil { theme["cursor"] = theme["foreground"] }
    if let f = read("Font", NSFont.self) { if !f.fontName.hasPrefix(".") { font = f.fontName } else { font = "ui-monospace" }; size = Double(f.pointSize) }
    meta = set["useOptionAsMetaKey"] as? Bool ?? false
  }
}

// ── a program in a terminal ──────────────────────────────────────────────
final class Pty {
  let fd: Int32, pid: pid_t
  var onData: ((Data) -> Void)?, onEnd: ((Int32) -> Void)?
  private(set) var ended = false
  private let source: DispatchSourceRead
  private let out = DispatchQueue(label: "jot.pty.write")

  init?(_ argv: [String], env: [String: String], cols: Int, rows: Int) {
    var size = winsize(ws_row: UInt16(rows), ws_col: UInt16(cols), ws_xpixel: 0, ws_ypixel: 0), master: Int32 = -1
    // everything is made ready first: between fork and exec only plain system calls are safe
    var args = argv.map { strdup($0) } + [nil], vars = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
    defer { args.forEach { free($0) }; vars.forEach { free($0) } }
    let home = strdup(NSHomeDirectory()); defer { free(home) }
    let child = forkpty(&master, nil, nil, &size)
    if child < 0 { return nil }
    if child == 0 {
      for f in 3..<Int32(1024) { close(f) }
      chdir(home)
      execve(args[0], &args, &vars)
      _exit(127)
    }
    fd = master; pid = child
    _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
    source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: .main)
    source.setEventHandler { [weak self] in self?.read() }
    source.setCancelHandler { [fd] in close(fd) }
    source.resume()
  }
  private func read() {
    var buf = [UInt8](repeating: 0, count: 65536)
    let n = Darwin.read(fd, &buf, buf.count)
    if n > 0 { onData?(Data(buf[0..<n])); return }
    if n < 0 && (errno == EINTR || errno == EAGAIN) { return }
    ended = true
    source.cancel()
    let pid = self.pid
    DispatchQueue.global().async {
      var status: Int32 = 0
      waitpid(pid, &status, 0)
      DispatchQueue.main.async { self.onEnd?((status & 0x7f) == 0 ? (status >> 8) & 0xff : 128) }
    }
  }
  func write(_ data: Data) {
    if ended { return }
    out.async { [fd] in
      data.withUnsafeBytes { p in
        var at = 0
        while at < p.count {
          let n = Darwin.write(fd, p.baseAddress! + at, p.count - at)
          if n > 0 { at += n } else if errno != EINTR && errno != EAGAIN { return }
        }
      }
    }
  }
  func resize(cols: Int, rows: Int) {
    var size = winsize(ws_row: UInt16(rows), ws_col: UInt16(cols), ws_xpixel: 0, ws_ypixel: 0)
    if !ended { _ = ioctl(fd, TIOCSWINSZ, &size) }
  }
}

func freePort() -> Int {
  let s = socket(AF_INET, SOCK_STREAM, 0); defer { close(s) }
  var a = sockaddr_in(), len = socklen_t(MemoryLayout<sockaddr_in>.size)
  a.sin_family = sa_family_t(AF_INET); a.sin_addr.s_addr = inet_addr("127.0.0.1")
  return withUnsafeMutablePointer(to: &a) { p in
    p.withMemoryRebound(to: sockaddr.self, capacity: 1) { q in
      bind(s, q, len) == 0 && getsockname(s, q, &len) == 0
    } ? Int(UInt16(bigEndian: p.pointee.sin_port)) : 4748
  }
}

/// Serves the built pages in dist/ to the terminal half
final class Files: NSObject, WKURLSchemeHandler {
  func webView(_ w: WKWebView, start task: WKURLSchemeTask) {
    let url = task.request.url!, base = URL(fileURLWithPath: root + "/dist").resolvingSymlinksInPath()
    let file = base.appendingPathComponent(url.path).resolvingSymlinksInPath()
    guard file.path.hasPrefix(base.path + "/"), let data = try? Data(contentsOf: file) else { return task.didFailWithError(URLError(.fileDoesNotExist)) }
    let type = ["html": "text/html", "js": "text/javascript", "css": "text/css"][file.pathExtension] ?? "application/octet-stream"
    task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": type + "; charset=utf-8"])!)
    task.didReceive(data); task.didFinish()
  }
  func webView(_ w: WKWebView, stop task: WKURLSchemeTask) {}
}

#if TEST
typealias WindowKind = TestWindow
#else
typealias WindowKind = NSWindow
#endif

/// A page on which PDFs and pictures from the Finder can be dropped (embed.mjs)
final class DropView: WKWebView {
  /// The paths, and the place in the page
  var onFiles: (([String], NSPoint) -> Void)?
  private func files(_ s: NSDraggingInfo) -> [String] {
    let all = s.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    return onFiles == nil ? [] : all.map(\.path)
  }
  override func draggingEntered(_ s: NSDraggingInfo) -> NSDragOperation { files(s).isEmpty ? super.draggingEntered(s) : .copy }
  override func draggingUpdated(_ s: NSDraggingInfo) -> NSDragOperation { files(s).isEmpty ? super.draggingUpdated(s) : .copy }
  override func prepareForDragOperation(_ s: NSDraggingInfo) -> Bool { files(s).isEmpty ? super.prepareForDragOperation(s) : true }
  override func performDragOperation(_ s: NSDraggingInfo) -> Bool {
    let all = files(s)
    if all.isEmpty { return super.performDragOperation(s) }
    var p = convert(s.draggingLocation, from: nil)
    if !isFlipped { p.y = bounds.height - p.y }
    onFiles?(all, p)
    return true
  }
  override func concludeDragOperation(_ s: NSDraggingInfo?) { if let s, !files(s).isEmpty { return }; super.concludeDragOperation(s) }
}

// ── one window ───────────────────────────────────────────────────────────
final class JotWindow: NSWindowController, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, NSSplitViewDelegate {
  static var all: [JotWindow] = []
  let term: DropView, preview: DropView, split = NSSplitView(), port = freePort(), args: [String], look = Look()
  var pty: Pty?, waiting = Data(), drawing = false, closing = false, started = Date(), titles: NSKeyValueObservation?
  var tall = false, windows = 1, others = 2, cell = 16.0, placing = false, snap: DispatchWorkItem?
  var onClosed: (() -> Void)?, path = "" // of the note open in Vim

  init(_ args: [String]) {
    self.args = args
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(Files(), forURLScheme: "jot-app")
    term = DropView(frame: .zero, configuration: config)
    preview = DropView(frame: .zero, configuration: WKWebViewConfiguration())
    let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1400, height: 900)
    let window = WindowKind(contentRect: NSRect(x: 0, y: 0, width: min(1500, screen.width * 0.92), height: min(950, screen.height * 0.9)),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.collectionBehavior.insert(.fullScreenPrimary)
    super.init(window: window)
    config.userContentController.add(Weak(self), name: "jot")
    preview.configuration.userContentController.add(Weak(self), name: "preview")
    window.title = "jot"; window.delegate = self; window.isReleasedWhenClosed = false
    window.minSize = NSSize(width: 500, height: 300); window.tabbingIdentifier = "jot"
    window.center(); window.setFrameAutosaveName("jot")
    if let last = JotWindow.all.last?.window { window.setFrameOrigin(NSPoint(x: last.frame.minX + 24, y: last.frame.minY - 24)) }
    split.isVertical = false; split.dividerStyle = .thin; split.delegate = self
    split.addArrangedSubview(preview); split.addArrangedSubview(term)
    window.contentView = split
    split.layoutSubtreeIfNeeded()
    layout()
    for v in [term, preview] { v.navigationDelegate = self; v.uiDelegate = self; v.underPageBackgroundColor = NSColor(white: 0.08, alpha: 1); v.setValue(false, forKey: "drawsBackground") }
    term.onFiles = { [weak self] files, _ in self?.drop(files, 0) }
    preview.onFiles = { [weak self] files, p in
      self?.preview.evaluateJavaScript("window.lineAt?.(\(p.x), \(p.y))") { line, _ in self?.drop(files, line as? Int ?? 0) }
    }
    window.backgroundColor = .windowBackgroundColor
    window.titlebarSeparatorStyle = .none
    window.titlebarAppearsTransparent = true
    if #available(macOS 26.0, *) { installPreviewTools() }
    titles = preview.observe(\.title) { [weak self] v, _ in self?.window?.title = v.title.flatMap { $0.isEmpty ? nil : $0.replacingOccurrences(of: ".md", with: "") } ?? "jot" }
    JotWindow.all.append(self)
    term.load(URLRequest(url: URL(string: "jot-app://app/term.html")!))
    showPreview()
  }
  required init?(coder: NSCoder) { fatalError() }

  // Native buttons float above the document and never send text into Vim.
  @available(macOS 26.0, *)
  private func installPreviewTools() {
    let glass = NSGlassEffectView()
    glass.cornerRadius = 21
    if #available(macOS 27.0, *) { glass.effectIsInteractive = true }
    let row = NSStackView()
    row.orientation = .horizontal
    row.spacing = 0
    row.edgeInsets = NSEdgeInsets(top: 3, left: 5, bottom: 3, right: 5)
    let items: [(String, String, Selector)] = [
      ("sidebar.left", "Outline (⇧⌘O)", #selector(toggleOutline)),
      ("folder", "Browse Notes (⌘O)", #selector(App.listNotes)),
      ("square.and.pencil", "New Note (⌘N)", #selector(App.newNote)),
      ("textformat.size", "Reading Settings", #selector(readingSettings))
    ]
    for (symbol, label, action) in items {
      let image = NSImage(systemSymbolName: symbol, accessibilityDescription: label) ?? NSImage()
      let button = NSButton(image: image, target: action == #selector(readingSettings) || action == #selector(toggleOutline) ? self : NSApp.delegate, action: action)
      button.isBordered = false
      button.imagePosition = .imageOnly
      button.toolTip = label
      button.widthAnchor.constraint(equalToConstant: 38).isActive = true
      button.heightAnchor.constraint(equalToConstant: 36).isActive = true
      row.addArrangedSubview(button)
    }
    glass.contentView = row
    preview.addSubview(glass)
    glass.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
      glass.topAnchor.constraint(equalTo: preview.topAnchor, constant: 12),
      glass.trailingAnchor.constraint(equalTo: preview.trailingAnchor, constant: -16),
      glass.widthAnchor.constraint(equalToConstant: 162),
      glass.heightAnchor.constraint(equalToConstant: 42)
    ])
  }
  @objc func toggleOutline(_ sender: Any?) {
    if preview.isHidden { togglePreview(sender) }
    preview.evaluateJavaScript("window.toggleOutline?.()")
  }
  @objc private func readingSettings(_ sender: Any?) {
    preview.evaluateJavaScript("document.querySelector('#reading summary')?.click()")
  }
  func webView(_ w: WKWebView, didFinish navigation: WKNavigation!) {
    if #available(macOS 26.0, *), w === preview {
      w.evaluateJavaScript("document.documentElement.classList.add('native-tools')")
    }
  }

  /// Files go into the note below this line, or below Vim's cursor for 0: live.mjs makes the lines, Vim writes them
  func drop(_ files: [String], _ line: Int) {
    var r = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/embed")!)
    r.httpMethod = "POST"; r.setValue("1", forHTTPHeaderField: "x-jot")
    r.httpBody = try? JSONSerialization.data(withJSONObject: ["files": files, "line": line] as [String: Any])
    URLSession.shared.dataTask(with: r).resume()
    window?.makeFirstResponder(term); term.evaluateJavaScript("focusTerm()")
  }

  /// The page is there once a note is open in Vim
  func showPreview() {
    let url = URL(string: "http://127.0.0.1:\(port)/")!
    URLSession.shared.dataTask(with: url) { [weak self] _, r, e in
      #if TEST
      if let e { print("preview:", (e as NSError).code, e.localizedDescription) }
      #endif
      let up = (r as? HTTPURLResponse)?.statusCode == 200
      DispatchQueue.main.asyncAfter(deadline: .now() + (up ? 0 : 0.25)) {
        guard let self, !self.closing else { return }
        if up { self.preview.load(URLRequest(url: url)) } else { self.showPreview() }
      }
    }.resume()
  }

  var fontSize: Double {
    get { let n = UserDefaults.standard.double(forKey: "size"); return n > 0 ? n : look.size }
    set { UserDefaults.standard.set(newValue, forKey: "size"); term.evaluateJavaScript("size(\(newValue))") }
  }

  // messages from the terminal page
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    // a point was clicked in the outline: the keys go on to Vim
    if m.name == "preview" {
      if let page = (m.body as? [String: Any])?["page"] as? String { return dress(page) }
      window?.makeFirstResponder(term); term.evaluateJavaScript("focusTerm()"); return
    }
    guard let d = m.body as? [String: Any] else { return }
    if let c = d["cell"] as? Double, c > 4 { cell = c; layout() }
    if let r = d["room"] as? String { return room(r) }
    if let p = d["path"] as? String { path = p; return }
    if d["loaded"] != nil {
      call("start(look)", ["look": ["theme": look.theme, "font": look.font, "size": fontSize, "meta": look.meta] as [String: Any]])
    } else if let s = d["data"] as? String { pty?.write(Data(s.utf8)) }
    else if let b = d["binary"] as? String, let data = Data(base64Encoded: b) { pty?.write(data) }
    else if let cols = d["cols"] as? Int, let rows = d["rows"] as? Int {
      if d["ready"] != nil && pty == nil { run(cols, rows) } else { pty?.resize(cols: cols, rows: rows) }
    }
  }
  /// The title bar takes the color of the page, and its title one that can be read on it. page: rgb(1, 2, 3)
  func dress(_ page: String) {
    let n = page.split { !$0.isNumber && $0 != "." }.compactMap { Double($0) }
    guard page.hasPrefix("rgb"), n.count >= 3 else { return }
    window?.backgroundColor = NSColor(srgbRed: n[0] / 255, green: n[1] / 255, blue: n[2] / 255, alpha: 1)
    window?.appearance = NSAppearance(named: n[0] * 0.3 + n[1] * 0.59 + n[2] * 0.11 < 128 ? .darkAqua : .aqua)
    preview.underPageBackgroundColor = window?.backgroundColor
  }
  // ── the height of the strip ──
  /// Lines of the note to show; dragging the divider changes it
  var lines: Int {
    get { let n = UserDefaults.standard.integer(forKey: "lines"); return n > 0 ? n : 5 }
    set { UserDefaults.standard.set(newValue, forKey: "lines") }
  }
  let edges = 16.0 // around the text, see term.css
  func layout() {
    if preview.isHidden { return }
    let most = split.bounds.height * 0.7, rows = tall ? 28 : windows * lines + others
    placing = true
    split.setPosition(split.bounds.height - split.dividerThickness - min(most, Double(rows) * cell + edges), ofDividerAt: 0)
    placing = false
  }
  func splitView(_ s: NSSplitView, shouldAdjustSizeOfSubview v: NSView) -> Bool { v !== term }
  func splitViewDidResizeSubviews(_ n: Notification) {
    // the user moved the divider: whole lines, and remembered
    guard n.userInfo?["NSSplitViewDividerIndex"] != nil, mouseDown(), !placing, !tall, !preview.isHidden else { return }
    lines = max(1, Int(((term.frame.height - edges) / cell - Double(others)) / Double(windows) + 0.5))
    snap?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.layout() }
    snap = w; DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: w)
  }
  var mouseDown = { NSEvent.pressedMouseButtons & 1 == 1 }
  func room(_ s: String) {
    tall = s == "tall"
    let n = s.split(separator: ";").compactMap { Int($0) }
    if n.count == 2 { windows = max(1, min(n[0], 6)); others = max(0, min(n[1], 12)) }
    layout()
  }

  func call(_ js: String, _ with: [String: Any] = [:], then: (() -> Void)? = nil) {
    term.callAsyncJavaScript("await " + js, arguments: with, in: nil, in: .page) { _ in then?() }
  }

  func run(_ cols: Int, _ rows: Int) {
    var env = ProcessInfo.processInfo.environment
    env["TERM"] = "xterm-256color"; env["TERM_PROGRAM"] = "jot"; env["JOT_WINDOW"] = String(port)
    if env["LANG"] == nil { env["LANG"] = "en_US.UTF-8" }
    // a login shell, for the PATH set there: Finder starts apps without it
    let shell = env["SHELL"].flatMap { $0.hasSuffix("zsh") || $0.hasSuffix("bash") ? $0 : nil } ?? "/bin/zsh"
    started = Date()
    pty = Pty([shell, "-l", "-i", "-c", "exec \"$0\" \"$@\"", root + "/bin/jot"] + args, env: env, cols: cols, rows: rows)
    guard let pty else { return }
    pty.onData = { [weak self] d in self?.waiting.append(d); self?.draw() }
    pty.onEnd = { [weak self] status in
      guard let self else { return }
      if status != 0 && !self.closing && Date().timeIntervalSince(self.started) < 5 {
        self.waiting.append(Data("\r\n\u{1b}[2mjot stopped (\(status)). Close this window with Cmd-W.\u{1b}[0m\r\n".utf8)); self.draw()
      } else { self.shut() }
    }
    window?.makeFirstResponder(term)
  }
  func draw() {
    if drawing || waiting.isEmpty { return }
    drawing = true
    let part = waiting.base64EncodedString(); waiting = Data()
    call("put(part)", ["part": part]) { [weak self] in self?.drawing = false; self?.draw() }
  }

  // ── closing: Vim saves and quits first ──
  func windowShouldClose(_ w: NSWindow) -> Bool { finish(); return false }
  func finish() {
    guard let pty, !pty.ended else { return shut() }
    if closing { return }
    closing = true
    pty.write(Data([0x1b])) // out of a list or a question
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { pty.write(Data([0x1c, 0x0e]) + Data(":wqa\r".utf8)) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
      guard let self, !pty.ended, let w = self.window else { return }
      let a = NSAlert()
      a.messageText = "Vim did not quit"; a.informativeText = "Something in it is not saved, or it is asking a question."
      a.addButton(withTitle: "Go Back"); a.addButton(withTitle: "Close Anyway")
      a.beginSheetModal(for: w) { r in
        self.closing = false; if r != .alertSecondButtonReturn { self.onClosed = nil }
        if r == .alertSecondButtonReturn { kill(pty.pid, SIGHUP); self.shut() } else { delegate.quitting = false }
      }
    }
  }
  func shut() {
    closing = true
    term.configuration.userContentController.removeAllScriptMessageHandlers()
    preview.stopLoading(); preview.loadHTMLString("", baseURL: nil)
    onClosed?(); onClosed = nil // before this window goes: the app quits with the last one
    window?.orderOut(nil); window?.close()
    JotWindow.all.removeAll { $0 === self }
    (NSApp.delegate as? App)?.closed()
  }

  // ── links open in the browser ──
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? { outside(a.request.url); return nil }
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    let u = a.request.url
    if u?.scheme == "jot-app" || u?.absoluteString == "about:blank" || (u?.host == "127.0.0.1" && u?.port == port) { return decisionHandler(.allow) }
    if a.navigationType == .linkActivated { outside(u) }
    decisionHandler(.cancel)
  }
  func outside(_ u: URL?) { if let u, ["http", "https", "mailto"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) } }

  func splitView(_ s: NSSplitView, constrainMinCoordinate p: CGFloat, ofSubviewAt i: Int) -> CGFloat { 100 }
  func splitView(_ s: NSSplitView, constrainMaxCoordinate p: CGFloat, ofSubviewAt i: Int) -> CGFloat { s.bounds.height - cell - edges }
  func windowDidBecomeKey(_ n: Notification) { window?.makeFirstResponder(term); term.evaluateJavaScript("focusTerm()") }

  // ── menu ──
  /// The same note without Vim, once Vim has saved and quit
  @objc func switchEditor(_ s: Any?) {
    if closing { return }
    PlainWindow.wanted = true
    onClosed = { [weak self] in delegate.open(self.map { $0.path.isEmpty ? [] : [$0.path] } ?? []) }
    finish()
  }
  @objc func copyText(_ s: Any?) {
    term.evaluateJavaScript("picked()") { r, _ in
      if let t = r as? String, !t.isEmpty { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(t, forType: .string) }
      else { NSApp.sendAction(#selector(NSText.copy(_:)), to: self.preview, from: s) }
    }
  }
  @objc func pasteText(_ s: Any?) { if let t = NSPasteboard.general.string(forType: .string) { call("paste(t)", ["t": t]) } }
  @objc func bigger(_ s: Any?) { fontSize = min(40, fontSize + 1) }
  @objc func smaller(_ s: Any?) { fontSize = max(8, fontSize - 1) }
  @objc func normal(_ s: Any?) { fontSize = look.size }
  @objc func fullScreen(_ s: Any?) { window?.toggleFullScreen(s) }
  /// A command for Vim, from any mode; the password is asked for in its strip
  private func ex(_ command: String) {
    window?.makeFirstResponder(term); term.evaluateJavaScript("focusTerm()")
    pty?.write(Data([0x1b]))
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in self?.pty?.write(Data([0x1c, 0x0e]) + Data(":\(command)\r".utf8)) }
  }
  @objc func lockNote(_ s: Any?) { ex("Lock") }
  @objc func freeNote(_ s: Any?) { ex("Unlock") }
  @objc func hideNote(_ s: Any?) { ex("Hide") }
  @objc func togglePreview(_ s: Any?) { preview.isHidden.toggle(); split.adjustSubviews(); layout() }
}
/// WebKit keeps its message handler alive; this keeps it from keeping the window
final class Weak: NSObject, WKScriptMessageHandler {
  weak var to: WKScriptMessageHandler?
  init(_ to: WKScriptMessageHandler) { self.to = to }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { to?.userContentController(c, didReceive: m) }
}

// ── without Vim ──────────────────────────────────────────────────────────
/// desk.mjs, which reads and writes the notes folder: one for all windows, asked through a pipe
final class Desk {
  static let shared = Desk()
  private var process: Process?, input: FileHandle?, rest = Data(), waiting: [Int: (String) -> Void] = [:], count = 0
  private let out = DispatchQueue(label: "jot.desk.write")

  /// ask: a JSON object, {"op": …}. The answer is one too, {"value": …} or {"error": …}
  func ask(_ ask: String, _ answer: @escaping (String) -> Void) {
    guard var m = (try? JSONSerialization.jsonObject(with: Data(ask.utf8))) as? [String: Any] else { return answer(#"{"error":"not understood"}"#) }
    if process == nil { start() }
    count += 1; m["id"] = count
    guard let input, let line = try? JSONSerialization.data(withJSONObject: m) else { return answer(#"{"error":"jot could not start Node.js"}"#) }
    waiting[count] = answer
    out.async { try? input.write(contentsOf: line + Data("\n".utf8)) }
  }
  private func start() {
    let p = Process(), to = Pipe(), from = Pipe()
    // a login shell, for the PATH set there, as with Vim
    let shell = ProcessInfo.processInfo.environment["SHELL"].flatMap { $0.hasSuffix("zsh") || $0.hasSuffix("bash") ? $0 : nil } ?? "/bin/zsh"
    p.executableURL = URL(fileURLWithPath: shell)
    p.arguments = ["-l", "-i", "-c", "exec \"$1\" \"$0\"", root + "/desk.mjs", node]
    p.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
    p.standardInput = to; p.standardOutput = from
    from.fileHandleForReading.readabilityHandler = { h in
      let d = h.availableData
      if d.isEmpty { h.readabilityHandler = nil } else { DispatchQueue.main.async { self.read(d) } }
    }
    p.terminationHandler = { _ in DispatchQueue.main.async {
      self.process = nil; self.input = nil; self.rest = Data()
      let all = self.waiting.values; self.waiting = [:]
      all.forEach { $0(#"{"error":"the program that keeps the notes stopped; is Node.js installed?"}"#) }
    } }
    do { try p.run(); process = p; input = to.fileHandleForWriting } catch { process = nil; input = nil }
  }
  private func read(_ d: Data) {
    rest.append(d)
    while let end = rest.firstIndex(of: 10) {
      let line = rest[rest.startIndex..<end]
      rest = Data(rest[(end + 1)...])
      guard line.starts(with: Data(#"{"desk":"#.utf8)), let s = String(data: line, encoding: .utf8),
            let id = Int(s.dropFirst(8).prefix { $0.isNumber }) else { continue }
      waiting.removeValue(forKey: id)?(s)
    }
  }
}

/// Click and type: the editor of the web app (src/main.js), on the notes folder
final class PlainWindow: NSWindowController, NSWindowDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
  static var all: [PlainWindow] = []
  /// Whether new windows are of this kind
  static var wanted: Bool {
    get { UserDefaults.standard.bool(forKey: "plain") }
    set { UserDefaults.standard.set(newValue, forKey: "plain") }
  }
  let view: DropView
  var closing = false

  init(_ args: [String]) {
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(Files(), forURLScheme: "jot-app")
    let words = (try? JSONSerialization.data(withJSONObject: args)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
    config.userContentController.addUserScript(WKUserScript(source: "window.jotArgs = " + words, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    view = DropView(frame: .zero, configuration: config)
    let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1400, height: 900)
    let window = WindowKind(contentRect: NSRect(x: 0, y: 0, width: min(1100, screen.width * 0.8), height: min(900, screen.height * 0.9)),
                            styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.collectionBehavior.insert(.fullScreenPrimary)
    super.init(window: window)
    let weak = WeakReply(self)
    config.userContentController.addScriptMessageHandler(weak, contentWorld: .page, name: "desk")
    config.userContentController.add(Weak(self), name: "window")
    window.title = "jot"; window.delegate = self; window.isReleasedWhenClosed = false
    window.minSize = NSSize(width: 500, height: 300); window.tabbingIdentifier = "jot-plain"
    window.titlebarSeparatorStyle = .none; window.titlebarAppearsTransparent = true
    window.contentView = view
    window.center(); window.setFrameAutosaveName("jot-plain")
    if let last = PlainWindow.all.last?.window { window.setFrameOrigin(NSPoint(x: last.frame.minX + 24, y: last.frame.minY - 24)) }
    view.navigationDelegate = self; view.uiDelegate = self
    view.onFiles = { [weak self] files, p in
      self?.view.callAsyncJavaScript("await window.jotMac?.drop(files, x, y)", arguments: ["files": files, "x": p.x, "y": p.y], in: nil, in: .page) { _ in }
    }
    PlainWindow.all.append(self)
    window.makeFirstResponder(view)
    view.load(URLRequest(url: URL(string: "jot-app://app/index.html")!))
  }
  required init?(coder: NSCoder) { fatalError() }

  // ── what the page asks ──
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    guard m.frameInfo.isMainFrame, let s = m.body as? String else { return replyHandler(nil, "no") }
    Desk.shared.ask(s) { replyHandler($0, nil) }
  }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    guard m.frameInfo.isMainFrame, let d = m.body as? [String: Any] else { return }
    if let t = d["title"] as? String { window?.title = t }
    if let t = d["copy"] as? String { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(t, forType: .string) }
    if let page = d["page"] as? String { dress(page) }
    if let args = d["vim"] as? [String] {
      // for a list only Vim has, the next window is without Vim again
      if d["for"] == nil { PlainWindow.wanted = false }
      delegate.open(args, plain: false); shut()
    }
  }
  /// As in JotWindow
  func dress(_ page: String) {
    let n = page.split { !$0.isNumber && $0 != "." }.compactMap { Double($0) }
    guard page.hasPrefix("rgb"), n.count >= 3 else { return }
    window?.backgroundColor = NSColor(srgbRed: n[0] / 255, green: n[1] / 255, blue: n[2] / 255, alpha: 1)
    window?.appearance = NSAppearance(named: n[0] * 0.3 + n[1] * 0.59 + n[2] * 0.11 < 128 ? .darkAqua : .aqua)
    view.underPageBackgroundColor = window?.backgroundColor
  }

  // ── closing: the note is saved first ──
  func windowShouldClose(_ w: NSWindow) -> Bool { finish(); return false }
  func finish() {
    if closing { return }
    closing = true
    var answered = false
    let done = { [weak self] (saved: Bool) in
      guard let self, !answered else { return }
      answered = true
      if saved { return self.shut() }
      guard let w = self.window else { return }
      let a = NSAlert()
      a.messageText = "This note could not be saved"; a.informativeText = "Closing the window now loses what you wrote since it was last saved."
      a.addButton(withTitle: "Go Back"); a.addButton(withTitle: "Close Anyway")
      a.beginSheetModal(for: w) { r in
        self.closing = false
        if r == .alertSecondButtonReturn { self.shut() } else { delegate.quitting = false }
      }
    }
    view.callAsyncJavaScript("return window.jotMac ? await jotMac.saved() : true", arguments: [:], in: nil, in: .page) { r in
      if case .success(let v) = r { done(v as? Bool ?? false) } else { done(false) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 5) { done(false) }
  }
  func shut() {
    closing = true
    view.configuration.userContentController.removeAllScriptMessageHandlers()
    view.stopLoading()
    window?.orderOut(nil); window?.close()
    PlainWindow.all.removeAll { $0 === self }
    delegate.closed()
  }

  // ── pages: only its own; links open in the browser ──
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? { outside(a.request.url); return nil }
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if a.request.url?.scheme == "jot-app" { return decisionHandler(.allow) }
    if a.navigationType == .linkActivated { outside(a.request.url) }
    decisionHandler(.cancel)
  }
  func outside(_ u: URL?) { if let u, ["http", "https", "mailto"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) } }
  func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage t: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (Bool) -> Void) {
    guard let window else { return done(false) }
    let a = NSAlert()
    a.messageText = t; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel").keyEquivalent = "\u{1b}"
    a.beginSheetModal(for: window) { done($0 == .alertFirstButtonReturn) }
  }

  // ── menu ──
  func js(_ call: String) { view.evaluateJavaScript("window.jotMac?.\(call); 0") }
  @objc func switchEditor(_ s: Any?) { js("switchToVim()") }
  @objc func undoText(_ s: Any?) { js("undo()") }
  @objc func redoText(_ s: Any?) { js("redo()") }
  @objc func cutText(_ s: Any?) { NSApp.sendAction(#selector(NSText.cut(_:)), to: view, from: s) }
  @objc func copyText(_ s: Any?) { NSApp.sendAction(#selector(NSText.copy(_:)), to: view, from: s) }
  @objc func pasteText(_ s: Any?) { NSApp.sendAction(#selector(NSText.paste(_:)), to: view, from: s) }
  @objc func selectAllText(_ s: Any?) { NSApp.sendAction(#selector(NSText.selectAll(_:)), to: view, from: s) }
  @objc func findText(_ s: Any?) { js("find()") }
  @objc func bigger(_ s: Any?) { js("size(1)") }
  @objc func smaller(_ s: Any?) { js("size(-1)") }
  @objc func normal(_ s: Any?) { js("size(0)") }
  @objc func toggleOutline(_ s: Any?) { js("outline()") }
  @objc func lockNote(_ s: Any?) { js("lock()") }
  @objc func freeNote(_ s: Any?) { js("free()") }
  @objc func hideNote(_ s: Any?) { js("hide()") }
  @objc func fullScreen(_ s: Any?) { window?.toggleFullScreen(s) }
}
final class WeakReply: NSObject, WKScriptMessageHandlerWithReply {
  weak var to: PlainWindow?
  init(_ to: PlainWindow) { self.to = to }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    if let to { to.userContentController(c, didReceive: m, replyHandler: replyHandler) } else { replyHandler(nil, "closed") }
  }
}

// The guide has its own responder chain. Practice keys never reach the note's PTY.
final class Tutorial: NSWindowController, WKScriptMessageHandler {
  let view: WKWebView
  init() {
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(Files(), forURLScheme: "jot-app")
    let progress = UserDefaults.standard.dictionary(forKey: "tutorialProgress") ?? [:]
    if let data = try? JSONSerialization.data(withJSONObject: progress), let json = String(data: data, encoding: .utf8) {
      config.userContentController.addUserScript(WKUserScript(source: "window.jotProgress = " + json, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    view = WKWebView(frame: .zero, configuration: config)
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 960, height: 700),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
    super.init(window: window)
    config.userContentController.add(Weak(self), name: "tutorial")
    window.title = "Jot Tutorial"
    window.titlebarSeparatorStyle = .none
    window.isReleasedWhenClosed = false
    window.tabbingMode = .disallowed
    window.minSize = NSSize(width: 560, height: 430)
    window.contentView = view
    window.center()
    window.setFrameAutosaveName("JotTutorial")
    view.load(URLRequest(url: URL(string: "jot-app://app/tutorial.html")!))
  }
  required init?(coder: NSCoder) { fatalError() }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    guard m.frameInfo.isMainFrame else { return }
    if let state = m.body as? [String: String] {
      UserDefaults.standard.set(state, forKey: "tutorialProgress")
    } else if m.body as? String == "close" { close() }
  }
}

// ── the app ──────────────────────────────────────────────────────────────
final class App: NSObject, NSApplicationDelegate, NSMenuItemValidation, NSMenuDelegate {
  var opened = false, quitting = false
  lazy var tutorial = Tutorial()

  @objc func showTutorial(_ sender: Any?) {
    UserDefaults.standard.set(true, forKey: "skipTutorialOffer")
    tutorial.showWindow(nil)
    tutorial.window?.makeFirstResponder(tutorial.view)
  }

  func offerTutorial() {
    guard !UserDefaults.standard.bool(forKey: "skipTutorialOffer"),
          let jot = JotWindow.all.last, let window = jot.window else { return }
    let offer = NSAlert()
    offer.messageText = "Welcome to Jot"
    offer.informativeText = "Would you like a guided tour? Practice outlining, finding verses and using shortcuts without changing your notes. You can always return through Help → Jot Tutorial.\n\nJot uses the keys of Vim. If you don’t know Vim, you can click and type instead; the View menu changes it anytime."
    offer.addButton(withTitle: "Start Tutorial")
    offer.addButton(withTitle: "Not Now").keyEquivalent = "\u{1b}"
    offer.addButton(withTitle: "Click and Type")
    offer.showsSuppressionButton = true
    offer.suppressionButton?.title = "Don’t ask again"
    offer.beginSheetModal(for: window) { answer in
      if answer == .alertFirstButtonReturn { self.showTutorial(nil) }
      else if answer == .alertThirdButtonReturn {
        UserDefaults.standard.set(true, forKey: "skipTutorialOffer")
        DispatchQueue.main.async { jot.switchEditor(nil) }
      }
      else if offer.suppressionButton?.state == .on {
        UserDefaults.standard.set(true, forKey: "skipTutorialOffer")
      }
    }
  }

  func applicationWillFinishLaunching(_ n: Notification) {
    UserDefaults.standard.set(false, forKey: "ApplePressAndHoldEnabled") // hold j to go down, no accent menu
    NSApp.mainMenu = menu()
    NSEvent.addLocalMonitorForEvents(matching: .keyDown) { e in
      // the menu's keys first: xterm.js would take Cmd-Return for a plain Return and send it to Vim
      if e.modifierFlags.contains(.command), e.window?.windowController is JotWindow, NSApp.mainMenu?.performKeyEquivalent(with: e) == true { return nil }
      // the preview takes no typing: keys go to Vim even after a click there
      if let c = e.window?.windowController as? JotWindow, !e.modifierFlags.contains(.command),
         let v = e.window?.firstResponder as? NSView, v.isDescendant(of: c.preview) { e.window?.makeFirstResponder(c.term) }
      return e
    }
  }
  func applicationDidFinishLaunching(_ n: Notification) {
    if !opened { open([]) }
    #if TEST
    Test.run()
    #else
    offerTutorial()
    #endif
  }
  func open(_ args: [String], plain: Bool = PlainWindow.wanted) {
    opened = true
    let w: NSWindowController = plain ? PlainWindow(args) : JotWindow(args)
    #if TEST
    // drawn like a visible window, but not seen or in the way
    w.window?.alphaValue = 0.01; w.window?.ignoresMouseEvents = true; w.window?.level = .floating
    w.window?.orderFrontRegardless(); w.window?.makeKey()
    #else
    w.showWindow(nil); NSApp.activate()
    #endif
  }
  func application(_ a: NSApplication, openFiles files: [String]) {
    for f in files {
      let url = URL(fileURLWithPath: f).resolvingSymlinksInPath()
      if url.deletingLastPathComponent().path == inbox.path {
        let words = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        try? FileManager.default.removeItem(at: url)
        open(words.split(separator: "\0", omittingEmptySubsequences: true).map(String.init))
      } else { open([url.path]) }
    }
    a.reply(toOpenOrPrint: .success)
  }
  func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { if !v { open([]) }; return true }
  func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { true }
  func applicationShouldTerminate(_ a: NSApplication) -> NSApplication.TerminateReply {
    if none { return .terminateNow }
    // each Vim saves first; the last window to close quits
    quitting = true
    JotWindow.all.forEach { $0.finish() }; PlainWindow.all.forEach { $0.finish() }
    return none ? .terminateNow : .terminateCancel
  }
  var none: Bool { JotWindow.all.isEmpty && PlainWindow.all.isEmpty }
  func closed() { if quitting && none { NSApp.terminate(nil) } }

  @objc func newNote(_ s: Any?) { open([]) }
  @objc func listNotes(_ s: Any?) {
    if let w = NSApp.keyWindow?.windowController as? PlainWindow { w.js("notes()") } else { open(["ls"]) }
  }
  /// With no window open, it only says what the next one will be
  @objc func switchEditor(_ s: Any?) { PlainWindow.wanted.toggle() }
  func validateMenuItem(_ i: NSMenuItem) -> Bool { true }
  func menuNeedsUpdate(_ m: NSMenu) {
    let key = NSApp.keyWindow?.windowController
    kind.state = key is PlainWindow || (!(key is JotWindow) && PlainWindow.wanted) ? .on : .off
  }
  let kind = NSMenuItem(title: "Click and Type (Without Vim)", action: #selector(switchEditor), keyEquivalent: "")

  func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [(String, Selector?, String)?]) -> NSMenu {
      let top = NSMenuItem(), m = NSMenu(title: title)
      for i in items {
        guard let (name, action, key) = i else { m.addItem(.separator()); continue }
        m.addItem(withTitle: name, action: action, keyEquivalent: key)
      }
      top.submenu = m; bar.addItem(top); return m
    }
    _ = add("jot", [("About jot", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), nil, ("Hide jot", #selector(NSApplication.hide(_:)), "h"), nil, ("Quit jot", #selector(NSApplication.terminate(_:)), "q")])
    _ = add("File", [("New Note", #selector(newNote), "n"), ("Notes…", #selector(listNotes), "o"), nil,
                     ("Lock Note, or Close Locked Notes", #selector(JotWindow.lockNote), ""), ("Take the Lock Off…", #selector(JotWindow.freeNote), ""), ("Hide Note, or Show It Again", #selector(JotWindow.hideNote), ""), nil, ("Close", #selector(NSWindow.performClose(_:)), "w")])
    _ = add("Edit", [("Undo", #selector(PlainWindow.undoText), "z"), ("Redo", #selector(PlainWindow.redoText), "Z"), nil, ("Cut", #selector(PlainWindow.cutText), "x"), ("Copy", #selector(JotWindow.copyText), "c"), ("Paste", #selector(JotWindow.pasteText), "v"),
                     ("Select All", #selector(PlainWindow.selectAllText), "a"), nil, ("Find…", #selector(PlainWindow.findText), "f")])
    let view = add("View", [("Bigger", #selector(JotWindow.bigger), "+"), ("Smaller", #selector(JotWindow.smaller), "-"), ("Normal Size", #selector(JotWindow.normal), "0"), nil,
                     ("Show or Hide Outline", #selector(JotWindow.toggleOutline), "O"), ("Show or Hide Preview", #selector(JotWindow.togglePreview), "\\"), ("Full Screen", #selector(JotWindow.fullScreen), "\r")])
    view.addItem(.separator()); view.addItem(kind); view.delegate = self
    NSApp.windowsMenu = add("Window", [("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")])
    NSApp.helpMenu = add("Help", [("Jot Tutorial", #selector(showTutorial), "")])
    return bar
  }
}

let delegate = App()
@main enum Main {
  static func main() {
    signal(SIGPIPE, SIG_IGN) // desk.mjs may be gone when it is asked
    // macOS would replace what an abbreviation wrote once more, without looking at capitals: r2 -> II -> I'm
    let abbrev = ProcessInfo.processInfo.environment["JOT_ABBREV"] ?? NSHomeDirectory() + "/.abbrev.vim"
    if FileManager.default.fileExists(atPath: abbrev) { UserDefaults.standard.register(defaults: ["WebAutomaticTextReplacementEnabled": false]) }
    #if TEST
    let app = TestApplication.shared
    #else
    let app = NSApplication.shared
    #endif
    app.delegate = delegate
    #if TEST
    app.setActivationPolicy(.accessory)
    #else
    app.setActivationPolicy(.regular)
    #endif
    app.run()
  }
}
