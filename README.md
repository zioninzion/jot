# jot

A minimal Vim-native note app for taking notes on messages and outlines. It opens straight to a blank note, saves continuously, and loads in about 0.2 s. After the first visit a service worker serves it from cache, even offline.

![An outline in the web app, with its points in a side panel and a verse opened from its reference](docs/web.png)

jot is made for people who take notes on outlined messages with Bible references, such as those using the Recovery Version. You can type in the browser, in your own Vim with a preview beside it, or on your phone.

**You need** Node.js and a browser. The Vim side, the Mac app, PDF import and the phone version are written for macOS.

**Not included:** the Recovery Version text and footnotes, hymn words and ministry books are copyrighted, so they are not in this repository. Without them, verses come from the web; see [Recovery Version text](#recovery-version-text). Do not publish a `dist/` folder built with them.

```sh
git clone https://github.com/zioninzion/jot.git
cd jot
npm run setup        # installs, asks about your library, and builds
npm start            # → http://localhost:4747   (PORT=… to change)
```

Setup asks four things, and Enter is always a good answer: whether to download the hymns and the list of ministry volumes, whether you have the Recovery Version as a text file, and which books you own to add for searching. Run it again anytime to add more; `npm run setup -- --check` shows what you have. To do without it, run `npm install` and `npm run build`.

**Which one to use.** The web app and the Mac app do not share notes:

| | Web app: `npm start` | Mac app: `bin/jot app` |
|---|---|---|
| Good for | trying jot, or a computer that is not a Mac | keeping your notes on a Mac |
| Notes are kept | inside that browser; clearing its data deletes them | as files in `~/jot-notes`, with earlier versions |
| Backup | `:export`, when you run it | by itself, to iCloud Drive if you use it |
| Vim | built in, with the common keys, or none: click and type | your own, with your `.vimrc`, or none: click and type |

`bin/jot` alone is the same as the Mac app, with the preview in your browser. Both, and the phone, use `~/jot-notes`.

**Without Vim.** In the web app, open **Settings** (the sliders at the top right) and set **Editing** to **Click and type**, or type `:plain`. Then it is an ordinary editor: click anywhere and type, select with the mouse, `Cmd-Z` and `Cmd-F` as everywhere (`Ctrl` on Windows and Linux). `Enter` after a point starts the next one (`A.` → `B.`), and again leaves the line for a note; `Tab` and `Shift-Tab` move a point down or up a level. Hover over a reference to read it, or `Cmd`-click it to insert or copy the verses. The **?** button lists the rest. Backup, import and deleting a note are at the end of Settings. The browser remembers the choice, and switching keeps the note and its undo. In the Mac app, choose **View → Click and Type (Without Vim)**; see [below](#the-mac-app-without-vim).

New to jot or to Vim? Type `:tutorial` in the web app for 16 short lessons, each with a practice note where you can try the shortcuts in any order.

In Chrome, open it and use **⋮ → Cast, save and share → Install page as app** to get a standalone window. After that it works offline. The server is only needed to pick up changes to `~/.abbrev.vim`.

`npm run dev` runs Vite with hot reload for hacking on it.

## On the phone

<img src="docs/phone.png" width="280" alt="The same outline in the phone version, for reading">

```sh
bin/jot phone        # start it, now and at every login, and copy its address
bin/jot phone off    # take it down
```

Needs [Tailscale](https://tailscale.com) on the Mac and on the phone, signed in as the same user; nobody else on the network gets an answer. (If the Mac is signed in to another account than the phone, `JOT_PHONE_USER=login bin/jot phone` answers that account only.) Open the address on the phone, then **Share → Add to Home Screen**.

If there is an empty strip below the buttons, the icon was added before December 23, 2026: iOS keeps that layout until the icon is added again. Wait until jot says **Synced**, delete the icon, open the address with `/phone.html` at the end in Safari (that skips the copy Safari kept), and add it again. Notes come back from the Mac; pins, highlights and reading settings kept only on the phone do not.

It works on the same notes folder: read with folding, verses, hymns and study sessions; write with keys above the keyboard for the next point, levels, notes, verses, speakers and hymns; add ideas. Everything, the Bible text included, is kept on the phone, so it works while the Mac is asleep and syncs when it is back. If a note changed in both places, jot compares both with the version they came from and puts the changes of each in one note, down to single words in a line. What both added in the same place stays, one after the other. Only when both changed the same words, both versions are kept, the second one under a name with `(phone …)` or `(other …)`. A note open in Vim follows changes from the phone within two seconds. Phone edits go into the version history within a minute or so, and to iCloud when you next start `jot`. Use the pencil for a new note or the lightbulb for a quick idea. Tap **?** at home for an interactive touch tutorial. **Pinned**, **Recent** and **Questions** show favorites, recently opened notes and unanswered questions. Swipe a note left for **More**, **Move** and **Trash**, or right for **Pin** and **Select**. Hold a note or tap **•••** inside it to pin, rename, move, restore a version or share. Hold a note and drag up or down to choose several at once (starting on a chosen one lets them go). **Select** beside the search field does it with taps. Pin, move, share as one web page or delete them together; in the trash it restores or deletes them. A message and its study note move together.

Your folders are at the top of the list, each indented under the one it is in, with its number of notes. The arrow beside a folder closes or opens what is under it. **Not in a folder**, below them, shows only the notes that are in none. Tap a folder to open it: the row under the search field then shows the way back, and the search looks only there. Tap the open folder in that row, or hold any folder, to rename it, move it into another, add one inside, sort it by name or move it to the trash with its notes. A folder with a note open in Vim on the Mac cannot be renamed or moved until that note is closed.

- **Reading** — Tap the **list icon** to jump, search, collapse or expand every point, show only the outline, read all verses without footnotes or enter focus mode. Tap **Aa** to adjust type, margins, spacing and optional vibration. Hold a reference for copy, insert, highlighting and related notes. Tap a verse to read its footnotes. Swipe from the left edge to return.
- **Copying** — Hold a word in a note to select it, without opening the editor, and drag the handles for more. **Copy**, **Select all**, **Paragraph** (selects it) and **More…** (edit, indent, promote, highlight) are then below the note. Points that are folded are copied too. Holding the marker of a point opens that last menu at once.
- **Storage** — **Aa** shows at the bottom how much room jot takes on the Mac and on the phone. On the Mac it is under **Reading settings** in the preview, and in Settings without Vim.
- **Writing** — Double-tap a paragraph to edit it. Swipe right on a point to nest it or left to promote it. Tap the **eye** for a formatted preview that follows your current paragraph. **Verse** accepts a reference or phrase and supports multiple selections. Use **•••** above the keyboard to customize the toolbar, search quotes, toggle a paragraph’s margin or highlight selected words. The source uses `==words==` for highlights.
- **Text size** — Pinch in a note to change the size of its text. The app itself does not zoom.
- **Offline** — Pins, reading position, verse highlights, toolbar preferences and recent snapshots are local to this device. After the initial download, **Quote** searches your synced Mac quote folder, quoted excerpts and cached Bible footnotes. Mac version history and direct PDF generation need a connection. Formatted HTML, copying and device printing work offline.
- **Hardware keyboard** — In reading mode use `gO`, `gb`, `gB`, `za`, `zM`, `zR`, `/`, `i` and `g?`. In the editor use Tab and Shift-Tab, Ctrl-J for the next point, Ctrl-L for a verse, Ctrl-F for a footnote, Ctrl-Q for quotes, Ctrl-T for time and Ctrl-D for margins. Esc finishes editing. Some browsers reserve shortcuts.

**From the Mac to the phone.** `gy` then `a` in Vim opens the note you are in on the phone: open jot there within ten minutes (or have it open), and it goes to that note. This does what AirDrop would; iOS does not hand AirDropped files to a web app, and the note syncs anyway. When another Mac serves the phone, the note first has to reach that Mac.

After changing the code, `npm run build` is enough for the page; the server restarts by itself when its own files change. On another Mac that runs `jot phone`, `bin/update` gets the newest version. If the two Macs share the jot folder through Syncthing, `dist/` included, run `bin/jot phone` there once instead: new builds then arrive by themselves, and git should only be used on one of the Macs.

## Vim and the preview in one window

```sh
bin/jot app                 # a new note
bin/jot app campus/romans   # the same words as jot: app ls grace, app last, app find
```

A small Mac app, `~/Applications/jot.app`: the live preview, and below it your Vim, as a strip of five lines of the note (with the keys line and the command line). The strip grows while a list, a picker or the keys are open. Drag the divider for more or fewer lines; it remembers them. The first run builds it (it needs Apple's command line tools), and it is built again by itself when `app/` changes. After that you can start it from Spotlight or keep it in the Dock. It takes its font and colors from the profile Terminal opens with.

On macOS 26 or later, the floating glass toolbar in the preview opens the notes list, creates a note and adjusts reading settings. The phone and browser use translucent controls with reduced-motion and reduced-transparency support.

On the first launch, choose **Start Tutorial** to practice with simulated notes, or **Not Now** to be asked next time. Check **Don’t ask again** before dismissing to skip future invitations. Starting the tutorial also turns off the invitation. Open **Help → Jot Tutorial** anytime to resume, replay a lesson or search for a shortcut. Progress is stored on this Mac.

`Cmd-N` new note, `Cmd-O` the list of notes, `Cmd-\` hides or shows the preview, `Cmd-Return` full screen, `Cmd-+` / `Cmd--` / `Cmd-0` text size of the Vim side. Closing the window saves and quits Vim, and quitting Vim closes the window. Clicking in the preview works (verses, study); typing always goes to Vim. The app runs Vim itself, so there is no web address that leads to the terminal.

### The Mac app without Vim

**View → Click and Type (Without Vim)** opens the note you are in again in the web app's editor, and new windows are of this kind until you choose it once more. It works on the same `~/jot-notes`, with the same abbreviations, verses, quotes, trash, version history and backup. A note can be open in Vim, on the phone and here at once: changes from elsewhere show within a few seconds, and are put together as [on the phone](#on-the-phone).

`Cmd-N` opens a new note in its own window, `Cmd-O` the list of notes, `Shift-Cmd-O` the outline, `Cmd-F` finds, and `Cmd-,` has the settings. `jot app NAME`, `jot app ls` and `jot app last` work too. What only Vim has still opens there: the trash, quotes to find later and ideas. Study sessions, speakers, hymns, dates, notes on a word, printing and `:theme` also need Vim or the phone.

### A copy for another Mac

`~/Applications/jot.app` runs the jot in this folder, so it works only here. `bin/jot app pack` makes `build/jot.app`, which has everything inside it, Node.js included (downloaded from nodejs.org the first time, 58 MB), and needs neither this folder nor a terminal. It is for macOS 14 or later, on the same kind of processor as the Mac that made it. `build/jot.zip` is the same app, to send to someone.

It has no Bible text, footnotes, hymns or volume list, so verses come from the web. `bin/jot app pack --mine` puts yours in, for your own Macs: do not share that one. A packed app does not update itself; make a new one. `jot setup` is not in it.

The app is not signed with an Apple developer account, so macOS blocks a downloaded copy until it is allowed in **System Settings → Privacy & Security**. Open it once, click **Done**, then **Open Anyway** there. Two things still need something on the other Mac: version history needs Apple's command line tools (without them there is only the iCloud copy), and PDFs need Chrome, Edge or Brave.

## Importing outlines

```sh
bin/jot import "Dec Semi 27 Outline.pdf"     # asks for the folder; Enter takes the suggestion
bin/jot import talk.docx campus/fall         # into this folder
bin/jot import                               # the outline on the clipboard
```

Reads PDF, Word, RTF, HTML and text, and makes one note for each message, with its title, scripture reading and every point at its level. It shows what it found before it makes anything, with a `check:` line wherever the numbering is odd. Notes that are already there are never overwritten. `--dry` only looks, `-y` does not ask.

Verses printed in full under the points are left out, since a reference opens them; `--verses` keeps them as quotes. Hymn pages become `Hymn:` lines. A scanned PDF is read with macOS's text recognition (needs Apple's command line tools), so look those over.

## Printing

`gy` in a note makes a PDF in Downloads, laid out like the printed message outlines (Letter paper, New Century Schoolbook, centered title, each level in its own column):

- `p` the note, with your notes in smaller type under their points
- `v` the same, with the verses written out in blue under each point. As in the printed ones, `cf.` references and a verse the point itself quotes are not repeated.
- `o` only the outline, without your notes

With your notes, the top says who took them: *Notes by* and the name of your Mac account. Another name goes in `local.json` as `"name"` (`"none"` for no name), and a line such as `Notes by: Sam` at the top of a note is used instead for that note.

```sh
bin/jot pdf campus/romans                 # the same from the shell
bin/jot pdf "Dec Semi 27" --verses        # a whole folder in one PDF, each note on a new page
bin/jot pdf "Dec Semi 27" --outline
bin/jot html campus/romans                # a web page instead (a folder works too)
```

In the web page, click a heading or a point to close or open what is under it. **Hide notes** leaves only the outline (in a study note, only the questions); what stands above the first point is hidden too, except the scripture reading, and **Collapse all** does the same. Printed, everything is open. Keys:

- `j` `k` or `↓` `↑` move between the points, `g` and `G` go to the first and last
- `h` or `←` closes a point, then goes to the one above it; `l` or `→` opens it, then goes into it
- `n` hides or shows the notes of this point, `N` all notes

A PDF needs Chrome, Edge or Brave. Its font is TeX Gyre Schola, in `fonts/` with its license.

## Locked and hidden notes

**Lock** encrypts a note, and its study note, with a password: `l` in the notes list or `:Lock` in Vim, **File → Lock Note** in the Mac app, `•••` on the phone. The first time, you choose the password. It can be a **PIN**: digits only, 6 or more, and then the phone shows the number pad. The same one opens all locked notes, and giving it once opens them all until `:Lock` (**Close locked notes** on the phone) or until that window or the app is closed. Nobody can recover a forgotten password, or the notes. `:Unlock` takes the lock off for good.

- What stays readable is the name of the note and its folder, that it is locked and hidden, its dates and about how long it is. The text is not in the file, the search index, iCloud or on the phone, so searches find a locked note by its title only.
- Older versions from before it was locked stay in the version history and the iCloud copy. jot asks each time whether to erase them; `jot erase NAME` does it later. This rewrites the history on that Mac and cannot be undone. It does not reach another Mac's own history (run it there too), Time Machine, or what iCloud keeps of deleted files.
- When a locked note changes in two places at once, jot can put the changes together only where it is unlocked, in Vim or the Mac app. Otherwise both versions are kept. A change that was made to it elsewhere before that device knew of the lock is kept beside it as a note that is not locked.
- Every device needs a version of jot that knows locked notes. An older one shows the encrypted text; do not change it there.
- `ideas.md` cannot be locked, as ideas are added to it from outside.

The encryption is AES-256-GCM, with a key made from the password by PBKDF2 (SHA-256, 600,000 rounds, 3,000,000 for a PIN); see `src/lock.js`. A PIN is quick to type but weak: someone who has the file can try all 6-digit PINs with a strong graphics card in minutes, and each digit more takes ten times as long. For what must stay secret even then, use a long password. To change from one to the other, take the lock off every note, quit jot everywhere (on the phone, **Close locked notes**), and lock them again. While a note is open, its text is in the memory of Vim, the preview or the app, and text you copy goes to the clipboard.

**Hide** only leaves a note out of lists and searches: `x` in the notes list, `:Hide`, **File → Hide Note**, or `•••` on the phone. `H` in the list, the **Hidden** button on the phone, or a search for `is:hidden` shows the hidden notes. It is the line `Hidden: yes` in the note, which is left out of what you print and share. Anyone can still open the file.

## Trash

Deleting a note (`d` in the notes list, or `Space` on several and then `d`; `•••` on the phone) moves it, with its study note, to `.trash` in the notes folder. After 30 days (`JOT_TRASH_DAYS`) it is deleted for good, when `jot` starts or by the phone server. `jot trash`, or `t` in the notes list, shows what is there: `Enter` brings a note back, `D` deletes it now, `E` empties the trash. Older versions stay in the version history (`.git` in the notes folder and its iCloud copy) even then.

## Live preview from real Vim

Works like vim-instant-markdown: you type in Vim in the terminal, and a browser tab shows the note rendered as you type. Your `.vimrc` and abbreviations are Vim's own.

```sh
bin/jot             # new blank note, autosaved to ~/jot-notes ($JOT_NOTES)
bin/jot talk.md     # open an existing file
bin/jot romans      # open or start ~/jot-notes/romans.md (campus/romans works too)
bin/jot ls          # list the notes; `ls grace` lists those containing "grace"
bin/jot ls eph 4:4  # list the notes that mention a verse (`eph 4` for the chapter)
bin/jot last        # open the note changed last
bin/jot idea a tool that does x   # add an idea to the inbox in ideas.md, with the date and time (no words: it asks)
bin/jot ideas       # open ideas.md, to sort them
bin/jot folder      # show the notes folder in Finder
```

`g?` shows all the keys below, and `:sample` opens a throwaway note to try them on (`Ctrl-^` goes back to yours).

To attach a note to a word, press `Ctrl-F` after typing it, or `gn` with the cursor on it. That marks the word (`This¹`) and starts `Note 1:` under the point. You can also type `^1` yourself; it becomes `¹` when you press the key. The same key goes back from the note to the word, and from a mark to its note. Numbers restart at each point, and adding a mark between two others renumbers the rest.

In insert mode, `Enter` after a point starts the next one (`A.` → `B.`), and `Enter` again clears it for a note. On an empty point, `Tab` / `Shift-Tab` move it down / up a level. `Ctrl-J` starts the next point from a note line, and from normal mode too. In normal mode `]]` and `[[` go to the next and previous point (`3]]` three on). `gp` goes to a point by its number: `gpII.B.3`. The cursor goes along as you type and stops there once no longer number begins that way; `Enter` stops earlier, `Esc` goes back. (Vim's own `gp`, a kind of paste, is not available in notes.)

**Links.** Besides web links, a note can link to another note, `[Week 1](Classes/Week%201.md)` (its path from the top of the notes folder), to one in Apple Notes, `[Packing](applenotes:note/ID)`, and to a document on the Mac, `[Outline](~/Documents/outline.pdf)`. Write a space as `%20`. `gx` opens the link under the cursor, or the next in the line; so does a click in the preview, and Cmd-click where you type without Vim. Documents open only from the folder that `originals` in `local.json` names. On the phone, links to notes and to Apple Notes open; documents are only on the Mac.

**PDFs and pictures in a note.** `gP` in Vim (`:Embed`) lists the PDFs and pictures in the `originals` folder of `local.json`, the newest first; `/` searches in their names and folders. Pick one, or several with Space, and Enter puts its line into the note. In the Mac app, with Vim or without, you can also drop files from the Finder on the note: below the line you drop them on in the preview or the editor, below the cursor in the strip with Vim. A file that is not in `originals` is copied to `In notes` in that folder, since nothing else can be shown; yours stays where it is.

The line is a link with `!` before it, `![Outline](~/Documents/outline.pdf)`, and you can type it yourself, with a space as `%20`. The pages or the picture show under it: in the preview, on the phone, and where you type without Vim in the Mac app. Scroll in a PDF to go on, and click a page or a picture to make it larger, again to make it smaller; the name opens the file on the Mac. JPEG, PNG, GIF, WebP, HEIC and TIFF pictures work. The phone needs the Mac to be reachable, and what is shared or printed has only the name. The web app has no files and shows the line as it is.

`gl` shows the same list inside Vim: `Enter` opens, `/` finds, `s` sorts, `n` starts a new note, `r` renames, `m` moves to a folder inside the notes folder, `h` shows earlier versions and brings one back, `d` deletes it, after asking (see Trash below), `t` shows the trash. `gr` lists the notes that mention the verse at the cursor.

`gy` shares the note: `c` copies it formatted, `h` saves a web page (an HTML file) in Downloads, `p` a PDF (see Printing below). `:keys` turns the line of keys at the bottom off or on.

**Study sessions.** `go` opens a study note beside the message note (`romans.study.md` next to `romans.md`), and jumps between a point and its questions. The message note is never changed.

```
## 12/28/2026 7:00 PM
Q1: Why an organism? → I.A The Body is constituted with the life
Because of the life of Christ.

@ II.A The oneness of the Body
A study note on that point.

@ Intro
A study note before the first point; @ End puts one after the last.
```

`ga` asks a question about the point you are on; in the study note, `ga` (`Ctrl-A` while typing) picks where a question is answered. `gA` writes a study note on a point, on the intro when the cursor is above the first point, or after the outline when it is on an empty line below the last one. Both lists of points also offer **Intro** and **End**, as do the phone's **+ Question** and **+ Study note**. `Ctrl-J` starts the next question, `gd` a new session. Links follow their point when the outline is renumbered. The preview shows the study under each point, with unanswered questions at the top. `gy` then `h` makes a PDF of only the questions. Renaming or moving a message note takes its study note along.

**Themes.** `:theme` lists the themes and shows each one in the browser as you move; `Enter` uses it from then on, and `:theme sepia` switches directly. `n` makes your own from the one shown, and `e` changes it: a list of colors, font and sizes that the browser follows as you type. `Enter` on a line opens the Mac color wheel (or the font list). They are kept in `~/jot-notes/.themes`, and the one in use wins over `g:jot_theme`. The web app has its own `:theme` with the built-in ones.

**Backup.** Notes are versioned in a git repository inside the notes folder and copied to `iCloud Drive/jot`, every few minutes while you write and when you quit. The copy is one-way: read it on your phone, but edit on the Mac, or the next backup overwrites your changes. `history.bundle` there holds every version (`git clone history.bundle`). `JOT_BACKUP=` turns the copy off, or set it to another folder.

**Two Macs.** When Syncthing shares the notes folder and a note changed on both Macs before they synced, it keeps the second version as `NAME.sync-conflict-….md`. With each backup jot puts the changes of both into the note, in the same way, and moves that copy to the trash. It needs a version that both Macs had before; to find it, each Mac lists the versions in its history in `.versions-` and its name. Without one, or when both changed the same words, the copy stays beside the note for you to look at. `ideas.md` is never left like that: jot then adds every idea that only one side has, wherever it was written, so an idea you had deleted on just one of them can come back. The typing data of both Macs is put together too.

To search the local Bible by its words, try `:Verse in the beginning God created`. Search ignores case and punctuation and shows up to 100 matches. Press Enter to insert the highlighted verse or Space to select several before pressing Enter.

**Sorting.** A search shows the best match first, and a list the last edited. `s` in the notes list goes on to date edited, last opened, date created and title, and `S` turns the order round. In the Mac app without Vim and in the web app, choose it beside the search box or press `Ctrl-S` (with `Shift` to turn it round); on the phone, tap the arrows beside the search box. Everywhere you can also type it in the search: `sort:created grace`, `sort:opened`, `sort:edited`, `sort:title`, and `-sort:created` for the oldest first. The date created is the earliest jot knows: the one in the name it gave the note, the file's own, or when the note first was in the version history. When a note was last opened, on either Mac or the phone, is kept in `~/jot-notes/.opened-` and the name of the Mac; typing in a note counts too. A note not opened since jot keeps this comes last. The **×** in the search box clears it.

**Only some folders.** In a search for notes, `in:classes grace` looks only in folders whose name has a word beginning with `classes`, and `-in:classes grace` in all the others. A dash stands for a space: `in:term-1`. It works in Vim, in the Mac app and on the phone. With thousands of notes, the list in Vim shows the first 400 and the phone the first 150 with **Show more**; a search always goes through all of them.

**What a search shows first.** Notes, verses, hymns and quotes are all ordered the same way, here, on the web and on the phone:

1. the title: exactly what you typed, then a title that begins with it, has it in one piece, or has all the words
2. the exact words in the text
3. all the words in one line
4. all the words anywhere
5. a word typed more than once, but found fewer times than that: `holy holy holy` puts what has it three times first
6. letters inside other words (`race` in "grace"); not for hymns or for `Q`

Whole words come before beginnings of words. Among equals, a text that begins with the words or has them much more often comes first, then the newest note or the order of the Bible. Your own quotes always come before the footnotes. The title of a quote is its source, and of a footnote the word it is on. Accents, apostrophes and punctuation do not matter.

To insert verses and footnotes, put the cursor on or after a reference and press `Ctrl-L` (or `K` in normal mode), or run `:Verse Eph 1:7`. In the picker, verses start ticked; `j`/`k` move, `Space` ticks, `1`-`9` tick that footnote, `Enter` inserts, `Esc` cancels. If no footnote is ticked, a highlighted one is inserted.

To read the verses of a whole point, press `gb` on it: the preview writes them all out under the point, and `gb` again takes them away. `gB` does it for every point. The note itself is not changed.

Short references work too: `1:18`, `v. 4`, `vv. 10-12` and `verse 10` (“1 Peter 1 in verse 10”) belong to the book (and chapter) named last, in the same point or in the points before it. Notes and quotes under a point do not change what the next point refers to. If the wrong book opens, write it out once: `Rom. 3:19`.

For Nee and Lee quotes, press `Q` (`Ctrl-Q` while typing) and type a few words. It searches your quote folder first, then the Recovery Version footnotes, each with the best matches first; start with `nee`, `lee` or `ls` (Life-study) to narrow it. In the results, `o` runs the search on ministrybooks.org instead, and `v` does so in the volumes you choose: `cwwl 1958`, `cwwn 38`, `romans`, or part of a title (`npm run volumes` updates the list). Copy a paragraph there and press `gQ`: it asks for the source, inserts the quote and saves it to the folder.

`gV` opens the reference at the cursor in [bvim](https://github.com/zioninzion/bvim) in a tab of its own, and `q` there brings you back. jot looks for `bvim` in your `$PATH`, then in `~/repos/bvim`; `let g:jot_bible = 'program'` in `~/.vimrc` names another program that takes a reference.

**Typed over after an undo.** When you undo something and type on, `Ctrl-R` can no longer bring it back. `:undos` lists what was lost that way: `p` puts those lines below the cursor, `Enter` brings back that whole version. It does not work in a locked note.

**Quotes to find later.** With no internet or no time, press `l` in the results (or in the list of volumes): the search goes into the note as a line, `Find: righteous judgment / lee; CWWL, 1958, vol. 1`. You can type such a line yourself; after the ` / ` come `nee`, `lee` or `ls` and any volumes (`cwwl 1958`, `romans`), separated by `;`. `gf`, or `jot find` in the shell, lists them from all notes. `Enter` goes to one and runs it on ministrybooks.org (`K` on the line does too, and `Q` searches your own quotes for it); copy the paragraph and press `gQ`, and the quote takes the line's place. The keys line shows how many are left. On the phone, **Find later** writes the line. They are left out of copies and PDFs.

The quote folder is `~/jot-quotes` (`$JOT_QUOTES`). `gQ` writes to `saved.md`; any `.txt` or `.md` book you put there is searched too, cited by its file name.

`gd` puts the date and time at the top of the note; `Ctrl-T` while typing inserts them at the cursor (`g:jot_date` sets the format).

`gs` asks for the speaker and `gh` for the hymns sung (`499`, `499 1159`, or words from the title). A hymn opens in atlcs.app: on a Mac in the installed app, when it was added to the Dock from Safari, else in the browser. Both go at the top of the note, under a title or date, and leave the cursor where it was. While typing, `Ctrl-L` on a `Speaker:` or `Hymn:` line does the same for that line. `gR` writes the `Scripture Reading:` line below them, or changes it: `eph 1:3-6; rom 8:29` becomes `Eph. 1:3-6; Rom. 8:29`. That line stays in view when `gO` or `zN` hides the notes. When someone else takes over partway through, `gS` adds a `Speaker:` line with the time at the cursor. From there on, `gs` changes that speaker; above it, the earlier one. For a known speaker, initials are enough: `gs`, `rk`, `Enter`. A first or last name in lowercase works too, `rk, em` gives two speakers, `+em` adds one to those already there, and unknown initials ask for the full name once. Names are kept in `~/jot-notes/.speakers`, one per line; `Samuel Carter = sam` adds an acronym of your own. `Ctrl-L` or `K` on a finished `Hymn:` line shows the words, without chords and capo markings; there `o` opens the hymn in [atlcs.app](https://atlcs.app), as does a click on the line in the preview. `gh` searches the titles and the words. They come from Songbase: `npm run songs`, then `npm run build`. They are kept in `data/`, which is gitignored, because many are copyrighted.

While typing an ordinary note under an outline point, press `Ctrl-D` to move just that paragraph to the left margin. Press it again to restore the usual indentation. The `< ` prefix is saved in the source and hidden in the preview and exports.

Press `gO` (capital O) to show only the outline in the preview, including nested points. Meanwhile `j` and `k` go from point to point. Press it again to restore notes, verses and folds.

`:cursor` shows Vim's cursor in the preview, and what is selected; the same command again hides them. `:selection` shows or hides only what is selected. jot remembers both.

**Typing in the preview.** In the Mac app, click a word in the preview and Vim's cursor goes there; double-click to start typing there. What you type goes to Vim, so abbreviations, the outline keys and undo work as always. After a click the cursor shows in the preview, also without `:cursor`, until you move it to another line in Vim. A click below the note goes to its end; a click on a verse or a link still opens it, and dragging selects text to copy. Lists and the `:` line stay on the Vim side.

**Typing data.** `:typing` shows when you began and ended, how long you typed and how fast (WPM), for each speaker in this note and in all notes. Text counts for the speaker whose `Speaker:` line is above it. Breaks over five minutes are left out of the time, and pauses over five seconds out of the typing time. Only numbers are kept, never the text, in `~/jot-notes/.typing`; it is written when the speaker or the note changes, after a break and at the end, so it takes no noticeable time or battery. `:typing off` stops it, everywhere. Typing in the Mac app without Vim and on the phone is counted too; the phone sends its numbers when it syncs, and is left out of the WPM here. The web app counts nothing.

`:typing report` shows more: week by week, without the phone, the speed with and without what abbreviations wrote, corrections for each 100 characters, and how often you used an abbreviation where there was one; the same for each app since the beginning (Vim in the Mac app, Vim in a terminal, click and type, the phone; also for each Mac, if you use more than one); then, from Vim alone, bursts, which is typing without a pause of two seconds: how many, how long and how fast; habits that repeat, such as a character you type at the end of a line and take away again, one letter for another, or two in the wrong order; the letter pairs that are slowest and those you correct most (once they were typed 20 times), the time between characters, the abbreviations that would save the most keys, and shortcuts that are new to you. A correction counts when you delete right before the cursor and type on from there, not when you fix something later. For this, jot keeps sums for each letter pair, each habit and each day in `~/jot-notes/.typing-data-` and the name of the Mac and the month: never words or the order they came in. `:typing off` stops this too.

`:typing points` shows words a minute beside each point in the outline (`gC`), from what you typed on the point and in the notes under it, on all Macs; type it again to hide them. A point needs five seconds of typing. The sums are in `~/jot-notes/.typing-points-` and the name of the Mac, with a hash in place of the point's words, and none are kept for a locked note.

**New abbreviations.** `gw` on a word, or on selected words, asks for an abbreviation. It works at once and is added to the end of `~/.abbrev.vim` (or `$JOT_ABBREV`). Press Enter without one, and the word goes to a list for later, `abbrevs.md` in the notes folder; `:abbrevs list` opens it, and `gw` on a word there gives it one and takes it off.

**Abbreviations you do not use.** When you type out a word in Vim although your abbreviation file has a shorter way, the abbreviation shows under it for a moment, in Vim and in the preview (`:abbrevs off` hides that, `:abbrevs on` brings it back). `:abbrevs` lists those words, with what to type instead, how often it happened and the extra keys. A word you go back into on the same line counts as what it has become: when `opo` wrote *oppose* and you change it to *opportunity*, `opp` shows. It looks at single words, with the same capitals. Only words that have an abbreviation are kept, with a number, in `~/jot-notes/.typed-out-` and the name of the Mac; `:typing off` stops this too.

**Shortcuts you do not use.** `g?` shows in color the keys you have not used yet, and `:unused` lists them, then the others with how often you used them.

Press `gC` for a sidebar with the outline (in the Mac app also **View → Show or Hide Outline**, `Shift-Cmd-O`). Every point is written out in full. It marks the point you are on, and a click on a point goes there in the preview and in Vim. The triangle beside a point closes what is under it, and **−** at the top closes all points; this changes only the sidebar, not Vim's folds. jot remembers whether it is shown. `:typing points` adds words a minute to each point (see Typing data).

Collapse with Vim's fold keys, and the preview follows: `za` toggles the point under the cursor, `zM` collapses all, `zR` expands all. `zn` folds only the notes under this point and `zN` all notes, so every point stays in view; the date, speaker and hymns fold under the title. Meanwhile `j` and `k` go from point to point, over blank lines. Press it again to open them.

Click **Aa** in the preview to adjust text size and side margins for this session, or press `gz` in Vim: `+` and `-` for the size, `<` and `>` for the margins, `0` for the theme's own, `Esc` when done. For saved settings, use `:theme` to edit a custom theme’s `size` and `margin` in pixels. The theme’s `width` can add more space on wide screens. The preview displays curly quotes and apostrophes and turns `--` into an em dash while keeping the note source unchanged.

The preview indents the outline, follows the cursor, and shows Recovery Version verses and footnotes when you hover a reference. It is read-only and stops when Vim exits. It needs `npm run build` once.

`bin/jot` turns off vim-instant-markdown's autostart for that session, so you don't get two previews.

To use it from any Vim session, add this to `~/.vimrc`, then run `:JotPreview` (`:JotStop` ends it):

```vim
set runtimepath+=~/path/to/jot/vim
let g:jot_theme = 'light'      " optional, until you pick one with :theme; the other options are listed in vim/plugin/jot.vim
" let g:jot_autostart = 1      " start for every markdown file
```

## What it does

| | |
|---|---|
| **Vim** | Full Vim emulation (CodeMirror 6 + codemirror-vim). Space is the leader key. `:help` or `Space ?` lists every key. Type in it to filter, or open it pre-filtered with `:help fold`. |
| **Abbreviations** | Loads `~/.abbrev.vim` (or `$JOT_ABBREV`) on start and caches it in IndexedDB. Supports `iab`/`inoreab`/`iabclear`/`una`. Simple `map`/`noremap`/`set` lines are passed to the Vim emulation. Expansion fires on a non-word character, Enter or Esc. A whole whitespace-separated token must match, the way macOS text replacement works, so `*s`/`(x` variants need their own entries and `don't` stays `don't`. `Ctrl-V` before a space inserts it literally. `:T` reloads the file, `:NT` turns abbreviations off, `:ab lhs rhs` adds one. |
| **Cursor & fonts** | Non-blinking block cursor like a terminal, in any font: serif (Iowan, Charter, New York, Palatino…), sans or mono, or any installed font by name. You can set size, line height and text width. Themes: dark, black, light, sepia (`:settings`, `:font charter`, `:theme light`). |
| **Fullscreen** | `:fs` / `Space F`. In Chromium, Esc is captured so Vim keeps it. Hold Esc to leave fullscreen. |
| **Autosave & undo** | Saves about 0.5 s after each change and when you leave the window. The full undo/redo tree is saved with each note, so `u` and `Ctrl-R` still work after you close and reopen it, even days later. One insert session is one undo step, as in Vim. |
| **Outline** | Lines starting with `#`, `I.`, `A.`, `1.`, `a.`, `1)` or `a)` become outline points. Ambiguous markers are resolved from context: `I.` after `H.` is a letter, `V.` after `IV.` is a Roman numeral. Notes go on the lines under any point. Open the panel with `gO`, `Space o` or `Cmd-\`. Panel keys: `j`/`k` move, `h`/`l` collapse/expand, `Enter` jump, `o` add a note at that point, `M`/`R` collapse/expand all. Each point shows how many note lines it has. The current point is highlighted, with a marker showing how far into that point's notes you are. The bottom-right breadcrumb shows the same, e.g. `II › B › 2 · 3/8`. Folding: `za zc zo zM zR`. `]]`/`[[` move to the next/previous point. |
| **Verses** | References such as `Rom. 8:2; 10:4`, `1 Cor 15:45b` and `Jude 9` are detected and underlined. Hover a reference, press `K` or Cmd-click it to see the verses. In the popup, `i` inserts them below as a quote, `a` inserts inline, `y` copies. `:bible Eph 1:22-23` or `Space v` looks up any reference. |
| **Quotes** | `Space q` / `Cmd-'` / `:quote` searches your quote library. Start the query with `wn`, `wl` or `ls` to filter to CWWN, CWWL or Life-study. `Enter` inserts a block quote with its citation, `Shift-Enter` inserts it inline, `Ctrl-O` opens the same search on ministrybooks.org. `Space a` / `:addquote` saves the visual selection (or the clipboard) as a quote, with source suggestions such as `CWWN, vol. 38` and `Life-study of Romans`. `:importbook` indexes `.txt` books you own, paragraph by paragraph. |
| **Command line** | Works like bvim's `:` prompt. As you type, a faint completion appears, with recently used commands ranked first. Arguments complete too: `:font`, `:theme`, `:e <note title>`, `:bible <book>`. `Tab` / `Shift-Tab` cycle the inline matches, `→` accepts, and `Ctrl-F` / `Ctrl-B` step through all suggestions. `Enter` runs the command including its completion. Vim abbreviations such as `q`, `w`, `e`, `s` and `se` keep their meaning. `↑`/`Ctrl-P` and `↓`/`Ctrl-N` recall the last 100 distinct commands, kept across sessions. `Ctrl-W` deletes a word, `Ctrl-U` clears the line. |
| **Notes** | `Space f` / `Cmd-P` / `:e` searches all notes, titles first. `Space n` / `:enew` starts a new note. `:rmnote` deletes the current note. `:saveas` downloads it as `.md`. `:export` / `:import` back up or restore everything as JSON. |

### Recovery Version text

`npm run build` copies your local verse text and footnotes into `dist/`, and all verse lookups use them, offline. Popups list each verse's footnotes; click one to open or close it (a single verse shows them opened). To say where they are, copy `local.example.json` to `local.json` (it is gitignored) and put your paths in it, or set `$JOT_RCV` and `$JOT_NOTES_HTML`; rebuild after changing the files. `rcv` is a text file with one `Gen. 1:1 In the beginning...` line per verse, and `footnotes` a folder with `GenN.htm` to `RevN.htm`. `hymns` (`$JOT_HYMNS`) is optional: a folder with Songbase indexes that fills in missing titles. The text is copyrighted by Living Stream Ministry: `dist/` is gitignored to keep it out of the repo, so don't publish that folder.

Without the file, verses come from api.lsm.org if you add a free app id and token, otherwise from bible-api.com (KJV and others). On a Mac, give them to `jot setup`, or in **Settings** of the Mac app without Vim: the app, the preview, PDFs and the phone all use that one login, kept in `~/Library/Application Support/jot/lsm.json`, which only you can read. The web app (`npm start`) has its own, in `:settings`. The phone gets such verses through the Mac and does not keep them, so they need the Mac awake; searching the Bible for a phrase needs the file.

### Ministry books

The text of CWWN, CWWL and the Life-studies is copyrighted and has no public API, so it is not bundled. The app gives you three ways in instead:

1. Search ministrybooks.org with `Ctrl-O` from the quote picker.
2. Copy a paragraph there, then run `:addquote` (it reads the clipboard). The quote is saved with its citation.
3. Load Markdown or plain-text copies of books you own with `:importbook`.

From then on, `Space q` inserts any of these quotes in two keystrokes.

## Files

```
src/main.js     editor, notes, palettes, outline panel, verse popups, vim commands
src/abbrev.js   :iabbrev engine
src/plain.js    click and type: Enter, Tab and inserting without Vim (the rules are edit.js's)
src/outline.js  outline parser + fold service
src/bible.js    reference regex + verse fetching
src/quotes.js   quote library
src/db.js       IndexedDB (src/rescue.js: what was typed just before the page closed)
live.mjs        preview server, started by the Vim plugin
vim/            Vim plugin (:JotPreview)
library.mjs     quote search for the Vim picker
hymns.mjs       hymn numbers and titles, and their search
volumes.mjs     ministrybooks.org volumes and its search form
note-index.mjs  what was read from each note, kept in ~/Library/Caches/jot so that a search is quick
links.mjs       opens what a link in a note leads to
pdf-view.mjs    the pages of a PDF, or the picture, that a note shows (src/pdf.js: the box they are in)
embed.mjs       the PDFs and pictures to pick from, and the line for one that is dropped
lock.mjs        locked notes: the key while they are open, and erasing old versions (src/lock.js: the format)
find-notes.mjs  notes that mention a verse or have the words (note-search.mjs: what is searched in one)
src/rank.js     the order of what every search finds
app/            the Mac app (bin/app builds and opens it; term.html, src/term.js: its terminal half; test.swift: scripted runs)
share.mjs       formatted copy, HTML and PDF (print.mjs: the printed page, bin/pdf.mjs: both commands, fonts/)
import.mjs      outline importer (bin/import.mjs: the command, pdf-rows.mjs: PDF, bin/ocr.swift: scans)
trash.mjs       delete, restore, move; empties the trash after 30 days
phone.mjs       phone server: sync, and who may ask
desk.mjs        the notes folder for the Mac app without Vim (src/desk.js: the page's side)
typing.mjs      adds what is typed outside Vim to the typing log (src/typing.js counts)
notes.mjs       writes a note that may have changed elsewhere, for both
merge.mjs       two versions of a note put together, for Vim and between Macs (src/merge.js: how)
src/phone.js    phone app (src/edit.js: outline keys, src/study.js: study notes; keep in step with jot.vim)
bin/phone       sets it up
bin/pick.js     color wheel and font list for themes
bin/backup      version history and iCloud copy
setup.mjs       jot setup (bin/setup.mjs: the questions)
rcv.mjs         reads the local Recovery Version text and footnotes at build time
local.mjs       finds those files, from local.json
web-verses.mjs  verses from the web without them, for everything on the Mac and the phone, and the LSM login
bin/jot         opens Vim with the preview
src/live.js     preview page (src/render.js renders the lines)
serve.mjs       zero-dependency static server (+ /abbrev.vim)
```

## License

[GNU AGPL, version 3 or later](LICENSE). The TeX Gyre Schola fonts in `fonts/` have [their own license](fonts/GUST-FONT-LICENSE.txt).
