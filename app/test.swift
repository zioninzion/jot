// Only in the test build (bin/app test DIR): does what DIR/steps says, one step per line, in
// a window that stays in the background: keys TEXT | type TEXT | wait SECONDS | shot NAME |
// js CODE | pjs CODE | drop FILE | click-preview | size W H | args WORDS | close | quit
import Cocoa
import WebKit

enum Test {
  static let dir = ProcessInfo.processInfo.environment["JOT_APP_TEST"]!
  static func log(_ s: String) { print(s); fflush(stdout) }
  static func run() {
    let steps = try! String(contentsOfFile: dir + "/steps", encoding: .utf8).split(separator: "\n").map(String.init)
    Task { @MainActor in
      for s in steps {
        let (verb, rest) = s.firstIndex(of: " ").map { (String(s[..<$0]), String(s[s.index(after: $0)...])) } ?? (s, "")
        let text0 = rest
        if let p = PlainWindow.all.last, JotWindow.all.isEmpty || verb.hasPrefix("plain-") {
          switch verb.replacingOccurrences(of: "plain-", with: "") {
          case "js": log("js: \(String(describing: try? await p.view.callAsyncJavaScript(text0, arguments: [:], in: nil, contentWorld: .page)))"); continue
          case "shot":
            let c = WKSnapshotConfiguration(); c.afterScreenUpdates = true
            if let i = try? await p.view.takeSnapshot(configuration: c) { try! NSBitmapImageRep(data: i.tiffRepresentation!)!.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: dir + "/\(rest).png")) }
            log("shot \(rest) title=\(p.window!.title)"); continue
          case "type":
            for c in rest.replacingOccurrences(of: "\\r", with: "\r").replacingOccurrences(of: "\\t", with: "\t") {
              for t in [NSEvent.EventType.keyDown, .keyUp] {
                let code: UInt16 = c == "\r" ? 36 : c == "\t" ? 48 : 0
                p.window!.sendEvent(NSEvent.keyEvent(with: t, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: p.window!.windowNumber, context: nil, characters: String(c), charactersIgnoringModifiers: String(c), isARepeat: false, keyCode: code)!)
              }
              try? await Task.sleep(nanoseconds: 60_000_000)
            }
            continue
          case "drop": p.view.onFiles?([rest], NSPoint(x: 300, y: 250)); continue
          case "switch": p.switchEditor(nil); continue
          case "close": p.window!.performClose(nil); continue
          case "quit": NSApp.terminate(nil); continue
          case "wait", "args": break
          default: log("?? \(s)"); continue
          }
        }
        if verb == "wait" { try? await Task.sleep(nanoseconds: UInt64(Double(rest)! * 1e9)); continue }
        if verb == "args" { delegate.open(rest.split(separator: " ").map(String.init)); continue }
        guard let w = JotWindow.all.last else { log("no window at \(s)"); exit(0) }
        let text = rest.replacingOccurrences(of: "\\r", with: "\r").replacingOccurrences(of: "\\e", with: "\u{1b}")
        switch verb {
        case "wait": try? await Task.sleep(nanoseconds: UInt64(Double(rest)! * 1e9))
        case "keys": w.pty?.write(Data(text.utf8)); try? await Task.sleep(nanoseconds: 300_000_000)
        case "type": // real key events, through the window
          for c in text {
            for t in [NSEvent.EventType.keyDown, .keyUp] {
              let code: UInt16 = c == "\r" ? 36 : c == "\u{1b}" ? 53 : 0
              let e = NSEvent.keyEvent(with: t, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.window!.windowNumber, context: nil, characters: String(c), charactersIgnoringModifiers: String(c), isARepeat: false, keyCode: code)!
              NSApp.postEvent(e, atStart: false)
            }
            try? await Task.sleep(nanoseconds: 60_000_000)
          }
        case "cmd": // Cmd and a key, through the window
          let c = text, e = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.window!.windowNumber, context: nil, characters: c, charactersIgnoringModifiers: c, isARepeat: false, keyCode: c == "\r" ? 36 : c == "\\" ? 42 : 24)!
          NSApp.postEvent(e, atStart: false)
        case "full": log("full: \(TestWindow.full) preview hidden: \(w.preview.isHidden)")
        case "js", "pjs": log("\(verb): \(String(describing: try? await (verb == "js" ? w.term : w.preview).evaluateJavaScript(rest)))")
        case "click-preview": w.window!.makeFirstResponder(w.preview)
        case "size": let n = rest.split(separator: " ").map { Double($0)! }; w.window!.setContentSize(NSSize(width: n[0], height: n[1]))
        case "args": delegate.open(rest.split(separator: " ").map(String.init))
        case "shot":
          let size = w.split.bounds.size, both = NSImage(size: size)
          log("frames \(w.term.frame) \(w.preview.frame)")
          let c = WKSnapshotConfiguration(); c.afterScreenUpdates = true
          let a = try? await w.term.takeSnapshot(configuration: c), b = try? await w.preview.takeSnapshot(configuration: c)
          both.lockFocus(); for (i, v) in [(a, w.term), (b, w.preview)] { i?.draw(in: NSRect(x: v.frame.minX, y: size.height - v.frame.maxY, width: v.frame.width, height: v.frame.height)) }; both.unlockFocus()
          try! NSBitmapImageRep(data: both.tiffRepresentation!)!.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: dir + "/\(rest).png"))
          log("shot \(rest) title=\(w.window!.title)")
        case "drag": w.mouseDown = { true }; defer { w.mouseDown = { false } }; w.split.setPosition(w.split.bounds.height - Double(rest)!, ofDividerAt: 0)
        case "drop": w.preview.onFiles?([rest], NSPoint(x: 300, y: 250))
        case "toggle": w.togglePreview(nil)
        case "switch": w.switchEditor(nil)
        case "close": w.window!.performClose(nil)
        case "quit": NSApp.terminate(nil)
        default: log("?? \(s)")
        }
      }
      try? await Task.sleep(nanoseconds: 500_000_000)
      log("windows left: \(JotWindow.all.count) and \(PlainWindow.all.count) without Vim"); exit(0)
    }
  }
}

/// Full screen would take over the screen of whoever is at the Mac, so a test only notes it
final class TestWindow: NSWindow {
  static var full = false
  override func toggleFullScreen(_ s: Any?) { TestWindow.full.toggle() }
}

/// The test app is never the active one, so a menu's action would find no window
final class TestApplication: NSApplication {
  func owner(_ a: Selector) -> Any? {
    guard let c = JotWindow.all.last, let w = c.window else { return nil }
    return c.responds(to: a) ? c : w.responds(to: a) ? w : nil
  }
  override func target(forAction a: Selector, to target: Any?, from s: Any?) -> Any? { target ?? owner(a) ?? super.target(forAction: a, to: target, from: s) }
  override func sendAction(_ a: Selector, to target: Any?, from s: Any?) -> Bool { super.sendAction(a, to: target ?? owner(a), from: s) }
}
