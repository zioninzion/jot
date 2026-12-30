" jot: live preview of the current Vim buffer in the browser,
" in the manner of vim-instant-markdown.
"
"   :JotPreview    start (or re-open) the preview
"   :JotStop       stop it
"   :theme         choose, make and change themes (:JotTheme)
"   :keys          the line of keys at the bottom, off or on (:JotKeys)
"   :JotNotes      list the notes in the notes folder (gl)
"   :JotTrash      deleted notes, kept for 30 days (t in that list)
"   :cursor        Vim's cursor and selection in the preview, off or on (:JotCursor); :selection for the selection alone
"   :typing        typing speed and time, by speaker (:JotTyping); :typing off stops counting
"   :typing report speed and corrections by week, slow letter pairs, pauses, abbreviations, shortcuts
"   :unused        shortcuts not used yet (:JotUnused)
"   :abbrevs       words typed out that have an abbreviation (:JotAbbrevs); :abbrevs off: do not show it under them
"   :abbrevs list  the words gw put aside, to give them one later (abbrevs.md in the notes folder)
"   :typing points words a minute of each point, in the outline beside the preview (gC), or not
"   :undos         what was undone and then typed over: bring it back (:JotUndos)
"   :sample        a throwaway sample note to try the keys on (:JotSample)
"
" Options (set in ~/.vimrc):
"   g:jot_autostart  1 = start for every markdown file (default 0)
"   g:jot_port       preferred port (default 4748; a free one is used if taken)
"   g:jot_open       command list that opens the URL (default ['open', '-g'])
"   g:jot_theme      the theme until you choose one with :theme (default dark)
"   g:jot_font       any installed font name
"   g:jot_size       font size in px
"   g:jot_width      text width in characters
"   g:jot_date       strftime() format of gd and Ctrl-T (default 12/22/2026 7:30 PM)
"   g:jot_time       strftime() format of the time gS adds (default 7:30 PM)
"   g:jot_bible      command list that shows a verse in a terminal, for gV (default bvim)
"   g:jot_notes      1 = autosave markdown buffers (set by bin/jot)
if exists('g:loaded_jot') || !has('job') || !has('channel') || !has('timers')
  finish
endif
let g:loaded_jot = 1

let s:root = expand('<sfile>:p:h:h:h')
let s:server = s:root . '/live.mjs'
let s:sample = expand('<sfile>:p:h:h') . '/sample.md'
let s:job = v:null
let s:timer = -1
let s:save_timer = -1
let s:sent = []
let s:folds = []

function! s:Running() abort
  return type(s:job) == v:t_job && job_status(s:job) ==# 'run'
endfunction

function! s:Wanted() abort
  return &buftype ==# '' && (&filetype ==# 'markdown' || get(b:, 'jot', 0))
endfunction

function! s:Warn(text) abort
  echohl WarningMsg | echomsg 'jot: ' . a:text | echohl None
  " in insert mode the message line is covered, so show it over the text too
  if exists('*popup_atcursor') && mode() =~# '^i'
    call popup_atcursor(' ' . a:text . ' ', {'time': 2500, 'highlight': 'WarningMsg'})
  endif
endfunction

function! s:Start() abort
  let b:jot = 1
  call s:SetupFolds()
  if s:Running()
    call s:Send({'open': 1})
    call s:Queue()
    return
  endif
  if !executable('node')
    call s:Warn('node not found in $PATH')
    return
  endif
  let [s:sent, s:pace_sent] = [[], []]
  let s:job = job_start(['node', s:server, string(empty($JOT_WINDOW) ? get(g:, 'jot_port', 4748) : str2nr($JOT_WINDOW))], {
        \ 'in_mode': 'raw', 'out_mode': 'nl', 'err_mode': 'nl', 'noblock': 1,
        \ 'out_cb': function('s:OnUrl'), 'err_cb': function('s:OnErr')})
  call s:Send({'opts': s:ThemeOpts(s:Theme()), 'toc': s:Kept('outline'), 'marks': s:Marking()})
  call s:Queue()
endfunction

function! s:Stop() abort
  if s:Running()
    call job_stop(s:job)
  endif
  let s:job = v:null
endfunction

" Replies to s:Look are JSON. The server prints its URL only when no preview tab is already connected.
function! s:OnUrl(ch, url) abort
  if a:url[0] ==# '{'
    let l:res = json_decode(a:url)
    if has_key(l:res, 'edit')
      call s:EditNote(l:res.edit)
    elseif has_key(l:res, 'open')
      call job_start(['open', l:res.open])
    elseif has_key(l:res, 'quotes')
      call s:OpenQuotes(l:res)
    elseif has_key(l:res, 'files')
      call s:OpenFiles(l:res.files)
    elseif has_key(l:res, 'embed')
      call s:Dropped(l:res)
    elseif has_key(l:res, 'volumes')
      call s:OpenVolumes(l:res.volumes)
    elseif has_key(l:res, 'said')
      echo 'jot: ' . l:res.said
      if has_key(l:res, 'reveal')
        call job_start(['open', '-R', l:res.reveal])
      endif
    elseif has_key(l:res, 'words')
      call s:OpenWords(l:res.words)
    elseif has_key(l:res, 'goto')
      call s:GoLine(l:res.goto, get(l:res, 'column', -1), get(l:res, 'insert', 0))
    elseif has_key(l:res, 'bvim')
      call s:OpenBible(l:res.bvim)
    elseif has_key(l:res, 'toc')
      call s:ToggleSidebar()
    elseif has_key(l:res, 'reading')
      call s:TidyReading(l:res.reading)
    elseif has_key(l:res, 'hymns')
      call s:OpenHymns(l:res)
    elseif has_key(l:res, 'error')
      call s:Warn(l:res.error)
    else
      call s:OpenPicker(l:res)
    endif
    return
  endif
  " the Mac app shows the preview itself, on the port it gave in $JOT_WINDOW
  let l:cmd = empty($JOT_WINDOW) ? get(g:, 'jot_open', ['open', '-g']) : []
  if !empty(l:cmd)
    call job_start(l:cmd + [a:url])
  endif
endfunction

function! s:OnErr(ch, text) abort
  call s:Warn(a:text)
endfunction

function! s:Send(msg) abort
  if s:Running()
    call ch_sendraw(s:job, json_encode(a:msg) . "\n")
  endif
endfunction

" Typing only ever sets a timer; bursts of keys collapse into one update.
function! s:Queue() abort
  if s:timer == -1 && s:Running() && s:Wanted()
    let s:timer = timer_start(20, function('s:Flush'))
  endif
endfunction

function! s:Flush(timer) abort
  let s:timer = -1
  if !s:Running() || !s:Wanted()
    return
  endif
  if !empty(s:placed) && s:placed != [bufnr('%'), line('.')]
    " typing and selecting go on from the click; moving away ends it
    call s:Place(mode() ==# 'n' ? [] : [bufnr('%'), line('.')])
  endif
  let l:path = expand('%:p')
  let l:note = s:MessageOf(l:path)
  " a study note is shown on top of its message note
  let l:study = l:note !=# l:path && s:Exists(l:note)
  if l:study
    let l:msg = {'away': 1, 'sel': 0}
  else
    let l:note = l:path
    let s:folds = s:ClosedFolds()
    let l:at = foldclosed('.')
    let l:msg = {'line': l:at > 0 ? l:at : line('.'), 'folds': s:folds, 'outlineOnly': get(b:, 'jot_outline_only', 0),
          \ 'column': l:at > 0 ? 0 : strchars(strpart(getline('.'), 0, col('.') - 1)), 'away': 0, 'insert': mode() =~# '^[iR]', 'sel': s:Selection()}
  endif
  let l:now = [s:Version(l:note), l:path ==# '' ? '' : s:Version(s:StudyOf(l:note))]
  if l:now != s:sent
    let s:sent = l:now
    let l:msg.lines = s:Lines(l:note)
    let l:msg.title = fnamemodify(l:note, ':t')
    let l:msg.study = s:Overlay(l:note)
  endif
  if !l:study && s:pace_on
    let l:now = [l:note, line('$'), s:pace_n]
    if l:now != s:pace_sent
      let s:pace_sent = l:now
      let l:msg.wpm = s:PaceOf(l:note)
    endif
  endif
  if l:study
    let l:point = s:PointHere()
    if !empty(l:point)
      let l:msg.line = l:point.line
      let l:msg.column = 0
    endif
  endif
  if !empty(l:msg)
    call s:Send(l:msg)
  endif
endfunction

" Runs on its own, so quitting Vim neither waits for it nor stops it
let s:unsaved = 0
let s:backed_up = localtime()
function! s:Backup() abort
  if s:unsaved && get(g:, 'jot_notes', 0)
    call job_start([s:root . '/bin/backup'], {'stoponexit': '', 'in_io': 'null', 'out_io': 'null', 'err_io': 'null'})
    let s:unsaved = 0
    let s:backed_up = localtime()
  endif
endfunction

function! s:Autosave(delay) abort
  if !get(g:, 'jot_notes', 0) || !s:Wanted()
    return
  endif
  call timer_stop(s:save_timer)
  if a:delay
    let s:save_timer = timer_start(a:delay, {-> s:Save()})
  else
    call s:Save()
  endif
endfunction

" The phone (or another window) can change a note that is open here. Without changes of our
" own it is simply loaded again; otherwise the changes of both go into it (src/merge.js), or, when both
" changed the same words, what is on disk is kept beside it as a copy.
function! s:Hash(file) abort
  return filereadable(a:file) ? sha256(join(readfile(a:file, 'b'), "\n")) : ''
endfunction

function! s:OnDisk() abort
  let l:file = expand('%:p')
  let l:lines = filereadable(l:file) ? readfile(l:file, 'b') : []
  let b:jot_text = join(l:lines, "\n")
  let b:jot_disk = filereadable(l:file) ? sha256(b:jot_text) : ''
  if s:IsLocked(l:lines)
    let b:jot_text = join(s:Plain(l:lines) + [''], "\n")
  endif
  " the other version is in this one now
  if !empty(get(b:, 'jot_merged', []))
    if sha256(b:jot_text) ==# b:jot_merged[1]
      call delete(b:jot_merged[0])
    endif
    let b:jot_merged = []
  endif
endfunction

" Puts what changed on disk into the note as it is here; 0 when both changed the same words
function! s:MergeIn(theirs) abort
  let l:ours = join(getline(1, '$') + [''], "\n")
  let l:ask = {'base': b:jot_text, 'ours': l:ours, 'theirs': a:theirs, 'line': line('.') - 1,
        \ 'ideas': index(['ideas.md', 'abbrevs.md'], s:InNotes(expand('%:p'))) >= 0}
  if get(b:, 'jot_lock', 0)
    " system() would put the text in a file on its way
    let l:got = get(s:LockDo(extend(l:ask, {'op': 'merge'})), 'value', 0)
    if type(l:got) != v:t_dict
      return 0
    endif
  else
    let l:got = system('node ' . shellescape(s:root . '/merge.mjs') . ' text', json_encode(l:ask))
    if v:shell_error || l:got[0] !=# '{'
      return 0
    endif
    let l:got = json_decode(l:got)
  endif
  let l:new = split(l:got.text, "\n", 1)
  if len(l:new) > 1 && l:new[-1] ==# ''
    call remove(l:new, -1)
  endif
  let l:view = winsaveview()
  let l:folds = s:ClosedFolds()
  let l:line = getline('.')
  let [l:row, l:col, l:last] = [line('.'), col('.'), line('$')]
  " only the lines that differ, as one step to undo
  if mode() =~# '^i'
    let &g:undolevels = &g:undolevels
  endif
  let l:a = 0
  while l:a < min([l:last, len(l:new)]) && getline(l:a + 1) ==# l:new[l:a]
    let l:a += 1
  endwhile
  let l:z = 0
  while l:z < min([l:last, len(l:new)]) - l:a && getline(l:last - l:z) ==# l:new[-1 - l:z]
    let l:z += 1
  endwhile
  let l:lines = l:new[l:a : len(l:new) - l:z - 1]
  let l:old = l:last - l:a - l:z
  let l:n = min([l:old, len(l:lines)])
  if l:n
    call setline(l:a + 1, l:lines[: l:n - 1])
  endif
  if len(l:lines) > l:n
    call append(l:a + l:n, l:lines[l:n :])
  elseif l:old > l:n
    silent call deletebufline('%', l:a + l:n + 1, l:a + l:old)
  endif
  for [l:from, l:to] in l:folds
    if l:to <= l:a || l:from > l:a + l:old
      silent! execute (l:from + (l:from > l:a ? len(l:new) - l:last : 0)) . 'foldclose'
    endif
  endfor
  let l:at = min([l:got.line + 1, line('$')])
  let l:now = getline(l:at)
  let l:head = strpart(l:line, 0, l:col - 1)
  call extend(l:view, {'topline': max([1, l:view.topline + l:at - l:row])})
  call winrestview(l:view)
  " the same place in the line, counted from its end when something changed in front of it
  call cursor(l:at, strpart(l:now, 0, len(l:head)) ==# l:head ? l:col : max([1, len(l:now) - (len(l:line) - l:col)]))
  if mode() =~# '^i'
    " what is typed from here on is undone on its own
    call feedkeys("\<C-G>u", 'ni')
  endif
  call s:Queue()
  return 1
endfunction

" Runs before a note is written. Vim asks before it overwrites a file that changed, even with
" !, but not when there is no file; so the other version is moved out of the way.
function! s:KeepOther(...) abort
  let l:file = expand('%:p')
  let l:disk = s:Hash(l:file)
  let l:known = get(b:, 'jot_disk', '')
  if l:disk ==# '' || l:known ==# '' || l:disk ==# l:known
    return
  endif
  let l:lines = readfile(l:file, 'b')
  let l:theirs = join(l:lines, "\n")
  if s:IsLocked(l:lines)
    let l:plain = s:Plain(l:lines)
    if empty(l:plain)
      throw 'jot: locked on another device; type :Lock to save this'
    endif
    let l:theirs = join(l:plain + [''], "\n")
    if !get(b:, 'jot_lock', 0)
      let b:jot_raw = join(l:lines, "\n")
      call s:Guard()
      let l:turned = 1
    endif
  endif
  let l:copy = expand('%:p:r') . ' (other ' . strftime('%Y-%m-%d %H%M%S') . ').md'
  if filereadable(l:copy) || rename(l:file, l:copy) != 0
    return
  endif
  if l:theirs ==# join(getline(1, '$') + [''], "\n")
    call delete(l:copy)
  elseif s:MergeIn(l:theirs)
    " that version stays until this one is on disk
    let b:jot_merged = [l:copy, sha256(join(getline(1, '$') + [''], "\n"))]
    echo 'jot: this note also changed elsewhere; the changes of both are in it'
  else
    call s:Warn('this note also changed elsewhere; that version is in "' . fnamemodify(l:copy, ':t:r') . '"')
  endif
  if a:0 && exists('l:turned')
    " Vim has begun to write it as it was, not locked
    throw 'jot: this note is locked now; save it again'
  endif
endfunction

" With 'autoread' set by bin/jot, checktime loads an unchanged buffer again by itself
function! s:LoadAgain(timer) abort
  if s:Wanted() && get(b:, 'jot_disk', '') !=# '' && !filereadable(expand('%:p'))
    let b:jot_disk = ''
    call s:Warn('this note was moved or deleted elsewhere; typing here saves it again')
    return
  endif
  if getcmdwintype() ==# '' && mode() =~# '^[ni]' && s:Wanted() && !&modified && index(['', get(b:, 'jot_disk', '')], s:Hash(expand('%:p'))) < 0
    let l:view = winsaveview()
    let l:folds = s:ClosedFolds()
    if get(b:, 'jot_lock', 0)
      silent! edit!
    else
      silent! execute 'checktime' bufnr('%')
    endif
    for [l:from, l:to] in l:folds
      silent! execute l:from . 'foldclose'
    endfor
    call winrestview(l:view)
    call s:Queue()
  endif
endfunction

function! s:Save() abort
  if s:Wanted() && &modified && !&readonly && expand('%') !=# ''
    if pumvisible() && index(['', get(b:, 'jot_disk', '')], s:Hash(expand('%:p'))) < 0
      " the text cannot change under an open menu
      call s:Autosave(500)
      return
    endif
    try
      " by hand: a save made inside an autocommand does not run the ones for writing
      call s:KeepOther()
      silent update
      call s:OnDisk()
      let s:unsaved = 1
      if localtime() - s:backed_up > 300
        call s:Backup()
      endif
    catch
      call s:Warn('autosave failed: ' . v:exception)
    endtry
  endif
endfunction

function! s:OnFileType() abort
  if get(g:, 'jot_autostart', 0)
    if s:Running()
      call s:SetupFolds()
    else
      call s:Start()
    endif
  endif
endfunction

" ── outline folding ──────────────────────────────────────────────────────
" Same marker rules as src/outline.js. A single-# title is not foldable, so zM
" collapses to the main points and not to one line.
let s:speaker_line = '^\s*speakers\?:'
let s:hymn_line = '^\s*hymns\?:'
let s:reading_line = '^\s*scripture readings\?:'
let s:find_line = '^\s*find:'
let s:roman = {'i': 1, 'v': 5, 'x': 10, 'l': 50, 'c': 100, 'd': 500, 'm': 1000}
function! s:Roman(s) abort
  let l:n = 0
  let l:v = map(split(tolower(a:s), '\zs'), 'get(s:roman, v:val, 0)')
  for l:i in range(len(l:v))
    let l:n += l:v[l:i] < get(l:v, l:i + 1, 0) ? -l:v[l:i] : l:v[l:i]
  endfor
  return l:n
endfunction

" Returns [fold levels, ranks, ends inside a code fence]. a:empty is the number of a line
" whose bare marker counts as a point (the one being started), or 0.
function! s:Parse(empty, ...) abort
  let l:lines = a:0 ? a:1 : getline(1, '$')
  let l:out = []
  let l:ranks = []
  let l:stack = []
  let l:level = 0
  let l:fence = 0
  let [l:lr, l:lu, l:ll, l:llr] = [0, 0, 0, 0]
  for l:t in l:lines
    if len(l:ranks) + 1 == a:empty
      let l:t .= ' x'
    endif
    if l:t =~# '^\s*\(```\|\~\~\~\)'
      let l:fence = !l:fence
    endif
    let l:rank = 0
    let l:m = l:fence ? [] : matchlist(l:t, '\v\C^\s*%((#{1,6})|([IVXLCDM]+|[A-Z]|\d+|[a-z]+)([.)])|\((\d+|[a-z])\))\s+\S')
    if !empty(l:m)
      let l:k = l:m[2]
      let l:c = char2nr(l:k)
      if l:m[1] !=# ''
        let l:rank = len(l:m[1])
      elseif l:m[4] !=# ''
        let l:rank = l:m[4] =~# '\d' ? 15 : 16
      elseif l:m[3] ==# ')' && l:k =~# '^\%(\d\+\|[a-z]\)$'
        let l:rank = l:k =~# '\d' ? 15 : 16
      elseif l:k =~# '^\d\+$'
        let l:rank = 12
        let [l:ll, l:llr] = [0, 0]
      else
        let l:ur = l:k =~# '\v^X{0,3}(IX|IV|V?I{0,3})$'
        let l:lrom = l:k =~# '\v^x{0,3}(ix|iv|v?i{0,3})$'
        if l:k =~# '^[A-Z]$' && !(l:ur && l:c != l:lu + 1 && (s:Roman(l:k) == l:lr + 1 || (l:k ==# 'I' && !l:lu)))
          let l:rank = 11
          let [l:lu, l:ll, l:llr] = [l:c, 0, 0]
        elseif l:ur
          let l:rank = 10
          let [l:lr, l:lu, l:ll, l:llr] = [s:Roman(l:k), 0, 0, 0]
        elseif l:k =~# '^[a-z]$' && !(l:lrom && l:c != l:ll + 1 && l:llr && s:Roman(l:k) == l:llr + 1)
          let l:rank = 13
          let l:ll = l:c
        elseif l:lrom
          let l:rank = 14
          let l:llr = s:Roman(l:k)
        endif
      endif
    endif
    call add(l:ranks, l:rank)
    if l:rank
      while !empty(l:stack) && l:stack[-1] >= l:rank
        call remove(l:stack, -1)
      endwhile
      if l:rank > 1
        call add(l:stack, l:rank)
      endif
      let l:level = len(l:stack)
      " blank lines before a point stay outside the previous point's fold
      let l:i = len(l:out) - 1
      while l:i >= 0 && l:lines[l:i] =~# '^\s*$'
        let l:out[l:i] = max([l:level - 1, 0])
        let l:i -= 1
      endwhile
      call add(l:out, l:level ? '>' . l:level : 0)
    elseif !l:fence && l:t =~? s:speaker_line
      " a new speaker is never folded into the point before
      let l:stack = []
      let l:level = 0
      call add(l:out, 0)
    else
      call add(l:out, l:level)
    endif
  endfor
  return [l:out, l:ranks, l:fence]
endfunction

function! JotFold(lnum) abort
  if get(b:, 'jot_fold_tick', -1) != b:changedtick
    let b:jot_folds = get(b:, 'jot_own', 0) ? s:Own()[0] : s:Parse(0)[0]
    let b:jot_fold_tick = b:changedtick
  endif
  return get(b:jot_folds, a:lnum - 1, 0)
endfunction

" For zn and zN: [fold levels, lines that have notes]. Here a fold is one point and its own notes,
" so the points under it stay in view. The title takes the date, speaker and hymns; a scripture
" reading stays in view. In a study note, a question and its answer
function! s:Own() abort
  let l:lines = getline(1, '$')
  let l:ranks = s:Parse(0)[1]
  let l:study = s:IsStudy()
  " blank: the lines up to this one are settled
  let [l:out, l:starts, l:at, l:blank] = [[], [], 0, 0]
  for l:i in range(len(l:lines))
    let l:t = l:lines[l:i]
    if l:t !~# '\S'
      call add(l:out, 0)
      continue
    endif
    if l:study ? l:t =~# s:block_start : (l:ranks[l:i] || l:t =~? s:reading_line || !l:at)
      let l:at = l:study && l:t =~# '^\s*#\s' ? 0 : l:i + 1
      call add(l:out, l:at ? '>1' : 0)
    elseif !l:at
      call add(l:out, 0)
    else
      " blank lines count only between two lines of the same notes
      for l:j in range(l:blank, l:i - 1)
        let l:out[l:j] = 1
      endfor
      call add(l:out, 1)
      if get(l:starts, -1, 0) != l:at
        call add(l:starts, l:at)
      endif
    endif
    let l:blank = l:i + 1
  endfor
  return [l:out, l:starts]
endfunction

" Whole branches (0), or only each point's own notes (1). Everything is open afterwards
function! s:FoldShape(own) abort
  if get(b:, 'jot_own', 0) == a:own
    return
  endif
  let b:jot_own = a:own
  unlet! b:jot_fold_tick
  let l:view = winsaveview()
  setlocal foldmethod=manual foldenable foldlevel=99
  silent! normal! zE
  setlocal foldmethod=expr
  call winrestview(l:view)
  call s:PointKeys()
endfunction

" j and k go from point to point while notes are folded (zn, zN) or only the outline is shown (gO)
function! s:PointKeys() abort
  let l:on = get(b:, 'jot_own', 0) || get(b:, 'jot_outline_only', 0)
  for [l:key, l:way] in [['j', 'j'], ['k', 'k'], ['<Down>', 'j'], ['<Up>', 'k']]
    for l:mode in ['n', 'x']
      if l:on
        execute l:mode . 'noremap <buffer> <silent>' l:key '<Cmd>call <SID>Line("' . l:way . '")<CR>'
      else
        execute 'silent!' l:mode . 'unmap <buffer>' l:key
      endif
    endfor
  endfor
endfunction

" j and k while notes are folded: from a point straight to the next line in view, over the blank
" lines between them. From a line of open notes they move as always
function! s:Line(way) abort
  if get(b:, 'jot_outline_only', 0) && !s:IsStudy()
    call s:PointLine(a:way)
    return
  endif
  for l:i in range(v:count1)
    let l:levels = s:Own()[0]
    let l:from = getcurpos()
    let l:start = foldclosed('.') > 0 ? foldclosed('.') : line('.')
    let l:skip = l:levels[l:start - 1] is# '>1'
    let l:was = 0
    while l:was != line('.')
      let l:was = line('.')
      execute 'normal!' a:way
      if !l:skip || getline('.') =~# '\S'
        break
      endif
    endwhile
    " only blank lines on this side
    if l:skip && getline('.') !~# '\S'
      call setpos('.', l:from)
      break
    endif
  endfor
endfunction

" With gO: to the next point, heading or scripture reading, which are all the preview shows
function! s:PointLine(way) abort
  let l:lines = getline(1, '$')
  let l:ranks = s:Parse(0)[1]
  let l:Shown = {n -> (l:ranks[n - 1] || l:lines[n - 1] =~? s:reading_line) && (foldclosed(n) < 0 || foldclosed(n) == n)}
  let l:n = line('.')
  " in the notes of a point, the preview marks that point: start from there
  while l:n > 1 && !l:Shown(l:n)
    let l:n -= 1
  endwhile
  let l:to = 0
  for l:i in range(v:count1)
    let l:n += a:way ==# 'j' ? 1 : -1
    while l:n >= 1 && l:n <= len(l:lines) && !l:Shown(l:n)
      let l:n += a:way ==# 'j' ? 1 : -1
    endwhile
    if l:n < 1 || l:n > len(l:lines)
      break
    endif
    let l:to = l:n
  endfor
  if l:to
    call cursor(l:to, 1)
    normal! ^
  endif
endfunction

function! s:FoldBranches(keys) abort
  call s:FoldShape(0)
  execute 'normal!' a:keys
endfunction

" zn: the notes of this point; zN: all notes. Again opens them
function! s:FoldNotes(all) abort
  let [l:levels, l:starts] = s:Own()
  let l:line = foldclosed('.') > 0 ? foldclosed('.') : line('.')
  if !a:all
    while l:line > 1 && l:levels[l:line - 1] isnot# '>1'
      let l:line -= 1
    endwhile
    call filter(l:starts, 'v:val == l:line')
  endif
  if empty(l:starts)
    call s:Warn(a:all ? 'no notes to fold' : 'no notes under this point')
    return
  endif
  call s:FoldShape(1)
  setlocal foldenable
  let l:open = filter(copy(l:starts), 'foldclosed(v:val) < 0')
  for l:n in empty(l:open) ? l:starts : l:open
    execute l:n . (empty(l:open) ? 'foldopen' : 'foldclose')
  endfor
  if foldclosed('.') > 0
    call cursor(foldclosed('.'), 1)
    normal! ^
  endif
  if empty(s:ClosedFolds())
    call s:FoldShape(0)
  endif
endfunction

function! JotFoldText() abort
  let l:n = v:foldend - v:foldstart
  return getline(v:foldstart) . '  ⋯ ' . l:n . (l:n == 1 ? ' line' : ' lines') . ' '
endfunction

function! s:SetupFolds() abort
  setlocal foldmethod=expr foldexpr=JotFold(v:lnum) foldtext=JotFoldText()
  setlocal foldlevel=99 foldminlines=1 foldenable
  inoremap <buffer> <silent> <expr> <CR> <SID>Enter()
  inoremap <buffer> <silent> <expr> <Tab> <SID>Shift(1, "\<Tab>")
  inoremap <buffer> <silent> <expr> <S-Tab> <SID>Shift(0, "\<S-Tab>")
  inoremap <buffer> <silent> <expr> <C-D> <SID>OutdentNote()
  inoremap <buffer> <silent> <expr> <C-J> <SID>Next()
  nmap <buffer> <silent> <C-J> A<C-J>
  for l:map in ['nnoremap', 'xnoremap', 'onoremap']
    execute l:map '<buffer> <silent> ]] <Cmd>call <SID>Jump(1)<CR>'
    execute l:map '<buffer> <silent> [[ <Cmd>call <SID>Jump(-1)<CR>'
  endfor
  nnoremap <buffer> <silent> zn <Cmd>call <SID>FoldNotes(0)<CR>
  nnoremap <buffer> <silent> zN <Cmd>call <SID>FoldNotes(1)<CR>
  nnoremap <buffer> <silent> zM <Cmd>call <SID>FoldBranches('zM')<CR>
  nnoremap <buffer> <silent> zR <Cmd>call <SID>FoldBranches('zR')<CR>
  nnoremap <buffer> <silent> K <Cmd>call <SID>LookHere()<CR>
  inoremap <buffer> <silent> <C-L> <Cmd>call <SID>LookHere()<CR>
  nnoremap <buffer> <silent> <C-L> <Cmd>call <SID>LookHere()<CR>
  nnoremap <buffer> <silent> Q <Cmd>call <SID>Quote('')<CR>
  inoremap <buffer> <silent> <C-Q> <Cmd>call <SID>Quote('')<CR>
  nnoremap <buffer> <silent> gQ <Cmd>call <SID>QuoteAdd('')<CR>
  call s:ShowKeys()
  nnoremap <buffer> <silent> gs <Cmd>call <SID>Speaker('')<CR>
  nnoremap <buffer> <silent> go <Cmd>call <SID>GoStudy()<CR>
  nnoremap <buffer> <silent> ga <Cmd>call <SID>Ask()<CR>
  inoremap <buffer> <silent> <C-A> <C-]><Cmd>call <SID>Ask()<CR>
  nnoremap <buffer> <silent> gA <Cmd>call <SID>StudyNote()<CR>
  nnoremap <buffer> <silent> gy <Cmd>call <SID>Share()<CR>
  nnoremap <buffer> <silent> gb <Cmd>call <SID>Verses(0)<CR>
  nnoremap <buffer> <silent> gp <Cmd>call <SID>GoPoint()<CR>
  nnoremap <buffer> <silent> gO <Cmd>call <SID>OutlineOnly()<CR>
  nnoremap <buffer> <silent> gC <Cmd>call <SID>ToggleSidebar()<CR>
  nnoremap <buffer> <silent> gB <Cmd>call <SID>Verses(1)<CR>
  nnoremap <buffer> <silent> gV <Cmd>call <SID>Bible()<CR>
  nnoremap <buffer> <silent> gz <Cmd>call <SID>Adjust()<CR>
  nnoremap <buffer> <silent> gw <Cmd>call <SID>NewAbbrev('')<CR>
  xnoremap <buffer> <silent> gw <Cmd>call <SID>NewAbbrev(<SID>Chosen())<CR>
  nnoremap <buffer> <silent> gr <Cmd>call <SID>NotesHere()<CR>
  nnoremap <buffer> <silent> gl <Cmd>call <SID>Notes('')<CR>
  nnoremap <buffer> <silent> gx <Cmd>call <SID>Follow()<CR>
  nnoremap <buffer> <silent> gP <Cmd>call <SID>Embed('')<CR>
  nnoremap <buffer> <silent> gf <Cmd>call <SID>Finds()<CR>
  nnoremap <buffer> <silent> gn <Cmd>call <SID>Note()<CR>
  inoremap <buffer> <silent> <C-F> <C-]><Cmd>call <SID>Note()<CR>
  nnoremap <buffer> <silent> gS <Cmd>call <SID>Speaker('', 1)<CR>
  nnoremap <buffer> <silent> g? <Cmd>call <SID>Help()<CR>
  nnoremap <buffer> <silent> gd <Cmd>call <SID>Date()<CR>
  inoremap <buffer> <silent> <expr> <C-T> "\<C-]>" . <SID>Now()
  nnoremap <buffer> <silent> gh <Cmd>call <SID>Hymn('')<CR>
  nnoremap <buffer> <silent> gR <Cmd>call <SID>Reading('')<CR>
  if get(g:, 'jot_notes', 0)
    call s:CountKeys()
  endif
endfunction

" ]] and [[: to the next or previous point or heading, or question in a study note. Those inside
" a closed fold are passed over
function! s:Jump(way) abort
  let l:marks = s:Parse(0)[1]
  let l:study = s:IsStudy()
  let l:n = line('.')
  let l:to = l:n
  let l:left = v:count1
  while l:left > 0
    let l:n += a:way
    if l:n < 1 || l:n > line('$')
      break
    endif
    if (l:marks[l:n - 1] || (l:study && getline(l:n) =~# s:block_start)) && (foldclosed(l:n) < 0 || foldclosed(l:n) == l:n)
      let l:to = l:n
      let l:left -= 1
    endif
  endwhile
  if l:to != line('.')
    normal! m'
    call cursor(l:to, 1)
    normal! ^
  endif
endfunction

" gC: the outline beside the note in the preview. Kept in the notes folder, like the theme
function! s:Kept(name) abort
  return filereadable(s:NotesDir() . '/.' . a:name) && get(readfile(s:NotesDir() . '/.' . a:name, '', 1), 0, '') ==# '1'
endfunction

" Turns it over, and returns what it is now
function! s:Toggle(name) abort
  let l:on = !s:Kept(a:name)
  call mkdir(s:NotesDir(), 'p')
  call writefile([l:on], s:NotesDir() . '/.' . a:name)
  return l:on
endfunction

function! s:ToggleSidebar() abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
    return
  endif
  call s:Send({'toc': s:Toggle('outline')})
endfunction

" gz: the text size and margins of the preview, from the keyboard. As with Aa there, for this session
function! s:Adjust() abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
    return
  endif
  call s:Send({'adjust': {'open': 1}})
  call popup_create(' + -  text size    < >  margins    0  as the theme has them    Esc  done ', {'pos': 'botleft', 'line': &lines - 1, 'col': 1, 'mapping': 0,
        \ 'highlight': 'Normal', 'border': [], 'borderchars': ['─', '│', '─', '│', '┌', '┐', '┘', '└'], 'zindex': 300, 'filter': function('s:AdjustKey')})
endfunction

function! s:AdjustKey(id, key) abort
  let l:do = get({'+': {'size': 1}, '=': {'size': 1}, 'k': {'size': 1}, "\<Up>": {'size': 1}, '-': {'size': -1}, 'j': {'size': -1}, "\<Down>": {'size': -1},
        \ '>': {'margin': 1}, '.': {'margin': 1}, 'l': {'margin': 1}, "\<Right>": {'margin': 1}, '<': {'margin': -1}, ',': {'margin': -1}, 'h': {'margin': -1}, "\<Left>": {'margin': -1},
        \ '0': {'reset': 1}}, a:key, {})
  if !empty(l:do)
    call s:Send({'adjust': l:do})
  elseif index(["\<Esc>", "\<CR>", "\<C-C>", 'q', 'g'], a:key) >= 0
    call popup_close(a:id)
    call s:Send({'adjust': {'open': 0}})
  endif
  return 1
endfunction

" :cursor shows Vim's cursor and selection in the preview; :selection only the selection, or not. After a
" click in the preview both show as well, s:placed being [buffer, line], until the cursor goes to another line
let s:placed = []
function! s:Marking() abort
  let l:cursor = s:Kept('cursor') || !empty(s:placed)
  let s:marking = {'cursor': l:cursor, 'selection': filereadable(s:NotesDir() . '/.selection') ? s:Kept('selection') : l:cursor}
  return s:marking
endfunction

function! s:Place(at) abort
  let l:changed = empty(s:placed) != empty(a:at)
  let s:placed = a:at
  if l:changed
    call s:Send({'marks': s:Marking()})
  endif
endfunction

function! s:ToggleMark(name) abort
  " from what shows now, which a click or another window may have made different from what is kept
  let l:on = !(exists('s:marking') ? s:marking : s:Marking())[a:name]
  call mkdir(s:NotesDir(), 'p')
  call writefile([l:on], s:NotesDir() . '/.' . a:name)
  if a:name ==# 'cursor'
    let s:placed = []
    call delete(s:NotesDir() . '/.selection') " it goes with the cursor again
  endif
  call s:Send({'marks': s:Marking()})
  call s:Queue()
  echo 'jot: the ' . a:name . ' is ' . (l:on ? '' : 'not ') . 'shown in the preview'
endfunction

" The selection, as src/cursor.js takes it, or 0
function! s:Selection() abort
  let l:kind = get({'v': 'v', 'V': 'V', "\<C-V>": 'b'}, mode(), '')
  if l:kind ==# '' || !get(get(s:, 'marking', {}), 'selection', 0)
    return 0
  endif
  let l:ends = []
  for l:at in ['v', '.']
    call add(l:ends, [line(l:at), strchars(strpart(getline(l:at), 0, col(l:at) - 1))])
  endfor
  let [l:a, l:z] = l:ends[0][0] < l:ends[1][0] || (l:ends[0][0] == l:ends[1][0] && l:ends[0][1] <= l:ends[1][1]) ? l:ends : reverse(l:ends)
  if l:kind ==# 'b' && l:a[1] > l:z[1]
    let [l:a, l:z] = [[l:a[0], l:z[1]], [l:z[0], l:a[1]]]
  endif
  return {'kind': l:kind, 'from': l:a, 'to': [l:z[0], l:z[1] + 1]}
endfunction

command! JotCursor call s:ToggleMark('cursor')
command! JotSelection call s:ToggleMark('selection')
cnoreabbrev <expr> cursor getcmdtype() ==# ':' && getcmdline() ==# 'cursor' ? 'JotCursor' : 'cursor'
cnoreabbrev <expr> selection getcmdtype() ==# ':' && getcmdline() ==# 'selection' ? 'JotSelection' : 'selection'

" A point was clicked there, or, in the Mac app, a character of the text; insert: start typing. The preview shows the message note, also from its study note
function! s:GoLine(line, column, insert) abort
  if mode() !~# '^[ni]' || getcmdwintype() !=# ''
    return
  endif
  " a list or a question is open: the keys would go to it
  if a:insert && exists('*popup_list') && !empty(filter(popup_list(), 'has_key(popup_getoptions(v:val), "filter")'))
    return
  endif
  let l:path = expand('%:p')
  let l:note = s:MessageOf(l:path)
  if l:note !=# l:path && s:Exists(l:note)
    let l:win = s:Buf(l:note) ? bufwinid(s:Buf(l:note)) : -1
    if l:win < 0
      call s:Warn('go opens the message note; then a click goes to the point')
      return
    endif
    call win_gotoid(l:win)
  elseif !s:Wanted()
    return
  endif
  if mode() ==# 'n'
    normal! m'
  endif
  call cursor(a:line, 1)
  let l:text = getline('.')
  " a column counts characters; without one, the first that is not a space
  call cursor(0, a:column < 0 ? indent('.') + 1 : len(strcharpart(l:text, 0, a:column)) + 1)
  if foldclosed('.') > 0 && (a:insert || foldclosed('.') < line('.'))
    normal! zv
  endif
  if mode() ==# 'i'
    " what is typed here is undone on its own
    call feedkeys("\<C-G>u", 'n')
  elseif a:insert
    call feedkeys(a:column >= strchars(l:text) ? 'A' : 'i', 'n')
  endif
  if a:column >= 0
    call s:Place([bufnr('%'), line('.')])
  endif
  call s:Queue()
  redraw
endfunction

" gp: to a point by its path, such as II.B.3. The cursor goes along while it is typed; it stays there
" once no longer path begins that way, or with Enter. Esc goes back
function! s:GoPoint() abort
  let l:points = s:IsStudy() ? [] : s:Points(getline(1, '$'))
  if empty(l:points)
    call s:Warn(s:IsStudy() ? 'go opens the message note; gp works there' : 'no points yet')
    return
  endif
  let l:view = winsaveview()
  let l:from = line('.')
  let l:typed = ''
  let l:said = ''
  normal! m'
  while 1
    redraw
    echo 'Go to point (II.B.3): ' . l:typed . l:said
    let l:said = ''
    let l:key = s:GetKey()
    if l:key ==# "\<Esc>" || l:key ==# "\<C-C>"
      call winrestview(l:view)
      break
    elseif l:key ==# "\<CR>"
      break
    elseif l:key ==# "\<BS>"
      let l:typed = strcharpart(l:typed, 0, strchars(l:typed) - 1)
    elseif l:key =~# '^[[:alnum:]. ()]$'
      let l:typed .= l:key
    else
      " any other key is meant for Vim
      call feedkeys(l:key, 'm')
      break
    endif
    let l:path = substitute(tr(l:typed, ' ', '.'), '[()]', '', 'g')
    let l:path = substitute(substitute(l:path, '\.\+', '.', 'g'), '\.$', '', '')
    let l:hits = filter(copy(l:points), 'stridx(v:val.path, l:path) == 0')
    if empty(l:hits)
      let l:hits = filter(copy(l:points), 'stridx(tolower(v:val.path), tolower(l:path)) == 0')
    endif
    if empty(l:hits)
      let l:said = '   no such point'
      let l:typed = strcharpart(l:typed, 0, strchars(l:typed) - 1)
      continue
    endif
    let l:exact = filter(copy(l:hits), 'v:val.path ==? l:path')
    if empty(l:exact)
      continue
    endif
    " the numbers may start over after another speaker: the nearest one
    call sort(l:exact, {a, b -> abs(a.line - l:from) - abs(b.line - l:from)})
    call cursor(l:exact[0].line, 1)
    normal! zv^
    call s:Queue()
    if len(l:exact) == len(l:hits)
      redraw
      call s:SwallowDot(l:key)
      break
    endif
  endwhile
  redraw
  echo ''
  call s:Queue()
endfunction

function! s:GetKey() abort
  let l:key = getchar()
  return type(l:key) == v:t_number ? nr2char(l:key) : l:key
endfunction

" A dot typed after the last number would repeat the last change
function! s:SwallowDot(key) abort
  let l:start = reltime()
  while a:key !=# '.' && reltimefloat(reltime(l:start)) < 0.6
    let l:key = getchar(0)
    if l:key isnot# 0
      let l:key = type(l:key) == v:t_number ? nr2char(l:key) : l:key
      if l:key !=# '.'
        call feedkeys(l:key, 'm')
      endif
      return
    endif
    sleep 10m
  endwhile
endfunction

function! s:OutlineOnly() abort
  let b:jot_outline_only = !get(b:, 'jot_outline_only', 0)
  call s:PointKeys()
  call s:Queue()
endfunction

function! s:ClosedFolds() abort
  let l:out = []
  let l:n = 1
  while l:n <= line('$')
    let l:end = foldclosedend(l:n)
    if l:end > 0
      call add(l:out, [l:n, l:end])
      let l:n = l:end
    endif
    let l:n += 1
  endwhile
  return l:out
endfunction

" Vim has no event for za/zM/zR, so compare whenever it goes idle in normal mode.
function! s:CheckFolds() abort
  " all notes are open again, by za or zo: from here za folds whole branches as before
  if mode() ==# 'n' && get(b:, 'jot_own', 0) && empty(s:ClosedFolds())
    call s:FoldShape(0)
  endif
  if mode() ==# 'n' && s:timer == -1 && s:Running() && s:Wanted() && !s:IsStudy() && s:ClosedFolds() != s:folds
    call s:Queue()
  endif
endfunction

" ── starting outline points ──────────────────────────────────────────────
" Enter on a point starts the next one; Enter on an empty point clears it for a note.
" Tab / Shift-Tab on an empty point move it down / up a level. Ctrl-J starts the next
" point from anywhere, including a note line.
let s:marker = '\v\C^\s*\zs%(%([IVXLCDM]+|[A-Z]|\d+|[a-z]+)[.)]|\(%(\d+|[a-z])\))'
let s:child = {10: 11, 11: 12, 12: 13, 13: 15, 14: 15, 15: 16}
let s:first = {11: 'A.', 12: '1.', 13: 'a.', 15: '1)', 16: 'a)'}
let s:pending = ''

function! s:ToRoman(n) abort
  let l:n = a:n
  let l:out = ''
  for [l:v, l:r] in [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
    while l:n >= l:v
      let l:out .= l:r
      let l:n -= l:v
    endwhile
  endfor
  return l:out
endfunction

" The marker after the one on line a:lnum, or '' when there is none (after Z).
function! s:NextMarker(lnum, rank) abort
  let l:m = matchstr(getline(a:lnum), s:marker)
  let l:k = matchstr(l:m, '\w\+')
  if a:rank == 10 || a:rank == 14
    let l:new = s:ToRoman(s:Roman(l:k) + 1)
    let l:new = a:rank == 14 ? tolower(l:new) : l:new
  elseif l:k =~# '^\d\+$'
    let l:new = string(str2nr(l:k) + 1)
  elseif l:k =~? '^z$'
    return ''
  else
    let l:new = nr2char(char2nr(l:k) + 1)
  endif
  return substitute(l:m, '\w\+', l:new, '')
endfunction

function! s:Apply() abort
  call setline('.', s:pending)
  call cursor(line('.'), len(s:pending) + 1)
endfunction

function! s:ApplyKeys(text) abort
  let s:pending = a:text
  return "\<Cmd>call " . expand('<SID>') . "Apply()\<CR>"
endfunction

" True when the cursor sits right after a marker with nothing else on the line.
function! s:OnEmptyPoint() abort
  return getline('.') =~# s:marker . '\s*$' && col('.') > len(matchstr(getline('.'), '^\s*\S\+'))
endfunction

function! s:Next() abort
  if s:IsStudy()
    return "\<C-]>\<Cmd>call " . expand('<SID>') . "NextQuestion()\<CR>"
  endif
  let l:ranks = s:Parse(s:OnEmptyPoint() ? line('.') : 0)[1]
  let l:n = line('.')
  while l:n > 0 && !l:ranks[l:n - 1]
    let l:n -= 1
  endwhile
  let l:new = l:n > 0 && l:ranks[l:n - 1] >= 10 ? s:NextMarker(l:n, l:ranks[l:n - 1]) : ''
  if l:new ==# ''
    return "\<C-]>\<CR>"
  endif
  " the next point goes below this one's "Note 1:" lines, not in front of them
  let l:to = s:Scope()[1]
  let l:down = l:to > line('.') && match(getline(line('.') + 1, l:to), s:note_line) >= 0
        \ ? "\<Cmd>call cursor(" . l:to . ", 1)\<CR>" : ''
  " <C-]> expands a pending abbreviation, as a typed Enter would
  return "\<C-]>" . l:down . "\<End>\<CR>" . s:ApplyKeys(matchstr(getline(l:n), '^\s*') . l:new . ' ')
endfunction

" A leading "< " overrides the preview indent for this paragraph alone.
function! s:OutdentNote() abort
  let l:text = getline('.')
  if pumvisible() || s:IsStudy() || l:text =~? '^\s*\%(>\|[-*+]\s\|note\s*\d\+\s*:\|speakers\?:\|find:\|[~`]\{3}\)' || l:text =~# s:marker . '\s*$'
    return "\<C-D>"
  endif
  let [l:levels, l:ranks, l:fence] = s:Parse(0, getline(1, '.'))
  if l:fence || l:ranks[-1]
    return "\<C-D>"
  endif
  if l:text !~# '^\s*< '
    let l:n = line('.') - 1
    while l:n > 0 && !l:ranks[l:n - 1] && getline(l:n) !~? s:speaker_line
      let l:n -= 1
    endwhile
    if !l:n || l:ranks[l:n - 1] < 10
      return "\<C-D>"
    endif
  endif
  return "\<Cmd>call " . expand('<SID>') . "ToggleMargin()\<CR>"
endfunction

function! s:ToggleMargin() abort
  let l:text = getline('.')
  let l:start = matchend(l:text, '^\s*')
  let l:body = strpart(l:text, l:start)
  let l:remove = l:body =~# '^< '
  let l:col = col('.')
  call setline('.', strpart(l:text, 0, l:start) . (l:remove ? strpart(l:body, 2) : '< ' . l:body))
  call cursor(line('.'), l:remove ? max([l:start + 1, l:col - 2]) : max([l:start + 1, l:col]) + 2)
endfunction

function! s:Enter() abort
  if s:IsStudy() && getline('.') =~# s:question && strpart(getline('.'), col('.') - 1) =~# '^\s*→'
    " the answer goes below the question, and the link stays with the question
    return "\<C-]>\<End>\<CR>"
  endif
  if !pumvisible() && col('.') > len(getline('.'))
    if s:OnEmptyPoint() && s:Parse(line('.'))[1][line('.') - 1] >= 10
      return s:ApplyKeys(matchstr(getline('.'), '^\s*'))
    elseif s:Parse(0)[1][line('.') - 1] >= 10
      return s:Next()
    endif
  endif
  return "\<C-]>\<CR>"
endfunction

function! s:Shift(deeper, key) abort
  if pumvisible() || !s:OnEmptyPoint()
    return "\<C-]>" . a:key
  endif
  let l:ranks = s:Parse(line('.'))[1]
  let l:rank = l:ranks[line('.') - 1]
  let l:indent = matchstr(getline('.'), '^\s*')
  let l:target = a:deeper ? get(s:child, l:rank, 0) : 0
  if l:rank < 10 || (a:deeper && !l:target)
    return ''
  endif
  " continue the numbering of an earlier point at the target level, if there is one
  let l:n = line('.') - 1
  while l:n > 0
    let l:r = l:ranks[l:n - 1]
    if a:deeper ? l:r == l:target : (l:r && l:r < l:rank)
      if l:r < 10
        return ''
      endif
      let l:new = s:NextMarker(l:n, l:r)
      return l:new ==# '' ? '' : s:ApplyKeys(matchstr(getline(l:n), '^\s*') . l:new . ' ')
    elseif a:deeper && l:r && l:r < l:target
      break
    endif
    let l:n -= 1
  endwhile
  return a:deeper ? s:ApplyKeys(l:indent . repeat(' ', shiftwidth()) . s:first[l:target] . ' ') : ''
endfunction

" ── inserting verses and footnotes ───────────────────────────────────────
" K (normal) or Ctrl-L (insert) opens a picker for the reference at the cursor;
" :Verse Eph 1:7 does the same for any reference.
let s:pick = {}
let s:from_line = 0
let s:origin = []

function! s:Look(text, at, ...) abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
    return
  endif
  let s:from_line = a:text ==# getline('.')
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  " the lines above tell which book a short reference such as 1:18 or v. 4 is in
  call s:Send({'look': {'text': a:text, 'at': a:at, 'search': a:0, 'above': s:from_line ? getline(1, line('.') - 1) : []}})
endfunction

" gV: the reference at the cursor in bvim, or what g:jot_bible names, in a tab of its own that closes with it
function! s:Bible() abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
    return
  endif
  call s:Send({'look': {'text': getline('.'), 'at': strchars(strpart(getline('.'), 0, col('.') - 1)), 'open': 1, 'above': getline(1, line('.') - 1)}})
endfunction

function! s:OpenBible(ref) abort
  let l:bvim = executable('bvim') ? 'bvim' : expand('~/repos/bvim/bvim')
  let l:cmd = get(g:, 'jot_bible', [l:bvim])
  let l:cmd = type(l:cmd) == v:t_list ? copy(l:cmd) : split(l:cmd)
  if !has('terminal') || !executable(expand(l:cmd[0]))
    call s:Warn(has('terminal') ? l:cmd[0] . ' not found; set g:jot_bible' : 'this Vim has no terminal')
    return
  endif
  " another key was pressed while waiting for the answer
  if mode() !=# 'n' || getcmdwintype() !=# '' || !s:Wanted()
    return
  endif
  let l:cmd[0] = expand(l:cmd[0])
  tab split
  call term_start(l:cmd + [a:ref], {'curwin': 1, 'term_finish': 'close', 'term_name': 'Bible ' . a:ref, 'norestore': 1})
  setlocal nonumber norelativenumber signcolumn=no statusline=\ q\ back\ to\ the\ note
  call s:Room()
endfunction

function! s:LookHere() abort
  let l:line = getline('.')
  if l:line =~? s:speaker_line
    call s:Speaker('')
    return
  elseif l:line =~? s:hymn_line
    call s:HymnHere()
    return
  elseif l:line =~? s:reading_line . '\s*$'
    call s:Reading('')
    return
  elseif l:line =~? s:find_line
    call s:WebFind()
    return
  endif
  call s:Look(l:line, strchars(strpart(l:line, 0, col('.') - 1)))
endfunction

function! s:Wrap(text, width) abort
  " the words of a hymn are indented, some after a stanza number
  let l:lead = matchstr(a:text, '^\%(\s*\d\+\s\{2}\|\s\+\)')
  let l:out = [l:lead]
  let l:new = 1
  for l:w in split(a:text[len(l:lead):], ' ')
    if !l:new && strdisplaywidth(l:out[-1] . ' ' . l:w) > a:width
      call add(l:out, repeat(' ', len(l:lead)) . l:w)
    else
      let l:out[-1] .= (l:new ? '' : ' ') . l:w
    endif
    let l:new = 0
  endfor
  return l:out
endfunction

function! s:OpenPicker(res) abort
  let l:items = []
  if get(a:res, 'search', 0)
    for l:v in a:res.verses
      call add(l:items, {'on': 0, 'note': 1, 'ref': l:v.ref, 'mark': '', 'text': [l:v.text],
            \ 'label': l:v.ref . ' ', 'out': [l:v.ref . ' ' . l:v.text]})
    endfor
    let l:title = get(a:res, 'more', 0) ? 'First ' . len(l:items) . ' matches' : 'Verses'
    call s:ShowPicker(l:items, 0, l:title . ' · Space picks several · Enter inserts · Esc cancels', '')
    return
  endif
  for l:v in a:res.verses
    call add(l:items, {'on': 1, 'note': 0, 'ref': l:v.ref, 'mark': '', 'text': [l:v.text],
          \ 'label': matchstr(l:v.ref, '\d\+:\d\+$') . ' ', 'out': [l:v.ref . ' ' . l:v.text]})
    for [l:mark, l:word, l:paras] in get(l:v, 'notes', [])
      let l:head = l:v.ref . ', note ' . l:mark . (l:word ==# '' ? '' : ' (' . l:word . ')') . ': '
      call add(l:items, {'on': 0, 'note': 1, 'ref': l:v.ref, 'mark': l:mark, 'text': l:paras,
            \ 'label': '    ' . l:mark . ' ' . l:word . (l:word ==# '' ? '' : ': '),
            \ 'out': [l:head . l:paras[0]] + l:paras[1:]})
    endfor
  endfor
  call s:ShowPicker(l:items, a:res.only && s:from_line, a:res.ref . ' · Space or 1-9 pick · Enter insert · Esc cancel', '')
endfunction

function! s:OpenQuotes(res) abort
  let l:items = []
  for l:q in a:res.quotes
    call add(l:items, {'on': 0, 'note': 1, 'ref': '', 'mark': '', 'text': l:q.paras + ['— ' . l:q.cite],
          \ 'label': substitute(l:q.cite, '^\(Witness Lee\|Watchman Nee\), ', '', '') . ': ', 'out': l:q.paras + ['— ' . l:q.cite]})
  endfor
  let l:n = len(l:items)
  if !l:n
    let l:items = [{'on': 0, 'note': 0, 'ref': '', 'mark': '', 'label': '', 'out': [],
          \ 'text': ['Nothing in your quotes or the footnotes. Press o to search ministrybooks.org, or v to choose volumes there, or l to look later.']}]
  endif
  call s:ShowPicker(l:items, 0, l:n . (l:n == 60 ? '+' : '') . ' found · Space pick · Enter insert · o ministrybooks.org · v by volume · l later · Esc', a:res.query)
endfunction

" 'nee mingled spirit' -> the words, and whose books
let s:web = {}
function! s:WebQuery(query) abort
  let l:who = matchstr(a:query, '\c^\(wn\|nee\|cwwn\|wl\|lee\|cwwl\|ls\|life-\?study\)\ze\s')
  return {'q': trim(a:query[len(l:who):]), 'who': l:who}
endfunction

" v in the quote list: choose where ministrybooks.org should search
function! s:AskVolumes() abort
  let l:q = input('Search which volumes? (cwwl 1958, cwwn 38, romans; Enter lists all): ')
  redraw
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  call s:Send({'volumes': l:q})
endfunction

function! s:OpenVolumes(volumes) abort
  if empty(a:volumes)
    call s:Warn('no volume or book like that')
    call timer_start(0, {-> s:AskVolumes()})
    return
  endif
  let l:items = map(copy(a:volumes), '{"on": 0, "note": 1, "ref": "", "mark": "", "label": "", "volume": v:val.id, "out": [1],
        \ "text": [v:val.name] + map(v:val.inside, "\"  \" . v:val")}')
  call s:ShowPicker(l:items, 0, 'Search "' . strcharpart(s:web.q, 0, 24) . '" in · Space picks several · Enter search · l later · Esc', '')
endfunction

function! s:ShowPicker(items, only, title, query) abort
  " drop the reply if the cursor or the line changed while waiting for it
  if !empty(s:pick) || s:origin != [bufnr('%'), line('.'), getline('.')]
    return
  endif
  let l:items = a:items
  let l:w = min([100, &columns - 6])
  let l:h = min([len(l:items), max([&lines / 3, 3])])
  let s:pick = {'items': l:items, 'width': l:w, 'at': 0, 'top': 1, 'only': a:only, 'query': a:query}
  let l:box = {'minwidth': l:w, 'maxwidth': l:w, 'wrap': 0, 'border': [], 'padding': [0, 1, 0, 1],
        \ 'borderchars': ['─', '│', '─', '│', '┌', '┐', '┘', '└'], 'highlight': 'Normal', 'mapping': 0,
        \ 'scrollbar': 0, 'pos': 'topleft', 'col': max([(&columns - l:w) / 2 - 1, 1])}
  let s:pick.detail = popup_create('', extend({'line': l:h + 4, 'zindex': 201,
        \ 'maxheight': max([&lines - l:h - 7, 2]), 'title': ' Ctrl-D / Ctrl-U scroll '}, l:box))
  let s:pick.list = popup_create('', extend({'line': 1, 'zindex': 202, 'cursorline': 1,
        \ 'minheight': l:h, 'maxheight': l:h, 'title': ' ' . a:title . ' ',
        \ 'filter': function('s:PickKey'), 'callback': function('s:PickDone')}, l:box))
  call s:DrawPicker()
  " it may come from the server's answer, with no key pressed
  call s:Room()
endfunction

" ── the strip at the bottom of the Mac app ───────────────────────────────
" The app shows Vim as a few lines under the preview. It is told how many windows are on top
" of each other and how many rows go to status and command lines, or 'tall' while a list is
" open; it picks the height, and the open list is laid out again when the size changes.
let s:room = ''
let s:tall = 0
function! s:Stacked(layout) abort
  if a:layout[0] ==# 'leaf'
    return 1
  endif
  let l:all = map(copy(a:layout[1]), 's:Stacked(v:val)')
  return a:layout[0] ==# 'row' ? max(l:all) : eval(join(l:all, '+'))
endfunction

let s:told = ''
function! s:Room() abort
  if empty($JOT_WINDOW)
    return
  endif
  let l:n = s:Stacked(winlayout())
  let l:status = l:n - (winnr('$') == 1 && &laststatus < 2 || &laststatus == 0)
  let l:room = !empty(s:pick) || !empty(popup_getpos(s:tall)) || &buftype ==# 'terminal' ? 'tall' : l:n . ';' . (l:status + &cmdheight)
  if l:room !=# s:room
    let s:room = l:room
    call echoraw("\<Esc>]5379;" . l:room . "\x07")
  endif
  " the app opens the same note when it changes to the editor without Vim
  let l:note = &buftype ==# '' && filereadable(expand('%:p')) ? expand('%:p') : ''
  if l:note !=# s:told && l:note !~# '[[:cntrl:]]'
    let s:told = l:note
    call echoraw("\<Esc>]5380;" . l:note . "\x07")
  endif
endfunction

function! s:Resized() abort
  if !empty(s:pick)
    let l:h = min([len(s:pick.items), max([&lines / 3, 3])])
    call popup_move(s:pick.list, {'line': 1, 'minheight': l:h, 'maxheight': l:h})
    call popup_move(s:pick.detail, {'line': l:h + 4, 'maxheight': max([&lines - l:h - 7, 2])})
    call s:DrawPicker()
  elseif !empty(popup_getpos(s:tall))
    call popup_setoptions(s:tall, {'maxheight': max([&lines - 4, 1])})
  endif
endfunction

if !empty($JOT_WINDOW)
  augroup jotwindow
    autocmd!
    autocmd SafeState * call s:Room()
    autocmd VimResized * call s:Resized()
  augroup END
endif

function! s:DrawPicker() abort
  let l:lines = []
  for l:i in s:pick.items
    call add(l:lines, strcharpart((empty(l:i.out) && !get(s:pick, 'ticked', 0) ? '' : l:i.on ? '[x] ' : '[ ] ') . l:i.label . l:i.text[0], 0, s:pick.width))
  endfor
  call popup_settext(s:pick.list, l:lines)
  call win_execute(s:pick.list, 'call cursor(' . (s:pick.at + 1) . ', 1)')
  let l:body = []
  for l:p in s:pick.items[s:pick.at].text
    call extend(l:body, s:Wrap(l:p, s:pick.width))
  endfor
  let s:pick.top = max([1, min([s:pick.top, len(l:body)])])
  call popup_settext(s:pick.detail, l:body)
  call popup_setoptions(s:pick.detail, {'firstline': s:pick.top})
endfunction

function! s:PickKey(id, key) abort
  let l:items = s:pick.items
  if a:key ==# "\<Esc>" || a:key ==# "\<C-C>" || a:key ==# 'q'
    call popup_close(a:id, 0)
    return 1
  elseif a:key ==# "\<CR>"
    call popup_close(a:id, 1)
    return 1
  elseif a:key ==# 'j' || a:key ==# "\<Down>" || a:key ==# "\<C-N>"
    let s:pick.at = min([s:pick.at + 1, len(l:items) - 1])
    let s:pick.top = 1
  elseif a:key ==# 'k' || a:key ==# "\<Up>" || a:key ==# "\<C-P>"
    let s:pick.at = max([s:pick.at - 1, 0])
    let s:pick.top = 1
  elseif a:key ==# ' '
    let l:items[s:pick.at].on = !l:items[s:pick.at].on
  elseif a:key ==# "\<C-D>"
    let s:pick.top += 5
  elseif a:key ==# "\<C-U>"
    let s:pick.top -= 5
  elseif a:key ==# 'p' && has_key(l:items[0], 'lost')
    call popup_close(a:id, 2)
    return 1
  elseif a:key ==# 'o' && s:pick.query !=# ''
    let s:web = s:WebQuery(s:pick.query)
    call s:Send({'web': s:web})
    call popup_close(a:id, 0)
    return 1
  elseif a:key ==# 'l' && (s:pick.query !=# '' || has_key(l:items[0], 'volume'))
    let l:web = s:pick.query !=# '' ? s:WebQuery(s:pick.query) : s:web
    let l:in = has_key(l:items[0], 'volume') ? filter(copy(l:items), 'v:val.on') : []
    if empty(l:in) && has_key(l:items[0], 'volume')
      let l:in = [l:items[s:pick.at]]
    endif
    call popup_close(a:id, 0)
    call s:SaveFind(l:web, map(l:in, 'v:val.text[0]'))
    return 1
  elseif a:key ==# 'v' && s:pick.query !=# ''
    let s:web = s:WebQuery(s:pick.query)
    call popup_close(a:id, 0)
    call timer_start(0, {-> s:AskVolumes()})
    return 1
  elseif a:key =~# '^[1-9]$'
    " that footnote of the verse the cursor is on
    for l:n in range(len(l:items))
      if l:items[l:n].note && l:items[l:n].mark ==# a:key && l:items[l:n].ref ==# l:items[s:pick.at].ref
        let l:items[l:n].on = !l:items[l:n].on
        let s:pick.at = l:n
        let s:pick.top = 1
        break
      endif
    endfor
  endif
  call s:DrawPicker()
  return 1
endfunction

function! s:PickDone(id, result) abort
  let l:pick = s:pick
  let s:pick = {}
  call popup_close(l:pick.detail)
  if a:result != 1 || s:origin != [bufnr('%'), line('.'), getline('.')]
    return
  endif
  " with no footnote ticked, a highlighted one counts as picked
  if empty(filter(copy(l:pick.items), 'v:val.note && v:val.on')) && l:pick.items[l:pick.at].note
    let l:pick.items[l:pick.at].on = 1
  endif
  if has_key(l:pick.items[0], 'file')
    call s:PutFiles(map(filter(l:pick.items, 'v:val.on'), 'v:val.file'), line('.'))
    return
  elseif has_key(l:pick.items[0], 'point')
    call s:Link(map(filter(l:pick.items, 'v:val.on'), 'v:val.point'))
    return
  elseif has_key(l:pick.items[0], 'volume')
    let s:web.picked = map(filter(l:pick.items, 'v:val.on'), 'v:val.volume')
    call s:Send({'web': s:web})
    return
  elseif has_key(l:pick.items[0], 'hymn')
    call s:AddHymns(map(filter(l:pick.items, 'v:val.on'), 'v:val.hymn'))
    return
  endif
  let l:out = []
  for l:i in filter(l:pick.items, 'v:val.on')
    call extend(l:out, l:i.out)
  endfor
  call s:InsertQuote(l:out, l:pick.only || (l:pick.query !=# '' && getline('.') =~? s:find_line))
endfunction

function! s:InsertQuote(lines, only) abort
  let l:indent = matchstr(getline('.'), '^\s*')
  let l:out = map(copy(a:lines), 'l:indent . "> " . v:val')
  if empty(l:out)
    return
  endif
  let l:at = line('.')
  call append(l:at, l:out)
  let l:last = l:at + len(l:out)
  " a line holding just the reference (or nothing) gives way to the quote
  if a:only || getline(l:at) =~# '^\s*$'
    call deletebufline('%', l:at)
    let l:last -= 1
  endif
  call cursor(l:last, len(getline(l:last)) + 1)
  call s:Queue()
  call s:Autosave(0)
  if s:to_find
    call s:CountFinds()
  endif
endfunction

" ── Nee and Lee quotes ───────────────────────────────────────────────────
" Q (normal) or Ctrl-Q (insert) searches your quotes and the footnotes. gQ inserts the
" copied text as a quote and keeps it in the library.
function! s:QuoteDir() abort
  return empty($JOT_QUOTES) ? expand('~/jot-quotes') : $JOT_QUOTES
endfunction

function! s:Quote(query) abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
    return
  endif
  " on a Find: line, that search
  let l:q = a:query ==# '' && getline('.') =~? s:find_line ? s:FindWords(getline('.')) : a:query
  let l:q = trim(l:q ==# '' ? input('Quote (start with nee, lee or ls to narrow): ') : l:q)
  redraw
  if l:q !=# ''
    let s:origin = [bufnr('%'), line('.'), getline('.')]
    call s:Send({'quote': {'q': l:q, 'dir': s:QuoteDir()}})
  endif
endfunction

" ── quotes to find later ─────────────────────────────────────────────────
" l in the quote list writes the search into the note, as "Find: words / lee; volume; volume".
" gf (or `jot find`) lists those lines in all notes. Enter goes to one and runs it on
" ministrybooks.org; gQ there puts the copied quote in its place.
function! s:SaveFind(web, volumes) abort
  if s:origin != [bufnr('%'), line('.'), getline('.')]
    return
  endif
  let l:who = get({'wn': 'nee', 'cwwn': 'nee', 'wl': 'lee', 'cwwl': 'lee', 'lifestudy': 'ls', 'life-study': 'ls'}, tolower(a:web.who), tolower(a:web.who))
  let l:where = (l:who ==# '' ? [] : [l:who]) + a:volumes
  let l:line = matchstr(getline('.'), '^\s*') . 'Find: ' . a:web.q . (empty(l:where) ? '' : ' / ' . join(l:where, '; '))
  if getline('.') =~# '^\s*$' || getline('.') =~? s:find_line
    call setline('.', l:line)
  else
    call append('.', l:line)
    call cursor(line('.') + 1, 1)
  endif
  call cursor(line('.'), len(getline('.')) + 1)
  call s:Queue()
  call s:Autosave(0)
  call s:CountFinds()
  redraw
  echo 'jot: saved to find later; gf lists them'
endfunction

" What Q searches for on a Find: line: 'lee righteous judgment'
function! s:FindWords(line) abort
  let l:m = matchlist(substitute(a:line, '\c' . s:find_line, '', ''), '^\(.\{-}\)\%(\s/\s\(.*\)\)\?$')
  let l:who = matchstr(l:m[2], '\c^\s*\zs\(nee\|lee\|ls\|life-study\)\ze\s*\%([,;]\|$\)')
  return trim(l:who . ' ' . trim(l:m[1]))
endfunction

function! s:WebFind() abort
  if s:Running()
    call s:Send({'web': {'find': trim(substitute(getline('.'), '\c' . s:find_line, '', ''))}})
    echo 'jot: copy the paragraph there, then press gQ here'
  else
    call s:Warn('run :JotPreview first')
  endif
endfunction

" Every Find: line: [{path, line, lines}, ...]
function! s:AllFinds() abort
  let l:out = []
  let l:dir = s:NotesDir()
  let l:found = v:null
  if executable('node')
    silent! let l:found = json_decode(system('node ' . join(map([s:root . '/find-notes.mjs', l:dir, '--finds'], 'shellescape(v:val)')) . ' 2>/dev/null'))
  endif
  for l:path in type(l:found) == v:t_dict ? l:found.notes : globpath(escape(l:dir, ',\ '), '**/*.md', 1, 1)
    let l:lines = readfile(l:path)
    if match(l:lines, s:hidden_line) >= 0
      continue
    endif
    for l:n in range(len(l:lines))
      if l:lines[l:n] =~? s:find_line
        call add(l:out, {'path': l:path, 'line': l:n + 1, 'lines': l:lines})
      endif
    endfor
  endfor
  return l:out
endfunction

let s:to_find = 0
function! s:CountFinds() abort
  let s:to_find = get(g:, 'jot_notes', 0) ? len(s:AllFinds()) : 0
endfunction

function! s:Finds() abort
  if !empty(s:pick)
    return
  endif
  call s:Autosave(0)
  let l:all = s:AllFinds()
  let s:to_find = len(l:all)
  if empty(l:all)
    redraw
    echo 'jot: no quotes left to find'
    return
  endif
  let l:items = []
  for l:f in sort(l:all, {a, b -> a.path ==# b.path ? a.line - b.line : getftime(b.path) - getftime(a.path)})
    let l:from = l:f.line - 1
    while l:from > 0 && l:f.lines[l:from - 1] !~# s:marker . '\s'
      let l:from -= 1
    endwhile
    call add(l:items, {'on': 0, 'note': 0, 'out': [], 'path': l:f.path, 'line': l:f.line, 'label': '',
          \ 'text': [trim(substitute(l:f.lines[l:f.line - 1], '\c' . s:find_line, '', '')), '', s:Title(l:f.path, l:f.lines)]
          \   + map(l:f.lines[max([l:from - 1, 0]) : l:f.line - 2], 'trim(v:val)')})
  endfor
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  call s:ShowPicker(l:items, 0, len(l:items) . ' to find · Enter search ministrybooks.org · g only go to the note · Esc', '')
  if !empty(s:pick)
    let s:pick.do = 'web'
    call popup_setoptions(s:pick.list, {'filter': function('s:FindsKey'), 'callback': function('s:FindsDone')})
  endif
endfunction

function! s:FindsKey(id, key) abort
  if a:key ==# 'g'
    let s:pick.do = 'go'
    call popup_close(a:id, 1)
    return 1
  endif
  return a:key =~# '^[1-9 ]$' ? 1 : s:PickKey(a:id, a:key)
endfunction

function! s:FindsDone(id, result) abort
  let l:pick = s:pick
  let s:pick = {}
  call popup_close(l:pick.detail)
  if a:result == 1
    call timer_start(0, {-> s:FindsDo(l:pick.do, l:pick.items[l:pick.at])})
  elseif get(g:, 'jot_list', 0) && bufname('%') ==# '' && !&modified
    quit
  endif
endfunction

function! s:FindsDo(do, item) abort
  if resolve(expand('%:p')) !=# resolve(a:item.path)
    execute 'hide edit' fnameescape(a:item.path)
  endif
  call cursor(a:item.line, 1)
  silent! normal! zv
  if a:do ==# 'web'
    call s:WebFind()
  endif
endfunction

command! JotFinds call s:Finds()

function! JotSources(lead, line, pos) abort
  let l:file = s:QuoteDir() . '/saved.md'
  let l:used = filereadable(l:file) ? filter(readfile(l:file), 'v:val =~# "^— "') : []
  let l:all = map(reverse(l:used), 'substitute(v:val, "^— ", "", "")')
        \ + ['Watchman Nee, CWWN, vol. ', 'Witness Lee, CWWL, ', 'Witness Lee, Life-study of ']
  return filter(uniq(l:all), 'stridx(tolower(v:val), tolower(a:lead)) >= 0')
endfunction

function! s:QuoteAdd(source) abort
  let l:paras = filter(map(split(getreg('+'), '\n'), 'trim(substitute(v:val, "[[:space:]\u00a0]\\+", " ", "g"))'), 'v:val !=# ""')
  if empty(l:paras)
    call s:Warn('copy the quote first')
    return
  endif
  let l:source = trim(a:source)
  if l:source ==# ''
    let l:source = trim(input('"' . strcharpart(l:paras[0], 0, 40) . '…" Source (Tab completes): ', '', 'customlist,JotSources'))
    redraw
  endif
  if l:source ==# ''
    return
  endif
  let l:block = l:paras + ['— ' . l:source]
  let l:file = s:QuoteDir() . '/saved.md'
  try
    call mkdir(s:QuoteDir(), 'p')
    let l:have = filereadable(l:file) ? readfile(l:file) : []
    if stridx("\n" . join(l:have, "\n") . "\n", "\n" . join(l:block, "\n") . "\n") < 0
      call writefile(l:block + [''], l:file, 'a')
    endif
  catch
    call s:Warn('quote not saved: ' . v:exception)
  endtry
  " the search it was found with is done
  call s:InsertQuote(l:block, getline('.') =~? s:find_line)
endfunction

" ── notes on a word ──────────────────────────────────────────────────────
" gn (normal) or Ctrl-F (insert) marks the word with ¹ and starts "Note 1:" under the
" point. On a note it goes back to the mark, and on a mark to its note. Numbers restart at
" each point and follow the order of the marks. A typed ^1 counts as a mark too, and
" becomes ¹ at the next gn or Ctrl-F in that point.
let s:mark = '\S\zs\%([⁰¹²³⁴⁵⁶⁷⁸⁹]\+\|\^\d\{1,2}\d\@!\)'
function! s:MarkNumber(mark) abort
  return str2nr(tr(a:mark, '⁰¹²³⁴⁵⁶⁷⁸⁹^', '0123456789 '))
endfunction

function! s:MarkText(number) abort
  return tr(string(a:number), '0123456789', '⁰¹²³⁴⁵⁶⁷⁸⁹')
endfunction

let s:note_line = '\c^\s*note\s*\zs\d\+\ze\s*:'

" First and last line of the point the cursor is in, with everything written under it
function! s:Scope() abort
  let l:stop = map(s:Parse(0)[1], 'v:val || getline(v:key + 1) =~? s:speaker_line')
  let l:from = line('.')
  while l:from > 1 && !l:stop[l:from - 1]
    let l:from -= 1
  endwhile
  let l:to = line('.')
  while l:to < line('$') && !l:stop[l:to]
    let l:to += 1
  endwhile
  while l:to > line('.') && getline(l:to) =~# '^\s*$'
    let l:to -= 1
  endwhile
  return [l:from, l:to]
endfunction

" [[line, start, end, number], ...] of the marks, in order; columns are 0-based bytes
function! s:Marks(from, to) abort
  let l:out = []
  for l:n in range(a:from, a:to)
    let [l:text, l:s, l:e] = matchstrpos(getline(l:n), s:mark)
    while l:s >= 0
      call add(l:out, [l:n, l:s, l:e, s:MarkNumber(l:text)])
      let [l:text, l:s, l:e] = matchstrpos(getline(l:n), s:mark, l:e)
    endwhile
  endfor
  return l:out
endfunction

function! s:GoToNote(number, from, to) abort
  for l:n in range(a:from, a:to)
    if str2nr(matchstr(getline(l:n), s:note_line)) == a:number
      call cursor(l:n, len(getline(l:n)) + 1)
      return 1
    endif
  endfor
  return 0
endfunction

function! s:Note() abort
  let l:insert = mode() ==# 'i'
  let l:line = getline('.')
  let [l:from, l:to] = s:Scope()
  let l:marks = s:Marks(l:from, l:to)

  let l:number = matchstr(l:line, s:note_line)
  if l:number !=# ''
    for [l:n, l:s, l:e, l:m] in l:marks
      if l:m == l:number
        " carry on typing at the end if nothing but spaces follows the mark
        let l:end = getline(l:n)[l:e :] =~# '^\s*$' ? len(getline(l:n)) : l:e
        call cursor(l:n, l:insert ? l:end + 1 : l:s)
        return
      endif
    endfor
    call s:Warn('no ' . s:MarkText(l:number) . ' in this point')
    return
  endif

  let l:at = col('.') - 1
  if l:insert
    let l:at = len(substitute(strpart(l:line, 0, l:at), '\s\+$', '', ''))
  else
    for [l:n, l:s, l:e, l:m] in l:marks
      if l:n == line('.') && l:at >= l:s && l:at < l:e && s:GoToNote(l:m, l:from, l:to)
        return
      endif
    endfor
    " the end of the word under the cursor, or of the one before a space
    let l:at = l:line[l:at] =~# '\s' ? len(substitute(strpart(l:line, 0, l:at), '\s\+$', '', ''))
          \ : max([matchend(l:line, '\v^%(\k|[''’])+', l:at), l:at + len(matchstr(l:line, '.', l:at))])
  endif
  " on the outline marker itself: the whole point
  let l:head = max([matchend(l:line, s:marker . '\s+'), matchend(l:line, '^#\+\s\+'), 0])
  if l:at <= l:head
    let l:at = len(substitute(l:line, '\s\+$', '', ''))
  endif
  if l:at <= l:head
    call s:Warn('type the point first')
    return
  endif

  let l:number = 1
  let l:typed = 0
  for [l:n, l:s, l:e, l:m] in l:marks
    if l:n == line('.') && l:at >= l:s && l:at <= l:e
      if s:GoToNote(l:m, l:from, l:to)
        return
      endif
      " a mark typed by hand, still without its note
      let l:typed = 1
      let l:number = l:m
      break
    endif
    if l:n < line('.') || (l:n == line('.') && l:e <= l:at)
      let l:number = max([l:number, l:m + 1])
    endif
  endfor

  " make room: later marks and notes move up one
  let l:taken = !l:typed && !empty(filter(copy(l:marks), 'v:val[3] == l:number'))
  let l:below = 0
  for l:n in range(l:from, l:to)
    if !l:below && str2nr(matchstr(getline(l:n), s:note_line)) >= l:number
      let l:below = l:n
      let l:taken = l:taken || !l:typed && str2nr(matchstr(getline(l:n), s:note_line)) == l:number
    endif
  endfor
  if !l:typed
    call setline('.', strpart(l:line, 0, l:at) . "\1" . strpart(l:line, l:at))
  endif
  for l:n in range(l:from, l:to)
    let l:old = getline(l:n)
    let l:new = substitute(l:old, s:mark, '\=s:MarkText(s:MarkNumber(submatch(0)) + (l:taken && s:MarkNumber(submatch(0)) >= l:number))', 'g')
    if l:taken
      let l:new = substitute(l:new, s:note_line, '\=submatch(0) + (submatch(0) >= l:number)', '')
    endif
    if l:new !=# l:old
      call setline(l:n, l:new)
    endif
  endfor
  call setline('.', substitute(getline('.'), "\1", s:MarkText(l:number), ''))
  let l:after = l:below ? l:below - 1 : l:to
  call append(l:after, matchstr(getline(l:from), '^\s*') . 'Note ' . l:number . ': ')
  call cursor(l:after + 1, len(getline(l:after + 1)) + 1)
  if !l:insert
    startinsert!
  endif
endfunction

" ── the notes folder ─────────────────────────────────────────────────────
" gl (or `jot ls` in the shell) lists every note, newest first.
function! s:NotesDir() abort
  return empty($JOT_NOTES) ? expand('~/jot-notes') : substitute($JOT_NOTES, '/\+$', '', '')
endfunction

" 'Title · Speaker' for a note's lines
function! s:Title(path, lines) abort
  let l:name = fnamemodify(s:MessageOf(a:path), ':t:r')
  let l:study = s:MessageOf(a:path) !=# a:path ? 'Study: ' : ''
  let l:title = l:name =~# '^\d\{4}-\d\d-\d\d-\d\{6}$' ? '' : l:name
  if s:IsLocked(a:lines)
    return l:title ==# '' ? a:lines[0] : '🔒 ' . l:study . l:title
  endif
  let l:speaker = ''
  for l:l in a:lines
    if l:l =~? s:speaker_line
      let l:speaker = l:speaker ==# '' ? trim(substitute(l:l, '\c' . s:speaker_line, '', '')) : l:speaker
    elseif l:title ==# '' && l:l =~# '\a' && l:l !~? s:hymn_line && l:l !~? s:reading_line && l:l !~? s:find_line && l:l !~? s:hidden_line && l:l !~? '^\s*date:\|^\s*\d\+/\d\+'
      let l:title = trim(substitute(l:l, '^\s*#\+\s*\(Study: \)\?', '', ''))
    endif
  endfor
  return l:study . (l:title ==# '' ? '(no title)' : l:title) . (l:speaker ==# '' ? '' : ' · ' . l:speaker)
endfunction

let s:most_notes = 400
let s:only_hidden = '\c\(^\|\s\)\zsis:hidden\ze\(\s\|$\)'
" The order of the list, until Vim is closed: s and S in it, or sort:created in a search (src/sort.js)
let s:sort = {'by': '', 'back': 0}
let s:sorts = ['', 'opened', 'created', 'title']
let s:sort_word = '\c\(^\|\s\)\zs-\?sort:\S*\ze\(\s\|$\)'
function! s:NextSort(back) abort
  if a:back
    let s:sort = {'by': s:sort.by ==# '' ? 'edited' : s:sort.by, 'back': !s:sort.back}
  else
    let s:sort = {'by': s:sorts[(max([0, index(s:sorts, s:sort.by)]) + 1) % len(s:sorts)], 'back': 0}
  endif
endfunction

function! s:SortName() abort
  return get({'edited': s:sort.back ? 'edited longest ago' : 'last edited', 'opened': s:sort.back ? 'opened longest ago' : 'last opened', 'created': s:sort.back ? 'oldest first, by date created' : 'newest first, by date created', 'title': s:sort.back ? 'title, Z to A' : 'title'}, s:sort.by, '')
endfunction

function! s:Notes(asked) abort
  if !empty(s:pick)
    return
  endif
  let l:words = trim(substitute(a:asked, s:sort_word, '', 'g'))
  let l:search = a:asked =~? s:sort_word || s:sort.by ==# '' ? a:asked : trim(a:asked . (s:sort.back ? ' -sort:' : ' sort:') . s:sort.by)
  call s:Autosave(0)
  let l:dir = s:NotesDir()
  let l:want = split(tolower(substitute(l:words, s:only_hidden, '', '')))
  " a verse or a chapter ("eph 4:4", "eph 4") finds the notes that mention it in any form;
  " words find the best notes first (src/rank.js). Without node: the notes with the words, newest first
  let l:found = v:null
  if executable('node')
    silent! let l:found = json_decode(system('node ' . join(map([s:root . '/find-notes.mjs', l:dir, l:search], 'shellescape(v:val)')) . ' 2>/dev/null'))
  endif
  let l:ranked = type(l:found) == v:t_dict
  " with thousands of notes only the first are listed; a search goes through all
  let l:count = l:ranked ? len(l:found.notes) : 0
  if l:count > s:most_notes
    call remove(l:found.notes, s:most_notes, -1)
  endif
  let l:verse = l:ranked && l:found.verse
  if l:ranked && type(l:found.sort.by) == v:t_string
    let s:sort = {'by': l:found.sort.by ==# 'best' ? '' : l:found.sort.by, 'back': l:found.sort.back ? 1 : 0}
  endif
  let s:sorts = empty(l:want) || l:verse ? ['', 'opened', 'created', 'title'] : ['', 'edited', 'opened', 'created', 'title']
  let l:hits = {}
  let l:place = {}
  let l:titles = {}
  let l:made = {}
  for [l:path, l:at, l:titles[l:path]; l:rest] in l:ranked ? l:found.notes : []
    let l:place[l:path] = len(l:place)
    let l:hits[l:path] = l:at
    let l:made[l:path] = get(l:rest, 0, 0)
  endfor
  let l:items = []
  for l:path in l:ranked ? map(copy(l:found.notes), 'v:val[0]') : globpath(escape(l:dir, ',\ '), '**/*.md', 1, 1)
    " a long note: only what the list shows of it
    let l:lines = l:ranked ? readfile(l:path, '', max([201] + l:hits[l:path])) : readfile(l:path)
    if !l:ranked && (match(l:lines, s:hidden_line) >= 0) != (l:words =~? s:only_hidden)
      continue
    endif
    let l:lines = s:Peek(l:lines)
    if !l:ranked && !empty(l:want)
      let l:text = tolower(join([l:path[len(l:dir):]] + l:lines, "\n"))
      if !empty(filter(copy(l:want), 'stridx(l:text, v:val) < 0'))
        continue
      endif
    endif
    let l:folder = fnamemodify(l:path[len(l:dir) + 1:], ':h')
    let l:when = get(l:made, l:path, 0) ? l:made[l:path] : getftime(l:path)
    call add(l:items, {'on': 0, 'note': 0, 'path': l:path, 'time': getftime(l:path), 'out': [],
          \ 'label': (has_key(l:made, l:path) && s:sort.by ==# 'opened' && !l:made[l:path] ? 'not opened yet   ' : strftime(get(l:made, l:path, 0) && s:sort.by ==# 'created' ? '%b %e, %Y  ' : '%b %e %l:%M %p  ', l:when)) . (l:folder ==# '.' ? '' : l:folder . '/ '),
          \ 'line': get(get(l:hits, l:path, []), 0, 0),
          \ 'text': [l:ranked ? l:titles[l:path] : s:Title(l:path, l:lines)] + (l:ranked ? map(copy(l:hits[l:path]), '"> " . trim(l:lines[v:val - 1])') : []) + [''] + l:lines[:200]})
  endfor
  if empty(l:items)
    call s:Warn(l:words ==# '' ? 'no notes in ' . l:dir : l:words ==? 'is:hidden' ? 'no hidden notes' : 'no note has "' . l:words . '"')
    if l:words !=# ''
      call timer_start(0, {-> s:Notes('')})
    endif
    return
  endif
  call sort(l:items, l:ranked ? {a, b -> l:place[a.path] - l:place[b.path]} : {a, b -> b.time - a.time})
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  let l:title = (l:words ==# '' ? '' : l:words ==? 'is:hidden' ? 'Hidden · ' : '"' . l:words . '" · ') . (l:count > s:most_notes ? s:most_notes . ' of ' . l:count . ' · ' : '')
        \ . (l:ranked && s:sort.by !=# '' ? s:SortName() . ' · ' : '') . '/ find · s sort · n new · r rename · m move · h history · d delete · l lock · x hide · H hidden · t trash'
  call s:ShowPicker(l:items, 0, l:title, '')
  if !empty(s:pick)
    let s:pick.title = l:title
    let s:pick.words = l:words
    let s:pick.do = 'open'
    call popup_setoptions(s:pick.list, {'filter': function('s:NotesKey'), 'callback': function('s:NotesDone')})
  endif
endfunction

" gb: the verses of the point at the cursor, written out in the preview, or away again; gB: of all
function! s:Verses(all) abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
  elseif s:IsStudy()
    call s:Warn('gb works in the message note (go)')
  else
    if s:timer != -1
      call timer_stop(s:timer)
      call s:Flush(0)
    endif
    call s:Send({'bible': a:all ? 'all' : line('.')})
  endif
endfunction

" gr: the notes that mention the verse at the cursor
function! s:NotesHere() abort
  let l:ref = matchstr(getline('.')[:col('.') + 30], '\c\v.*\zs<%([1-3] ?)?\a+\.? ?\d+:\d+%([-–]\d+)?')
  if l:ref ==# ''
    let l:ref = matchstr(getline('.'), '\c\v<%([1-3] ?)?\a+\.? ?\d+:\d+%([-–]\d+)?')
  endif
  if l:ref ==# ''
    call s:Warn('no verse reference here (try Eph 1:7)')
  else
    call s:Notes(l:ref)
  endif
endfunction

" ── locked and hidden notes ──────────────────────────────────────────────
" A locked note is encrypted in its file (src/lock.js). lock.mjs, which runs beside Vim from the first one that is
" opened, has the key until :Lock closes them again; here is only the text in the buffer. That text must not get
" to the disk another way: no swap or undo file, and no registers in viminfo.
let s:locks = 0
let s:sid = expand('<SID>')
function! s:LockDo(msg) abort
  if type(s:locks) != v:t_job || job_status(s:locks) !=# 'run'
    if !executable('node')
      return {'error': 'locked notes need Node.js'}
    endif
    let s:locks = job_start(['node', s:root . '/lock.mjs', 'serve'], {'mode': 'json', 'err_io': 'null', 'env': {'JOT_NOTES': s:NotesDir()}})
  endif
  let l:got = ch_evalexpr(s:locks, a:msg, {'timeout': 600000})
  return type(l:got) == v:t_dict ? l:got : {'error': 'the program that opens locked notes stopped'}
endfunction

function! s:IsLocked(lines) abort
  return match(a:lines[:9], '^jot-lock:1:') >= 0
endfunction

function! s:LockedFile(path) abort
  return filereadable(a:path) && s:IsLocked(readfile(a:path, '', 10))
endfunction

" The lines of a locked note, or [] while it is not unlocked; other lines as they are
function! s:Plain(lines) abort
  if !s:IsLocked(a:lines)
    return a:lines
  endif
  let l:got = s:LockDo({'op': 'open', 'text': join(a:lines + [''], "\n")})
  return has_key(l:got, 'error') || type(l:got.value.text) != v:t_string ? [] : s:Split(l:got.value.text)
endfunction

function! s:Split(text) abort
  let l:lines = split(a:text, "\n", 1)
  return len(l:lines) > 1 && l:lines[-1] ==# '' ? l:lines[:-2] : l:lines
endfunction

" What a list shows of a note
function! s:Peek(lines) abort
  return s:IsLocked(a:lines) ? [a:lines[0], '', 'This note is locked.'] : a:lines
endfunction

function! s:Guard() abort
  setlocal noswapfile noundofile noautoread
  let b:jot_lock = 1
  if filereadable(undofile(expand('%:p')))
    " from before it was locked, perhaps on another device
    call delete(undofile(expand('%:p')))
  endif
  if &viminfo !=# ''
    let &viminfo = '<0,/0' . substitute(',' . &viminfo, '\v,[<"/]\d+', '', 'g')
  endif
  augroup jot_lock
    autocmd! * <buffer>
    autocmd BufWriteCmd <buffer> call s:WriteLocked(expand('<afile>:p'))
  augroup END
endfunction

function! s:Unguard() abort
  unlet! b:jot_lock b:jot_shut b:jot_raw
  autocmd! jot_lock * <buffer>
  setlocal swapfile< undofile< autoread< modifiable noreadonly
endfunction

" All of the buffer, with nothing left to undo to
function! s:SetAll(lines) abort
  setlocal modifiable noreadonly
  let l:levels = &l:undolevels
  setlocal undolevels=-1
  silent keepjumps %delete _
  call setline(1, a:lines)
  let &l:undolevels = l:levels
  setlocal nomodified
endfunction

" After a note was read from its file
function! s:Opened() abort
  if !s:IsLocked(getline(1, 10))
    if get(b:, 'jot_lock', 0)
      call s:Unguard()
    endif
    return
  endif
  call s:Guard()
  let b:jot_raw = join(getline(1, '$') + [''], "\n")
  if !s:Fill()
    call s:Shut()
    let l:nr = bufnr('%')
    call timer_start(0, {-> bufnr('%') == l:nr && s:Unlock()})
  endif
endfunction

" Puts the text of a locked note in its buffer; 0 while the password is not known
function! s:Fill() abort
  let l:got = s:LockDo({'op': 'open', 'text': b:jot_raw})
  if has_key(l:got, 'error')
    call s:Warn(l:got.error)
    return 0
  elseif type(l:got.value.text) != v:t_string
    return 0
  endif
  call s:SetAll(s:Split(l:got.value.text))
  let b:jot_shut = 0
  silent! nunmap <buffer> <CR>
  return 1
endfunction

function! s:Shut() abort
  call s:SetAll([split(b:jot_raw, "\n")[0], '', 'This note is locked. Press Enter to unlock it.'])
  setlocal nomodifiable readonly
  let b:jot_shut = 1
  nnoremap <buffer> <silent> <CR> <Cmd>call <SID>Unlock()<CR>
endfunction

function! s:Unlock() abort
  if get(b:, 'jot_shut', 0) && s:Ready(b:jot_raw) && s:Fill()
    call s:OnDisk()
    call s:Queue()
    redraw
  endif
endfunction

" Asks for the password when it is needed: for this locked note, or, with '', to lock one. 1 when it is known
function! s:Ready(text) abort
  let l:is = s:LockDo({'op': 'state', 'text': a:text})
  if has_key(l:is, 'error')
    call s:Warn(l:is.error)
    return 0
  elseif l:is.value.ready
    return 1
  endif
  let l:what = l:is.value.first ? 'password or PIN' : get(l:is.value, 'pin', 0) ? 'PIN' : 'password'
  let l:ask = l:is.value.first ? 'New password or PIN for all locked notes (no recovery): ' : toupper(l:what[0]) . l:what[1:] . ' for locked notes: '
  for l:try in range(3)
    let l:word = inputsecret(l:ask)
    redraw
    if l:word ==# ''
      return 0
    endif
    if l:is.value.first
      let l:again = inputsecret('The same again: ')
      redraw
      if l:again !=# l:word
        let l:ask = 'They were not the same. Choose a password or PIN: '
        continue
      endif
    endif
    let l:got = s:LockDo({'op': 'unlock', 'text': a:text, 'password': l:word})
    if has_key(l:got, 'error')
      let l:ask = toupper(l:got.error[0]) . l:got.error[1:] . '. Try again: '
    elseif l:got.value
      return 1
    else
      let l:ask = 'That is not the ' . l:what . '. Try again: '
    endif
  endfor
  return 0
endfunction

" Instead of Vim's own writing, for a locked note
function! s:WriteLocked(file) abort
  if get(b:, 'jot_shut', 0)
    if !filereadable(a:file)
      throw 'jot: the note is locked; unlock it first'
    endif
    setlocal nomodified
    return
  endif
  let l:here = a:file ==# expand('%:p')
  if l:here
    call s:KeepOther()
  endif
  let l:got = s:LockDo({'op': 'seal', 'path': s:InNotes(a:file), 'text': join(getline(1, '$') + [''], "\n"), 'was': get(b:, 'jot_raw', '')})
  if has_key(l:got, 'error')
    throw 'jot: ' . l:got.error
  endif
  let l:part = fnamemodify(a:file, ':h') . '/.lock-' . getpid() . '.swx'
  if writefile(split(l:got.value.text, "\n", 1), l:part, 'b') != 0 || rename(l:part, a:file) != 0
    throw 'jot: could not write ' . a:file
  endif
  if l:here
    let b:jot_raw = l:got.value.text
    setlocal nomodified
    call s:OnDisk()
    let s:unsaved = 1
  endif
endfunction

function! s:Again() abort
  let l:view = winsaveview()
  silent edit!
  call winrestview(l:view)
endfunction

" The note's file was changed by lock.mjs: load it again wherever it is open
function! s:Reread(path) abort
  for l:file in [s:MessageOf(a:path), s:StudyOf(a:path)]
    let l:nr = s:Buf(l:file)
    if !l:nr
      continue
    endif
    let l:wins = win_findbuf(l:nr)
    if empty(l:wins)
      execute 'bwipeout!' l:nr
    else
      call win_execute(l:wins[0], 'call ' . s:sid . 'Again()')
    endif
  endfor
  let s:unsaved = 1
  call s:Queue()
endfunction

" Why this note cannot be locked or hidden now, or ''
function! s:NotNow(path) abort
  if s:InNotes(a:path)[0] ==# '/'
    return 'only notes in the jot folder can be locked or hidden'
  endif
  for l:file in [s:MessageOf(a:path), s:StudyOf(a:path)]
    let l:nr = s:Buf(l:file)
    if l:nr && getbufvar(l:nr, '&modified')
      if l:nr == bufnr('%')
        call s:Save()
      elseif !empty(win_findbuf(l:nr))
        call win_execute(win_findbuf(l:nr)[0], 'call ' . s:sid . 'Save()')
      endif
    endif
    let l:busy = s:Busy(l:file)
    if l:busy !=# ''
      return 'that note ' . l:busy
    endif
  endfor
  return s:LockedOrThere(a:path) ? '' : 'save this note first'
endfunction

function! s:LockedOrThere(path) abort
  return filereadable(s:MessageOf(a:path)) || filereadable(a:path)
endfunction

function! s:LockNote(path) abort
  let l:why = s:NotNow(a:path)
  if l:why !=# ''
    call s:Warn(l:why)
    return
  elseif !s:Ready('')
    return
  endif
  for l:file in filter([undofile(s:MessageOf(a:path)), undofile(s:StudyOf(a:path))], 'filereadable(v:val)')
    call delete(l:file)
  endfor
  let l:got = s:LockDo({'op': 'lock', 'path': s:InNotes(a:path)})
  if has_key(l:got, 'error')
    call s:Warn(l:got.error)
    return
  endif
  call s:Reread(a:path)
  redraw
  let l:n = l:got.value.old
  if l:n
    let l:yes = input('Locked. Erase ' . (l:n == 1 ? 'the older readable version' : l:n . ' older readable versions') . ' for good too? (y/n) ')
    redraw
    if l:yes =~? '^y'
      echo 'jot: erasing…'
      redraw
      let l:got = s:LockDo({'op': 'erase', 'path': s:InNotes(a:path)})
      redraw
      if has_key(l:got, 'error')
        call s:Warn(l:got.error)
      else
        echo 'jot: locked; ' . l:got.value.said
      endif
      return
    endif
  endif
  call s:Backup()
  echo 'jot: locked' . (l:n ? '; older versions stay readable until jot erase NAME' : '')
endfunction

function! s:FreeNote(path) abort
  let l:file = s:LockedFile(s:MessageOf(a:path)) ? s:MessageOf(a:path) : a:path
  if !s:LockedFile(l:file)
    call s:Warn('this note is not locked')
    return
  endif
  let l:why = s:NotNow(a:path)
  if l:why !=# ''
    call s:Warn(l:why)
    return
  elseif !s:Ready(join(readfile(l:file) + [''], "\n"))
    return
  endif
  let l:yes = input('Take the lock off this note for good? (y/n) ')
  redraw
  if l:yes !~? '^y'
    return
  endif
  let l:got = s:LockDo({'op': 'free', 'path': s:InNotes(a:path)})
  if has_key(l:got, 'error')
    call s:Warn(l:got.error)
    return
  endif
  call s:Reread(a:path)
  redraw
  echo 'jot: this note is not locked any more'
endfunction

" All unlocked notes are closed again, and the key is forgotten
function! s:CloseAll() abort
  let l:bufs = map(filter(getbufinfo({'bufloaded': 1}), 'get(v:val.variables, "jot_lock", 0) && !get(v:val.variables, "jot_shut", 0)'), 'v:val.bufnr')
  for l:nr in l:bufs
    if getbufvar(l:nr, '&modified') && !empty(win_findbuf(l:nr))
      call win_execute(win_findbuf(l:nr)[0], 'call ' . s:sid . 'Save()')
    endif
    if getbufvar(l:nr, '&modified')
      call s:Warn('not locked: ' . fnamemodify(bufname(l:nr), ':t:r') . ' has unsaved changes')
      return
    endif
  endfor
  call s:LockDo({'op': 'close'})
  for l:nr in l:bufs
    if empty(win_findbuf(l:nr))
      execute 'bwipeout!' l:nr
    else
      call win_execute(win_findbuf(l:nr)[0], 'call ' . s:sid . 'Shut()')
    endif
  endfor
  call s:Queue()
  redraw
  echo 'jot: locked notes are closed'
endfunction

" :Lock locks this note; in one that is locked and open, it closes them all again
function! s:Lock() abort
  if get(b:, 'jot_shut', 0)
    call s:Unlock()
  elseif get(b:, 'jot_lock', 0)
    call s:CloseAll()
  elseif s:LockedFile(expand('%:p'))
    " locked on another device while it was being changed here
    if s:Ready(join(readfile(expand('%:p')) + [''], "\n"))
      call s:Save()
    endif
  else
    call s:LockNote(expand('%:p'))
  endif
endfunction

function! s:HideNote(path) abort
  let l:why = s:NotNow(a:path)
  let l:file = filereadable(s:MessageOf(a:path)) ? s:MessageOf(a:path) : a:path
  if l:why !=# ''
    call s:Warn(l:why)
    return
  endif
  let l:lines = readfile(l:file)
  if s:IsLocked(l:lines) && !s:Ready(join(l:lines + [''], "\n"))
    return
  endif
  let l:on = match(l:lines, s:hidden_line) < 0
  let l:got = s:LockDo({'op': 'hide', 'path': s:InNotes(l:file), 'on': l:on ? v:true : v:false})
  if has_key(l:got, 'error')
    call s:Warn(l:got.error)
    return
  endif
  call s:Reread(l:file)
  redraw
  echo l:on ? 'jot: hidden; gl then H lists the hidden notes' : 'jot: this note is in the lists again'
endfunction
let s:hidden_line = '\c^\s*hidden:\s*yes\s*$'

command! Lock call s:Lock()
command! Unlock call s:FreeNote(expand('%:p'))
command! Hide call s:HideNote(expand('%:p'))

" ── earlier versions ─────────────────────────────────────────────────────
function! s:Git(args) abort
  return system('git -C ' . shellescape(s:NotesDir()) . ' -c core.quotePath=false ' . join(map(a:args, 'shellescape(v:val)')))
endfunction

function! s:History(path) abort
  call s:Autosave(0)
  let l:items = []
  let l:rel = a:path[len(s:NotesDir()) + 1:]
  let l:at = []
  " --follow keeps the versions from before a rename; each commit is followed by its file name
  for l:line in split(s:Git(['log', '--follow', '-n', '200', '--format=%x01%H %ct', '--name-only', '--', l:rel]), "\n")
    if l:line[0] ==# "\x01"
      let l:at = split(l:line[1:])
    elseif l:line !=# '' && !empty(l:at) && len(l:items) < 60
      let l:lines = split(s:Git(['show', l:at[0] . ':' . l:line]), "\n", 1)
      if !v:shell_error && s:IsLocked(l:lines)
        " the older versions of a locked note, once it is open
        let l:lines = s:Plain(l:lines[:-2]) + ['']
      endif
      if !v:shell_error && len(l:lines) > 1
        call add(l:items, {'on': 0, 'note': 0, 'out': [], 'path': a:path, 'lines': l:lines[-1] ==# '' ? l:lines[:-2] : l:lines,
              \ 'label': strftime('%a %b %e %l:%M %p  ', str2nr(l:at[1])),
              \ 'text': [(len(l:lines) - 1) . ' lines', ''] + l:lines})
      endif
    endif
  endfor
  if empty(l:items)
    call s:Warn('no earlier versions of this note yet')
    return
  endif
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  call s:ShowPicker(l:items, 0, 'Earlier versions · Enter brings one back (u undoes) · Esc', '')
  if !empty(s:pick)
    call popup_setoptions(s:pick.list, {'callback': function('s:HistoryDone')})
  endif
endfunction

function! s:HistoryDone(id, result) abort
  let l:pick = s:pick
  let s:pick = {}
  call popup_close(l:pick.detail)
  if a:result == 1
    call timer_start(0, {-> s:Restore(l:pick.items[l:pick.at])})
  endif
endfunction

function! s:Restore(item) abort
  if expand('%:p') !=# a:item.path
    execute 'hide edit' fnameescape(a:item.path)
  endif
  call setline(1, a:item.lines)
  if line('$') > len(a:item.lines)
    call deletebufline('%', max([1, len(a:item.lines)]) + 1, '$')
  endif
  call s:HeaderDone()
  redraw
  echo 'jot: brought back; u undoes it'
endfunction

" ── typed over after an undo ─────────────────────────────────────────────
" Vim keeps those versions too (g- goes through them all). :undos lists each that has a line the note
" now lacks. They are looked at in a copy, so that u and Ctrl-R here stay as they are.
function! s:Overwritten(entries, other, out) abort
  for l:e in a:entries
    if a:other
      call add(a:out, [l:e.seq, l:e.time])
    endif
    call s:Overwritten(get(l:e, 'alt', []), 1, a:out)
  endfor
  return a:out
endfunction

function! s:Undos() abort
  if get(b:, 'jot_lock', 0)
    call s:Warn('not in a locked note: its versions would be written to the disk')
    return
  endif
  let l:all = reverse(sort(s:Overwritten(undotree().entries, 0, []), {a, b -> a[0] - b[0]}))[:399]
  let l:now = getline(1, '$')
  let l:seen = filter(map(copy(l:now), 'trim(v:val)'), 'v:val !=# ""')
  let l:items = []
  if !empty(l:all)
    let l:file = tempname()
    let l:buf = bufadd('')
    noautocmd call bufload(l:buf)
    call setbufline(l:buf, 1, l:now)
    let l:win = popup_create(l:buf, {'hidden': 1})
    try
      execute 'silent wundo!' fnameescape(l:file)
      call win_execute(l:win, 'noautocmd silent rundo ' . fnameescape(l:file))
      for [l:seq, l:time] in l:all
        call win_execute(l:win, 'noautocmd silent undo ' . l:seq)
        let l:lines = getbufline(l:buf, 1, '$')
        " a line of which a later version has more was not lost
        let l:lost = filter(copy(l:lines), {_, l -> l =~# '\S' && match(l:seen, '\C^\V' . escape(trim(l), '\')) < 0})
        if !empty(l:lost)
          let l:seen += map(copy(l:lost), 'trim(v:val)')
          call add(l:items, {'on': 0, 'note': 0, 'out': [], 'path': expand('%:p'), 'lines': l:lines, 'lost': l:lost,
                \ 'label': strftime('%a %b %e %l:%M %p  ', l:time),
                \ 'text': [trim(l:lost[0]) . (len(l:lost) > 1 ? '  (+' . (len(l:lost) - 1) . ')' : ''), '', 'NOT IN THE NOTE NOW'] + l:lost + ['', 'ALL OF THAT VERSION'] + l:lines})
        endif
      endfor
    finally
      call popup_close(l:win)
      execute 'silent! noautocmd bwipeout!' l:buf
      call delete(l:file)
    endtry
  endif
  if empty(l:items)
    call s:Warn('nothing that was undone is missing from this note')
    return
  endif
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  call s:ShowPicker(l:items[:59], 0, 'Undone and typed over · p puts the lines below the cursor · Enter brings back that version · Esc', '')
  if !empty(s:pick)
    call popup_setoptions(s:pick.list, {'callback': function('s:UndosDone')})
  endif
endfunction

function! s:UndosDone(id, result) abort
  if a:result != 2
    call s:HistoryDone(a:id, a:result)
    return
  endif
  let l:pick = s:pick
  let s:pick = {}
  call popup_close(l:pick.detail)
  call timer_start(0, {-> s:PutLost(l:pick.items[l:pick.at].lost)})
endfunction

function! s:PutLost(lines) abort
  call append(line('.'), a:lines)
  redraw
  echo 'jot: put below; u undoes it'
endfunction

command! JotUndos call s:Undos()
cnoreabbrev <expr> undos getcmdtype() ==# ':' && getcmdline() ==# 'undos' ? 'JotUndos' : 'undos'

" ── study sessions ───────────────────────────────────────────────────────
" romans.study.md goes with romans.md. In it:
"   ## 12/28/2026 7:00 PM                    a session
"   Q1: Why ...? → I.A The Body is · II.A …  a question and where it is answered
"   @ II.A The oneness of the Body           study notes on a point
"   @ Intro   or   @ End                     before the first point, after the last
" with the answer or the note on the lines below. The words after I.A find the point again
" when the numbering of the outline changes.
let s:question = '\C^\s*Q\d\+[:.]'
let s:block_start = '\C^\s*\(Q\d\+[:.]\|@\s\|#\)'

function! s:StudyOf(path) abort
  return substitute(s:MessageOf(a:path), '\(\.md\)\?$', '.study.md', '')
endfunction

function! s:MessageOf(path) abort
  return substitute(a:path, '\.study\.md$', '.md', '')
endfunction

function! s:IsStudy() abort
  return bufname('%') =~# '\.study\.md$'
endfunction

function! s:Buf(path) abort
  let l:nr = bufnr('^' . fnameescape(a:path) . '$')
  return l:nr > 0 && bufloaded(l:nr) ? l:nr : 0
endfunction

function! s:Exists(path) abort
  return s:Buf(a:path) || filereadable(a:path)
endfunction

function! s:Lines(path) abort
  let l:nr = a:path ==# '' ? bufnr('%') : s:Buf(a:path)
  return l:nr ? getbufline(l:nr, 1, '$') : filereadable(a:path) ? s:Plain(readfile(a:path)) : []
endfunction

" Changes whenever the text does
function! s:Version(path) abort
  let l:nr = a:path ==# '' ? bufnr('%') : s:Buf(a:path)
  return l:nr ? [l:nr, getbufvar(l:nr, 'changedtick')] : [a:path, getftime(a:path)]
endfunction

function! s:Bare(text) abort
  return trim(substitute(tolower(a:text), '[[:punct:][:space:]“”‘’—–…]\+', ' ', 'g'))
endfunction

" The points of an outline: [{line, path, text, last}]; last is the last line written under it
function! s:Points(lines) abort
  let l:out = []
  let l:stack = []
  let l:n = 0
  let l:ranks = s:Parse(0, a:lines)[1]
  for l:rank in l:ranks
    let l:text = a:lines[l:n]
    let l:n += 1
    if l:rank >= 10
      while !empty(l:stack) && l:stack[-1][0] >= l:rank
        call remove(l:stack, -1)
      endwhile
      let l:mark = matchstr(l:text, s:marker)
      call add(l:stack, [l:rank, matchstr(l:mark, '\w\+')])
      let l:text = trim(substitute(l:text[matchend(l:text, s:marker):], s:mark, '', 'g'))
      call add(l:out, {'line': l:n, 'last': l:n, 'path': join(map(copy(l:stack), 'v:val[1]'), '.'), 'text': l:text, 'depth': len(l:stack)})
    elseif l:rank || l:text =~? s:speaker_line
      if l:rank
        let l:stack = []
      endif
      let l:open = 0
      continue
    elseif l:text =~# '\S' && !empty(l:out) && get(l:, 'open', 0)
      let l:out[-1].last = l:n
    endif
    let l:open = l:rank ? 1 : get(l:, 'open', 0)
  endfor
  return l:out
endfunction

" The points, with a place before the first (link: Intro) and one after the last (End).
" last 0 is above the whole note, and -1 below it
function! s:Places(lines) abort
  let l:points = s:Points(a:lines)
  let l:intro = s:Filled(a:lines, empty(l:points) ? len(a:lines) : l:points[0].line - 1)
  return [{'path': 'Intro', 'place': 'before the first point', 'line': max([1, l:intro]), 'last': l:intro, 'text': '', 'depth': 1}]
        \ + l:points
        \ + [{'path': 'End', 'place': 'after the last point', 'line': max([1, s:Filled(a:lines, len(a:lines))]), 'last': -1, 'text': '', 'depth': 1}]
endfunction

" The last line up to a:n that is not empty, or 0
function! s:Filled(lines, n) abort
  let l:n = a:n
  while l:n > 0 && a:lines[l:n - 1] !~# '\S'
    let l:n -= 1
  endwhile
  return l:n
endfunction

function! s:LinkText(point) abort
  let l:words = split(substitute(a:point.text, '[·→]', ' ', 'g'))
  return trim(a:point.path . ' ' . join(l:words[:5]))
endfunction

" The point a link means now, or {}
function! s:Resolve(link, points) abort
  let l:path = matchstr(a:link, '^\S\+')
  let l:words = s:Bare(a:link[len(l:path):])
  let l:there = filter(copy(a:points), 'v:val.path ==# l:path || (has_key(v:val, "place") && v:val.path ==? l:path)')
  if l:words ==# ''
    return get(l:there, 0, {})
  endif
  for l:p in l:there + a:points
    if stridx(s:Bare(l:p.text) . ' ', l:words . ' ') == 0
      return l:p
    endif
  endfor
  " the point was reworded a little
  for l:p in l:there
    let l:have = split(s:Bare(l:p.text))
    let l:want = split(l:words)
    if len(filter(copy(l:want), 'index(l:have, v:val) >= 0')) * 2 >= len(l:want)
      return l:p
    endif
  endfor
  return {}
endfunction

" [{line, kind: q or s, label, text, links, body}]
function! s:Blocks(lines) abort
  let l:out = []
  let l:in = 0
  let l:n = 0
  for l:l in a:lines
    let l:n += 1
    if l:l =~# s:block_start
      let l:q = matchlist(l:l, '\C^\s*\(Q\d\+\)[:.]\s*\(.*\)$')
      let l:in = !empty(l:q) || l:l =~# '^\s*@'
      if !l:in
        continue
      endif
      let l:text = empty(l:q) ? '' : l:q[2]
      let l:links = empty(l:q) ? substitute(l:l, '^\s*@\s*', '', '') : ''
      let l:cut = empty(l:q) ? -1 : match(l:text, '\s*→[^→]*$')
      if l:cut >= 0
        let l:links = matchstr(l:text, '→\zs[^→]*$')
        let l:text = strpart(l:text, 0, l:cut)
      endif
      call add(l:out, {'line': l:n, 'kind': empty(l:q) ? 's' : 'q', 'label': empty(l:q) ? 'Study' : l:q[1], 'text': l:text,
            \ 'links': filter(map(split(l:links, '·'), 'trim(v:val)'), 'v:val !=# "" && v:val !=# "?"'), 'body': []})
    elseif l:in
      call add(l:out[-1].body, l:l)
    endif
  endfor
  for l:b in l:out
    while !empty(l:b.body) && l:b.body[-1] !~# '\S'
      call remove(l:b.body, -1)
    endwhile
  endfor
  return l:out
endfunction

" What the browser shows on top of the message note
function! s:Overlay(note) abort
  let l:out = {'items': [], 'open': [], 'lost': []}
  if a:note ==# '' || !s:Exists(s:StudyOf(a:note))
    return l:out
  endif
  let l:points = s:Places(s:Lines(a:note))
  for l:b in s:Blocks(s:Lines(s:StudyOf(a:note)))
    let l:found = []
    for l:link in l:b.links
      let l:p = s:Resolve(l:link, l:points)
      if empty(l:p)
        call add(l:out.lost, {'label': l:b.label, 'text': l:b.kind ==# 'q' ? l:b.text : get(l:b.body, 0, ''), 'link': l:link})
      elseif index(l:found, l:p) < 0
        call add(l:found, l:p)
      endif
    endfor
    " the answer is shown at the first place only
    for l:p in l:found
      call add(l:out.items, {'at': l:p.last, 'point': has_key(l:p, 'place') ? 0 : l:p.line, 'kind': l:b.kind, 'label': l:b.label, 'text': l:b.text, 'body': l:p is l:found[0] ? l:b.body : []})
    endfor
    if l:b.kind ==# 'q' && empty(l:b.links) && (l:b.text . join(l:b.body, '')) =~# '\S'
      call add(l:out.open, {'label': l:b.label, 'text': l:b.text, 'body': l:b.body})
    endif
  endfor
  return l:out
endfunction

" The block the cursor is in, or {}
function! s:BlockHere() abort
  let l:n = line('.')
  while l:n > 0 && getline(l:n) !~# s:block_start
    let l:n -= 1
  endwhile
  return get(filter(s:Blocks(getline(1, '$')), 'v:val.line == l:n'), 0, {})
endfunction

" The point of the outline that the cursor is at, from either note, or {}
function! s:PointHere() abort
  let l:points = s:IsStudy() ? s:Places(s:Lines(s:MessageOf(expand('%:p')))) : s:Points(getline(1, '$'))
  if !s:IsStudy()
    let l:here = filter(l:points, 'v:val.line <= line(".")')
    return empty(l:here) ? {} : l:here[-1]
  endif
  let l:block = s:BlockHere()
  if empty(l:block) || empty(l:block.links)
    return {}
  endif
  " the link under the cursor, else the first one that still leads somewhere
  let l:links = l:block.links
  if line('.') == l:block.line
    let l:before = strpart(getline('.'), 0, col('.'))
    let l:nth = l:before =~# '→' || l:block.kind ==# 's' ? len(split(matchstr(l:before, '\(→\|@\)[^→]*$'), '·', 1)) - 1 : 0
    let l:links = [get(l:links, l:nth, l:links[0])] + l:links
  endif
  for l:link in l:links
    let l:p = s:Resolve(l:link, l:points)
    if !empty(l:p)
      return l:p
    endif
  endfor
  return {}
endfunction

" In the message note: where a study note written now goes. Above the first point that is the
" intro; on an empty line below everything, the end
function! s:PlaceHere() abort
  let l:places = s:Places(getline(1, '$'))
  if len(l:places) == 2 || line('.') < l:places[1].line
    return l:places[0]
  endif
  return line('.') > l:places[-1].line ? l:places[-1] : s:PointHere()
endfunction

" Go to a note's window, or open it beside this one
function! s:Beside(path, side) abort
  call s:Autosave(0)
  let l:win = s:Buf(a:path) ? bufwinid(s:Buf(a:path)) : -1
  if l:win > 0
    call win_gotoid(l:win)
  else
    execute a:side . ' ' . (&columns >= 100 ? 'vsplit' : 'split') . ' ' . fnameescape(a:path)
    call s:SetupFolds()
  endif
endfunction

function! s:OpenStudy() abort
  let l:note = expand('%:p')
  if l:note ==# ''
    call s:Warn('save this note first')
    return 0
  endif
  if get(b:, 'jot_shut', 0)
    call s:Warn('unlock this note first')
    return 0
  endif
  let l:title = s:Title(l:note, map(filter(copy(getline(1, '$')), 'v:val !~? s:speaker_line'), 'substitute(v:val, s:mark, "", "g")'))
  call s:Beside(s:StudyOf(l:note), 'rightbelow')
  if line('$') == 1 && getline(1) ==# ''
    call setline(1, '# Study: ' . (l:title ==# '(no title)' ? fnamemodify(l:note, ':t:r') : l:title))
  endif
  call s:Relink()
  return 1
endfunction

" Bring the links up to date with the outline
function! s:Relink() abort
  let l:points = s:Places(s:Lines(s:MessageOf(expand('%:p'))))
  let l:moved = 0
  for l:b in s:Blocks(getline(1, '$'))
    let l:links = map(copy(l:b.links), {_, link -> [s:Resolve(link, l:points), link]})
    call map(l:links, 'empty(v:val[0]) || v:val[1] !~# "\\s" ? v:val[1] : s:LinkText(v:val[0])')
    if l:links != l:b.links
      let l:moved += 1
      call s:SetLinks(l:b, l:links)
    endif
  endfor
  if l:moved
    call s:HeaderDone()
    redraw
    echo 'jot: the outline changed; updated ' . l:moved . (l:moved == 1 ? ' link' : ' links')
  endif
endfunction

function! s:SetLinks(block, links) abort
  let l:line = a:block.kind ==# 's' ? '@ ' . join(a:links, ' · ')
        \ : matchstr(getline(a:block.line), '^\s*Q\d\+[:.]') . ' ' . a:block.text . (empty(a:links) ? '' : ' → ' . join(a:links, ' · '))
  if getline(a:block.line) !=# l:line
    call setline(a:block.line, l:line)
  endif
endfunction

" go
function! s:GoStudy() abort
  let l:point = s:PointHere()
  if s:IsStudy()
    if !s:Exists(s:MessageOf(expand('%:p')))
      call s:Warn('its message note is gone')
      return
    endif
    call s:Beside(s:MessageOf(expand('%:p')), 'leftabove')
    if !empty(l:point)
      call cursor(l:point.line, 1)
      normal! zv
    endif
    return
  endif
  let l:place = s:PlaceHere()
  if !s:OpenStudy()
    return
  endif
  let l:points = s:Places(s:Lines(s:MessageOf(expand('%:p'))))
  let l:blocks = s:Blocks(getline(1, '$'))
  if empty(l:blocks)
    call s:NextQuestion()
    startinsert!
    return
  endif
  for l:at in [l:place] + (empty(l:point) ? [] : [l:point])
    for l:b in l:blocks
      if !empty(filter(copy(l:b.links), 's:Resolve(v:val, l:points) == l:at'))
        call cursor(l:b.line, 1)
        return
      endif
    endfor
  endfor
endfunction

" Put the cursor at the end of today's session, starting one if needed (or if a:new)
function! s:Session(new) abort
  let l:last = max(filter(range(1, line('$')), 'getline(v:val) =~# "^##\\s"') + [0])
  if a:new || !l:last || getline(l:last) !~# '^##\s\+\V' . escape(split(s:Now())[0], '\')
    call s:AppendBlock(line('$'), '## ' . s:Now())
  else
    call cursor(line('$'), 1)
  endif
endfunction

" Add a line below a:at, set off by a blank line, and put the cursor on it
function! s:AppendBlock(at, text) abort
  let l:at = a:at
  while l:at > 1 && getline(l:at) !~# '\S'
    let l:at -= 1
  endwhile
  let l:gap = getline(l:at) =~# '^##\s' ? [] : ['']
  let l:tail = l:at < line('$') && getline(l:at + 1) =~# '\S' ? [''] : []
  call append(l:at, l:gap + [a:text] + l:tail)
  call cursor(l:at + len(l:gap) + 1, 1)
  call cursor(line('.'), len(getline('.')) + 1)
endfunction

" A new block below the one the cursor is in; at the end of the note, in today's session
function! s:NewBlock(text) abort
  let l:n = line('.') + 1
  while l:n <= line('$') && getline(l:n) !~# s:block_start
    let l:n += 1
  endwhile
  if l:n > line('$')
    call s:Session(0)
    let l:n = line('$') + 1
  endif
  call s:AppendBlock(l:n - 1, a:text)
endfunction

function! s:NextQuestion() abort
  let l:here = s:BlockHere()
  if !empty(l:here) && l:here.kind ==# 'q' && l:here.text ==# '' && empty(l:here.body)
    " this one is still empty
    call cursor(l:here.line, len(matchstr(getline(l:here.line), '^\s*Q\d\+[:.]\s*')) + 1)
    return
  endif
  let l:max = max(map(getline(1, '$'), 'str2nr(matchstr(v:val, ''\C^\s*Q\zs\d\+\ze[:.]''))'))
  call s:NewBlock('Q' . (l:max + 1) . ': ')
  call s:HeaderDone()
endfunction

" ga / Ctrl-A: from the outline, ask about this point; in the study note, say where it is answered
function! s:Ask() abort
  if s:IsStudy()
    let l:b = s:BlockHere()
    if empty(l:b) || l:b.kind !=# 'q'
      call s:Warn('put the cursor on a question')
    else
      call s:PickPoints('q')
    endif
    return
  endif
  let l:point = s:PointHere()
  if s:OpenStudy()
    call cursor(line('$'), 1)
    call s:NextQuestion()
    if !empty(l:point)
      let l:col = col('.')
      call setline('.', getline('.') . '→ ' . s:LinkText(l:point))
      call setline('.', substitute(getline('.'), '\C^\(\s*Q\d\+[:.] \)→', '\1 →', ''))
      call cursor(line('.'), l:col)
    endif
    call s:HeaderDone()
    if mode() !=# 'i'
      call s:InsertHere()
    endif
  endif
endfunction

" startinsert goes in front of the cursor, which cannot stand past the end in normal mode
function! s:InsertHere() abort
  let l:at = len(matchstr(getline('.'), '\C^\s*Q\d\+[:.] '))
  if l:at >= len(getline('.'))
    startinsert!
  else
    call cursor(line('.'), l:at + 1)
    startinsert
  endif
endfunction

" gA: a study note on this point, or in the study note on one you pick
function! s:StudyNote() abort
  if s:IsStudy()
    call s:PickPoints('s')
    return
  endif
  let l:place = s:PlaceHere()
  if s:OpenStudy()
    call cursor(line('$'), 1)
    call s:AddStudyNote([l:place])
  endif
endfunction

function! s:AddStudyNote(points) abort
  call s:NewBlock('@ ' . join(map(copy(a:points), 's:LinkText(v:val)'), ' · '))
  call append('.', '')
  call cursor(line('.') + 1, 1)
  call s:HeaderDone()
  if mode() !=# 'i'
    " startinsert does nothing until the next key when this comes from the list
    call feedkeys('A', 'n')
  endif
endfunction

function! s:PickPoints(for) abort
  let l:points = s:Places(s:Lines(s:MessageOf(expand('%:p'))))
  if !s:Exists(s:MessageOf(expand('%:p')))
    call s:Warn('its message note is gone')
    return
  endif
  let s:linking = a:for
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  let l:lines = s:Lines(s:MessageOf(expand('%:p')))
  let l:items = map(l:points, {_, p -> {'on': 0, 'note': 1, 'ref': '', 'mark': '', 'out': [1], 'point': p,
        \ 'label': repeat('  ', p.depth - 1), 'text': has_key(p, 'place') ? [p.path . ': ' . p.place] : [matchstr(l:lines[p.line - 1], s:marker) . ' ' . p.text] + map(l:lines[p.line : p.last - 1], 'trim(v:val)')}})
  call s:ShowPicker(l:items, 0, (a:for ==# 'q' ? 'Answered at' : 'Study note on') . ' · Space picks several · Enter · Esc', '')
  if len(l:points) > 2
    " start on the first point; Intro is above it
    let s:pick.at = 1
    call s:DrawPicker()
  endif
endfunction

" What was picked in s:PickPoints
function! s:Link(points) abort
  if s:linking ==# 's'
    call s:AddStudyNote(a:points)
    return
  endif
  let l:b = s:BlockHere()
  if empty(l:b)
    return
  endif
  let l:links = copy(l:b.links)
  for l:p in a:points
    if index(l:links, s:LinkText(l:p)) < 0
      call add(l:links, s:LinkText(l:p))
    endif
  endfor
  let l:end = line('.') == l:b.line && col('.') > len(getline('.'))
  call s:SetLinks(l:b, l:links)
  if l:end && mode() ==# 'i'
    " go on typing the question, not after the link
    call cursor(l:b.line, match(getline(l:b.line), '\s*→[^→]*$') + 1)
  endif
  call s:HeaderDone()
endfunction

function! s:Handout() abort
  let l:out = [substitute(getline(1), '^\([^#]\)', '# \1', ''), '']
  for l:b in s:Blocks(getline(1, '$'))
    if l:b.kind ==# 'q' && l:b.text !=# ''
      let l:out += [matchstr(l:b.label, '\d\+') . '. ' . l:b.text, '']
    endif
  endfor
  if len(l:out) == 2
    call s:Warn('no questions yet')
    return
  endif
  echo 'making the PDF…'
  call s:Send({'pdf': {'lines': l:out, 'title': '', 'verses': 0, 'notes': 1, 'name': 'Questions - ' . substitute(getline(1), '^#*\s*\(Study: \)\?', '', '')}})
endfunction

" ── sharing ──────────────────────────────────────────────────────────────
function! s:Share() abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
    return
  endif
  echo 'Share this note:  c  copy, formatted    ' . (s:IsStudy() ? 'p  PDF    h  handout, questions only'
        \ : 'h  HTML    p  PDF    v  PDF with verses    o  PDF, outline only') . '    a  open on the phone    (Esc) '
  let l:key = nr2char(getchar())
  redraw
  if l:key ==? 'h' && s:IsStudy()
    call s:Handout()
    return
  elseif l:key !~? (s:IsStudy() ? '^[cpa]$' : '^[chpvoa]$')
    echo ''
    return
  endif
  if l:key ==? 'a'
    call s:ToPhone()
    return
  endif
  let l:title = s:Title(expand('%:p'), getline(1, '$'))
  let l:name = l:title ==# '(no title)' ? expand('%:t:r') : l:title
  echo l:key ==? 'c' ? 'copying…' : l:key ==? 'h' ? 'making the HTML…' : 'making the PDF…'
  if l:key ==? 'c'
    call s:Send({'share': {'kind': 'copy', 'lines': getline(1, '$')}})
  elseif l:key ==? 'h'
    call s:Send({'html': {'lines': getline(1, '$'), 'title': expand('%:t:r'), 'name': l:name}})
  else
    call s:Send({'pdf': {'lines': getline(1, '$'), 'title': s:IsStudy() ? '' : expand('%:t:r'), 'verses': l:key ==? 'v', 'notes': l:key !=? 'o',
          \ 'name': l:name}})
  endif
endfunction

" gy then a: the phone app opens this note the next time it syncs. iOS gives nothing that is sent
" by AirDrop to a web app, but the note is on its way there anyway
function! s:ToPhone() abort
  let l:dir = resolve(s:NotesDir()) . '/'
  let l:path = resolve(expand('%:p'))
  if stridx(l:path, l:dir) != 0
    call s:Warn('only a note in the notes folder can open on the phone')
    return
  endif
  call s:Autosave(0)
  if !filereadable(l:path)
    call s:Warn('write something first')
    return
  endif
  call writefile([json_encode({'path': l:path[len(l:dir):], 'at': localtime()})], l:dir . '.on-phone')
  echo 'jot: open jot on the phone; it goes to this note (for the next 10 minutes)'
endfunction

" ── typing: how much, how fast and under which speaker ───────────────────
" Each character only adds to s:run, in memory. A run ends when the note or the speaker changes,
" after five minutes without typing, and at the end; then it is one line in .typing in the notes folder:
" began, last (both in epoch seconds), seconds spent typing, characters that stayed, speaker, note,
" characters typed by hand (not by an abbreviation), corrections, where (app and terminal are Vim, click is the Mac
" app without it, phone), and the Mac. The last four, or two, are missing in old lines. typing.mjs writes the same
" lines for what is not typed in Vim, which src/typing.js counts in the same way.
" Pauses over five seconds are not typing time. :typing shows it, :typing off stops it.
let s:run = {}
let s:pause = 5.0
let s:typing = get(g:, 'jot_notes', 0) && !filereadable(s:NotesDir() . '/.typing-off')
function! s:Typed() abort
  if !s:typing || !s:Wanted()
    return
  endif
  let l:now = reltimefloat(reltime())
  if !empty(s:run) && (s:run.buf != bufnr('%') || l:now - s:run.at > 300)
    call s:EndRun()
  endif
  if empty(s:run)
    call s:NewRun()
  endif
  if s:run.line != line('.')
    call s:RunSpeaker()
  endif
  let l:gap = l:now - s:run.at
  let l:had = s:run.chars
  let s:run.active += l:gap <= s:pause ? l:gap : 0
  call s:Hand(l:gap)
  let s:run.at = l:now
  let s:run.last = localtime()
  " what was taken away since the last character counts back: a correction, or the letters of an abbreviation
  let l:length = strchars(getline('.'))
  let s:run.chars = max([0, s:run.chars + 1 - max([0, s:run.length - l:length])])
  let s:run.length = l:length + 1
  call s:Pace(s:run.chars - l:had, l:gap <= s:pause ? l:gap : 0.0)
endfunction

" ── words a minute, by point ─────────────────────────────────────────────
" What is typed on a point and the notes under it, for :typing points. Kept in .typing-points-MAC in the
" notes folder as {note: {point: [characters, milliseconds, its path]}}: a point is known by a hash of its
" words, never the words themselves, or by its path (II.A) once it was reworded. Not for locked notes.
let s:pace = {}
let s:paces = {}
let s:pace_n = 0
let s:pace_sent = []
let s:pace_on = s:Kept('outline-wpm')
function! s:Pace(chars, time) abort
  if get(b:, 'jot_lock', 0) || s:IsStudy()
    return
  endif
  if !empty(s:pace) && (s:pace.buf != bufnr('%') || s:pace.line != line('.'))
    call s:EndPace()
  endif
  if empty(s:pace)
    let s:pace = {'buf': bufnr('%'), 'line': line('.'), 'note': expand('%:p'), 'chars': 0, 'time': 0.0}
  endif
  let s:pace.chars += a:chars
  let s:pace.time += a:time
endfunction

function! s:PointKey(point) abort
  return sha256(s:Bare(a:point.text))[:11]
endfunction

" Which point a line belongs to takes reading the whole note, so that waits for a pause in the typing
let s:pace_wait = []
let s:pace_timer = -1
function! s:EndPace() abort
  let l:p = s:pace
  let s:pace = {}
  if empty(l:p) || l:p.chars <= 0 || l:p.note ==# '' || !bufloaded(l:p.buf)
    return
  endif
  let l:p.text = get(getbufline(l:p.buf, l:p.line), 0, '')
  call add(s:pace_wait, l:p)
  if s:pace_timer == -1
    let s:pace_timer = timer_start(1000, function('s:PacesLater'))
  endif
endfunction

function! s:PacesLater(timer) abort
  if !empty(s:run) && reltimefloat(reltime()) - s:run.at < 1
    let s:pace_timer = timer_start(1000, function('s:PacesLater'))
    return
  endif
  call s:CountPaces()
  call s:Queue()
endfunction

function! s:CountPaces() abort
  call timer_stop(s:pace_timer)
  let s:pace_timer = -1
  let l:wait = s:pace_wait
  let s:pace_wait = []
  let l:notes = {}
  for l:p in l:wait
    if !bufloaded(l:p.buf)
      continue
    endif
    if !has_key(l:notes, l:p.buf)
      let l:lines = getbufline(l:p.buf, 1, '$')
      let l:notes[l:p.buf] = [l:lines, s:Points(l:lines)]
    endif
    let [l:lines, l:points] = l:notes[l:p.buf]
    " lines above it may have come or gone since
    let l:n = get(l:lines, l:p.line - 1, '') ==# l:p.text ? l:p.line : index(l:lines, l:p.text) + 1
    let l:at = filter(copy(l:points), 'v:val.line <= l:n && v:val.last >= l:n && v:val.text !=# ""')
    if empty(l:at)
      continue
    endif
    let l:note = s:InNotes(l:p.note)
    let s:paces[l:note] = get(s:paces, l:note, {})
    call s:AddPace(s:paces[l:note], s:PointKey(l:at[-1]), [l:p.chars, float2nr(l:p.time * 1000), l:at[-1].path])
    let s:pace_n += 1
  endfor
endfunction

function! s:AddPace(to, key, new) abort
  let l:old = get(a:to, a:key, [0, 0, ''])
  let a:to[a:key] = [l:old[0] + a:new[0], l:old[1] + a:new[1], a:new[2]]
endfunction

function! s:PaceFile() abort
  return s:NotesDir() . '/.typing-points-' . s:Mac()
endfunction

function! s:ReadPaces(file) abort
  try
    let l:got = json_decode(join(readfile(a:file), ''))
    return type(l:got) == v:t_dict ? l:got : {}
  catch
    return {}
  endtry
endfunction

function! s:WritePaces(all, file) abort
  try
    call writefile([json_encode(a:all)], a:file . '~')
    call rename(a:file . '~', a:file)
  catch
    call s:Warn('typing data not saved: ' . v:exception)
  endtry
endfunction

function! s:SavePaces() abort
  call s:EndPace()
  call s:CountPaces()
  if empty(s:paces)
    return
  endif
  let l:all = s:ReadPaces(s:PaceFile())
  for [l:note, l:points] in items(s:paces)
    let l:all[l:note] = get(l:all, l:note, {})
    for [l:key, l:new] in items(l:points)
      call s:AddPace(l:all[l:note], l:key, l:new)
    endfor
  endfor
  let s:paces = {}
  call s:WritePaces(l:all, s:PaceFile())
endfunction

" {line of a point: words a minute}, from all Macs. Under five seconds of typing says nothing
function! s:PaceOf(path) abort
  let l:note = s:InNotes(a:path)
  let l:sums = {}
  for l:from in [s:paces] + map(filter(glob(s:NotesDir() . '/.typing-points-*', 1, 1), 'v:val !~# "\\~$\\|sync-conflict"'), 's:ReadPaces(v:val)')
    for [l:key, l:new] in items(get(l:from, l:note, {}))
      call s:AddPace(l:sums, l:key, l:new)
    endfor
  endfor
  let l:out = {}
  if empty(l:sums)
    return l:out
  endif
  let l:left = []
  for l:p in s:Points(s:Lines(a:path))
    let l:key = s:PointKey(l:p)
    if has_key(l:sums, l:key)
      let l:out[l:p.line] = remove(l:sums, l:key)
    else
      call add(l:left, l:p)
    endif
  endfor
  " reworded: what no point claims goes to the one that is there now
  for l:p in l:left
    for l:old in filter(values(l:sums), 'v:val[2] ==# l:p.path')
      let l:have = get(l:out, l:p.line, [0, 0])
      let l:out[l:p.line] = [l:have[0] + l:old[0], l:have[1] + l:old[1]]
    endfor
  endfor
  return map(filter(l:out, 'v:val[1] >= 5000'), 's:Wpm(v:val[0] * 10, v:val[1] / 100.0)')
endfunction

function! s:TogglePace() abort
  let s:pace_on = s:Toggle('outline-wpm')
  let s:pace_sent = []
  if s:pace_on
    call s:EndPace()
    call s:CountPaces()
    call s:Queue()
  else
    call s:Send({'wpm': {}})
  endif
  echo 'jot: words a minute are ' . (s:pace_on ? '' : 'not ') . 'shown in the outline beside the preview' . (s:pace_on && !s:Kept('outline') ? '; gC opens it' : '')
endfunction

function! s:NewRun() abort
  let s:run = {'buf': bufnr('%'), 'note': expand('%:p'), 'line': 0, 'speaker': '', 'length': 0, 'began': localtime(), 'last': localtime(),
        \ 'at': reltimefloat(reltime()), 'active': 0.0, 'chars': 0, 'hand': 0, 'fixes': 0, 'before': '', 'byhand': 0, 'redo': '', 'trigger': '', 'ended': ''}
endfunction

" What the fingers did, for :typing report. Only sums are kept: for two letters in a row, how often,
" the milliseconds between them, and how often the second one had to be typed again; and pauses by length.
" A correction is text taken away right before the cursor and typed on from there.
let s:pause_ends = [0.2, 0.5, 1, 2, 5, 30, 300]
" bursts: typing without a pause of two seconds: how many, characters by hand, milliseconds, and the most characters in
" one. habits: characters typed at the end of a line and taken away again (end), one letter typed for another (for: 'rt',
" r for t), two in the wrong order (turn: 'eh', for he), and how often the same was typed again (same)
let s:skill = {'pairs': {}, 'pauses': [0, 0, 0, 0, 0, 0, 0], 'used': 0, 'missed': 0, 'keys': {},
      \ 'bursts': [0, 0, 0, 0], 'habits': {'end': {}, 'for': {}, 'turn': {}, 'same': {}}}
let s:burst = [0, 0.0]
let s:no_skill = deepcopy(s:skill)
function! s:EndBurst() abort
  let [l:n, l:time] = s:burst
  let s:burst = [0, 0.0]
  " a few keys are not a burst
  if l:n >= 10
    let l:b = s:skill.bursts
    let s:skill.bursts = [l:b[0] + 1, l:b[1] + l:n, l:b[2] + float2nr(l:time * 1000), max([l:b[3], l:n])]
  endif
endfunction

function! s:Habit(kind, what) abort
  let s:skill.habits[a:kind][a:what] = get(s:skill.habits[a:kind], a:what, 0) + 1
endfunction

" When a line is left: one character typed at its end and taken away, with nothing in its place
function! s:LineEnd() abort
  let l:r = s:run
  if empty(l:r) || !l:r.byhand || l:r.buf != bufnr('%') || l:r.before ==# l:r.ended
    return
  endif
  let l:text = getline(l:r.line)
  let l:gone = strpart(l:r.before, len(l:text))
  if strchars(l:gone) == 1 && l:text =~# '\S' && strpart(l:r.before, 0, len(l:text)) ==# l:text
    call s:Habit('end', l:gone)
    let l:r.ended = l:r.before
  endif
endfunction

function! s:Hand(gap) abort
  let l:r = s:run
  if a:gap >= 2
    call s:EndBurst()
  else
    let s:burst[1] += a:gap
  endif
  let l:text = strpart(getline('.'), 0, col('.') - 1)
  " what an abbreviation stands for is typed by Vim
  if state('m') !=# ''
    let l:n = len(l:text)
    if l:r.byhand && l:n < len(l:r.before) - 1 && strpart(l:r.before, 0, l:n) ==# l:text
      let s:skill.used += 1
      let l:r.trigger = strcharpart(l:r.before, strchars(l:r.before) - 1)
    endif
    let [l:r.before, l:r.byhand, l:r.redo] = [l:text . v:char, 0, '']
    return
  endif
  " the key that set off an abbreviation comes before what it stands for, and once more after it
  let l:twice = l:r.trigger ==# v:char && a:gap < 0.02
  let l:r.trigger = ''
  if l:twice
    let l:r.before = l:text . v:char
    return
  endif
  if l:r.hand
    let l:i = 0
    while l:i < 6 && a:gap > s:pause_ends[l:i]
      let l:i += 1
    endwhile
    let s:skill.pauses[l:i] += 1
  endif
  let l:r.hand += 1
  let s:burst[0] += 1
  let l:on = l:text ==# l:r.before
  if !l:on
    let l:n = len(l:text)
    let l:r.redo = l:r.byhand && l:n < len(l:r.before) && strpart(l:r.before, 0, l:n) ==# l:text ? strpart(l:r.before, l:n) : ''
    let l:r.fixes += l:r.redo !=# ''
  endif
  let l:pair = tolower(l:text[-1:] . v:char)
  let l:letters = l:pair =~# '^[a-z][a-z]$'
  if l:letters && l:on && l:r.byhand && a:gap <= 1
    let l:p = s:Pair(l:pair)
    let l:p[0] += 1
    let l:p[1] += float2nr(a:gap * 1000)
  endif
  if l:r.redo !=# ''
    " letters typed again as they were are not the mistake; the first other one is
    if stridx(l:r.redo, v:char) == 0
      let l:r.redo = l:r.redo[len(v:char):]
      if l:r.redo ==# ''
        call s:Habit('same', 'n')
      endif
    else
      let [l:meant, l:typed, l:next] = [tolower(v:char), tolower(strcharpart(l:r.redo, 0, 1)), tolower(strcharpart(l:r.redo, 1, 1))]
      if l:meant . l:typed =~# '^[a-z][a-z]$' && l:meant !=# l:typed
        call s:Habit(l:next ==# l:meant ? 'turn' : 'for', l:typed . l:meant)
      endif
      let l:r.redo = ''
      if l:letters
        let l:p = s:Pair(l:pair)
        let l:p[2] += 1
      endif
    endif
  endif
  let [l:r.before, l:r.byhand] = [l:text . v:char, 1]
endfunction

function! s:Pair(pair) abort
  if !has_key(s:skill.pairs, a:pair)
    let s:skill.pairs[a:pair] = [0, 0, 0]
  endif
  return s:skill.pairs[a:pair]
endfunction

" Added to .typing-data-MAC-MONTH in the notes folder, one file for each Mac, so that syncing loses none:
" {pairs: {th: [times, milliseconds, typed again]}, days: {date: {pauses, used, missed, keys}}}
function! s:SaveSkill(time) abort
  if s:skill == s:no_skill
    return
  endif
  let l:new = s:skill
  let s:skill = deepcopy(s:no_skill)
  let l:file = s:NotesDir() . '/.typing-data-' . s:Mac() . strftime('-%Y-%m', a:time)
  try
    let l:all = s:ReadSkill(l:file)
    if empty(l:all) && filereadable(l:file)
      call rename(l:file, l:file . '-unreadable')
    endif
    let l:all = extend({'pairs': {}, 'days': {}}, l:all)
    for [l:pair, l:p] in items(l:new.pairs)
      let l:all.pairs[l:pair] = s:Sum(get(l:all.pairs, l:pair, [0, 0, 0]), l:p)
    endfor
    let l:date = strftime('%Y-%m-%d', a:time)
    let l:day = extend(filter(deepcopy(s:no_skill), 'v:key !=# "pairs"'), get(l:all.days, l:date, {}))
    let l:day.bursts = s:SumBursts(l:day.bursts, l:new.bursts)
    call s:SumHabits(l:day.habits, l:new.habits)
    let l:day.pauses = s:Sum(l:day.pauses, l:new.pauses)
    let l:day.used += l:new.used
    let l:day.missed += l:new.missed
    for [l:name, l:n] in items(l:new.keys)
      let l:day.keys[l:name] = get(l:day.keys, l:name, 0) + l:n
    endfor
    let l:all.days[l:date] = l:day
    " in one step, so that a crash cannot leave half a file
    let l:part = l:file . '~'
    call writefile([json_encode(l:all)], l:part)
    call rename(l:part, l:file)
  catch
    call s:Warn('typing data not saved: ' . v:exception)
  endtry
endfunction

function! s:Mac() abort
  return substitute(hostname(), '\..*\|[^[:alnum:]-]', '', 'g')
endfunction

function! s:Sum(a, b) abort
  return map(copy(a:a), 'v:val + a:b[v:key]')
endfunction

function! s:SumBursts(a, b) abort
  return s:Sum(a:a[:2], a:b[:2]) + [max([a:a[3], a:b[3]])]
endfunction

function! s:SumHabits(to, more) abort
  for [l:kind, l:all] in items(a:more)
    let a:to[l:kind] = get(a:to, l:kind, {})
    for [l:what, l:n] in items(l:all)
      let a:to[l:kind][l:what] = get(a:to[l:kind], l:what, 0) + l:n
    endfor
  endfor
endfunction

function! s:ReadSkill(file) abort
  try
    let l:got = json_decode(join(readfile(a:file), ''))
    return type(l:got.pairs) == v:t_dict && type(l:got.days) == v:t_dict ? l:got : {}
  catch
    return {}
  endtry
endfunction

" Looked up once for each line typed on
function! s:RunSpeaker() abort
  call s:LineEnd()
  let l:at = s:SpeakerLine(line('.'))
  let l:name = l:at ? s:SpeakerName(getline(l:at)) : ''
  " what was typed before a speaker is entered at the top belongs to that speaker
  if l:name !=# s:run.speaker && s:run.chars && !(s:run.speaker ==# '' && l:at <= s:TopEnd())
    call s:EndRun()
    call s:NewRun()
  endif
  let s:run.speaker = l:name
  let s:run.line = line('.')
  let s:run.length = 0
  let [s:run.before, s:run.byhand, s:run.redo] = ['', 0, '']
endfunction

" The Speaker: line in effect on a line: the one above it, else the one at the top; or 0
function! s:SpeakerLine(line) abort
  let l:n = a:line
  while l:n > 0 && getline(l:n) !~? s:speaker_line
    let l:n -= 1
  endwhile
  if !l:n
    let l:n = match(getline(1, '$'), '\c' . s:speaker_line) + 1
    let l:n = l:n && l:n <= s:TopEnd() ? l:n : 0
  endif
  return l:n
endfunction

function! s:SpeakerName(line) abort
  return trim(substitute(substitute(a:line, '\c' . s:speaker_line, '', ''), s:time_end, '', ''))
endfunction

function! s:EndRun() abort
  call s:LineEnd()
  call s:EndBurst()
  call s:SavePaces()
  let l:r = s:run
  let s:run = {}
  if !empty(l:r)
    call s:SaveSkill(l:r.began)
  endif
  if empty(l:r) || !l:r.chars || l:r.note ==# ''
    return
  endif
  if l:r.speaker ==# '' && l:r.buf == bufnr('%')
    let l:n = min([l:r.line, line('$')])
    let l:at = s:SpeakerLine(l:n - (getline(l:n) =~? s:speaker_line))
    let l:r.speaker = l:at ? s:SpeakerName(getline(l:at)) : ''
  endif
  try
    call writefile([join([l:r.began, l:r.last, printf('%.1f', l:r.active), l:r.chars, tr(l:r.speaker, "\t", ' '), s:InNotes(l:r.note), l:r.hand, l:r.fixes, empty($JOT_WINDOW) ? 'terminal' : 'app', s:Mac()], "\t")], s:TypingFile(), 'a')
  catch
    call s:Warn('typing data not saved: ' . v:exception)
  endtry
endfunction

function! s:TypingFile() abort
  return s:NotesDir() . '/.typing'
endfunction

" The path of a note inside the notes folder; elsewhere, the whole path
function! s:InNotes(path) abort
  let l:dir = resolve(s:NotesDir()) . '/'
  let l:path = resolve(a:path)
  return stridx(l:path, l:dir) == 0 ? l:path[len(l:dir):] : l:path
endfunction

" When notes were opened, for sort:opened: opened.mjs reads it, and says what is in it. Going to and fro between a note
" and its study note is not opening them again
let s:seen = {}
function! s:NoteOpened() abort
  let l:path = s:InNotes(expand('%:p'))
  if get(g:, 'jot_notes', 0) && &buftype ==# '' && l:path !~# '^/\|\(^\|/\)\.' && localtime() - get(s:seen, l:path, 0) > 60
    let s:seen[l:path] = localtime()
    call s:OpenedLine([localtime(), l:path])
  endif
endfunction

function! s:OpenedLine(line) abort
  try
    call writefile([join(a:line, "\t")], s:NotesDir() . '/.opened-' . s:Mac(), 'a')
  catch
  endtry
endfunction

" In the order they were typed: those from the phone are written down later
function! s:Runs() abort
  let l:lines = filereadable(s:TypingFile()) ? readfile(s:TypingFile()) : []
  let l:runs = map(filter(map(l:lines, 'split(v:val, "\t", 1)'), 'len(v:val) >= 6'),
        \ '{"began": str2nr(v:val[0]), "last": str2nr(v:val[1]), "active": str2float(v:val[2]), "chars": str2nr(v:val[3]), "speaker": v:val[4], "note": v:val[5], "hand": str2nr(get(v:val, 6, "0")), "fixes": str2nr(get(v:val, 7, "0")), "app": get(v:val, 8, ""), "mac": get(v:val, 9, "")}')
  return sort(l:runs, {a, b -> a.began - b.began})
endfunction

" A renamed or moved note keeps its data
function! s:TypingMoved(from, to) abort
  let [l:from, l:to] = [s:InNotes(a:from), s:InNotes(a:to)]
  if !empty(s:run) && s:InNotes(s:run.note) ==# l:from
    let s:run.note = a:to
  endif
  call s:SavePaces()
  for l:file in filter(glob(s:NotesDir() . '/.typing-points-*', 1, 1), 'v:val !~# "\\~$\\|sync-conflict"')
    let l:all = s:ReadPaces(l:file)
    if has_key(l:all, l:from)
      let l:all[l:to] = remove(l:all, l:from)
      call s:WritePaces(l:all, l:file)
    endif
  endfor
  if filereadable(s:TypingFile())
    let l:lines = readfile(s:TypingFile())
    let l:new = map(copy(l:lines), {_, l -> get(split(l, "\t", 1), 5, '') ==# l:from ? join(extend(split(l, "\t", 1), [l:to], 5)[:5] + split(l, "\t", 1)[6:], "\t") : l})
    if l:new != l:lines
      call writefile(l:new, s:TypingFile())
    endif
  endif
endfunction

function! s:Minutes(seconds) abort
  let l:m = float2nr(round(a:seconds / 60.0))
  return l:m >= 60 ? printf('%d h %02d min', l:m / 60, l:m % 60) : a:seconds > 0 && !l:m ? '< 1 min' : l:m . ' min'
endfunction

" One row for each speaker, the first to speak first: a:first is the column before the numbers
function! s:TypingRows(runs, first) abort
  let l:all = {}
  let l:order = []
  for l:r in a:runs
    let l:name = l:r.speaker ==# '' ? '(no speaker)' : l:r.speaker
    if !has_key(l:all, l:name)
      let l:all[l:name] = {'began': l:r.began, 'time': 0, 'active': 0.0, 'chars': 0, 'keyboard': [0, 0.0], 'notes': {}}
      call add(l:order, l:name)
    endif
    let l:a = l:all[l:name]
    let l:a.time += l:r.last - l:r.began
    let l:a.active += l:r.active
    let l:a.chars += l:r.chars
    let l:a.notes[l:r.note] = 1
    if l:r.app !=# 'phone'
      let l:a.keyboard = [l:a.keyboard[0] + l:r.chars, l:a.keyboard[1] + l:r.active]
    endif
  endfor
  let l:out = []
  for l:name in l:order
    let l:a = l:all[l:name]
    let l:wpm = s:Wpm(l:a.keyboard[0], l:a.keyboard[1])
    call add(l:out, '  ' . s:Pad(l:name, 24) . s:Pad(a:first ==# 'Began' ? trim(strftime('%-I:%M %p', l:a.began)) : len(l:a.notes), 10)
          \ . s:Pad(s:Minutes(l:a.time), 13) . s:Pad(s:Minutes(l:a.active), 13) . s:Pad(l:a.chars, 12) . l:wpm)
  endfor
  return ['  ' . s:Pad('Speaker', 24) . s:Pad(a:first, 10) . s:Pad('Time', 13) . s:Pad('Typing', 13) . s:Pad('Characters', 12) . 'WPM'] + l:out
endfunction

function! s:Pad(text, width) abort
  let l:t = strcharpart(a:text, 0, a:width - 2)
  return l:t . repeat(' ', a:width - strdisplaywidth(l:t))
endfunction

" The last eight weeks with typing in them, and what stands out in all of the data
function! s:Report() abort
  call s:EndRun()
  call s:SaveSkill(localtime())
  let l:shorter = s:Shorter()
  call s:SaveWords(l:shorter)
  call s:SaveSkill(localtime())
  let [l:pairs, l:days, l:weeks] = [{}, {}, {}]
  for l:file in glob(s:NotesDir() . '/.typing-data-*', 1, 1)
    let l:got = l:file =~# 'sync-conflict\|unreadable\|\~$' ? {} : s:ReadSkill(l:file)
    for [l:pair, l:p] in items(get(l:got, 'pairs', {}))
      let l:pairs[l:pair] = s:Sum(get(l:pairs, l:pair, [0, 0, 0]), l:p)
    endfor
    for [l:date, l:d] in items(get(l:got, 'days', {}))
      let l:days[l:date] = add(get(l:days, l:date, []), l:d)
    endfor
  endfor
  let l:none = {'active': 0.0, 'chars': 0, 'hand_active': 0.0, 'hand': 0, 'fixes': 0, 'used': 0, 'missed': 0, 'bursts': [0, 0, 0, 0]}
  let l:habits = {}
  let l:runs = s:Runs()
  " thumbs are not compared with a keyboard: the phone is only in BY APP
  for l:r in filter(copy(l:runs), 'v:val.app !=# "phone"')
    let l:w = s:Week(l:weeks, strftime('%Y-%m-%d', l:r.began), l:none)
    let l:w.active += l:r.active
    let l:w.chars += l:r.chars
    if l:r.hand
      let l:w.hand_active += l:r.active
      let l:w.hand += l:r.hand
      let l:w.fixes += l:r.fixes
    endif
  endfor
  let l:pauses = [0, 0, 0, 0, 0, 0, 0]
  let [l:now, l:old, l:earlier] = [{}, {}, {}]
  let l:week = strftime('%Y-%m-%d', localtime() - 6 * 86400)
  let l:before = strftime('%Y-%m-%d', localtime() - 13 * 86400)
  for [l:date, l:list] in items(l:days)
    let l:w = s:Week(l:weeks, l:date, l:none)
    for l:d in l:list
      let l:w.used += l:d.used
      let l:w.missed += l:d.missed
      let l:w.bursts = s:SumBursts(l:w.bursts, get(l:d, 'bursts', [0, 0, 0, 0]))
      call s:SumHabits(l:habits, get(l:d, 'habits', {}))
      let l:pauses = s:Sum(l:pauses, l:d.pauses)
      let l:to = l:date >=# l:week ? l:now : l:date >=# l:before ? l:old : l:earlier
      for [l:name, l:n] in items(l:d.keys)
        let l:to[l:name] = get(l:to, l:name, 0) + l:n
      endfor
    endfor
  endfor
  if empty(l:weeks) && empty(l:runs)
    call s:ShowText([s:typing ? 'Nothing typed yet.' : 'Typing data is off; :typing on starts it.'], ' typing report · Esc ')
    return
  endif

  let l:out = ['BY WEEK', '  ' . s:Pad('From', 10) . s:Pad('Typing', 13) . s:Pad('WPM', 7) . s:Pad('By hand', 10) . s:Pad('Corrections', 14) . 'Abbreviations used']
  for l:key in reverse(reverse(sort(keys(l:weeks)))[:7])
    let l:w = l:weeks[l:key]
    let l:chances = l:w.used + l:w.missed
    let l:out += ['  ' . s:Pad(substitute(l:key, '^\d*-0\=\(\d*\)-0\=', '\1/', ''), 10) . s:Pad(s:Minutes(l:w.active), 13)
          \ . s:Pad(s:Wpm(l:w.chars, l:w.active), 7) . s:Pad(s:Wpm(l:w.hand, l:w.hand_active), 10)
          \ . s:Pad(l:w.hand ? printf('%.1f in 100', 100.0 * l:w.fixes / l:w.hand) : '–', 14)
          \ . (l:chances ? printf('%d of %d (%d%%)', l:w.used, l:chances, 100 * l:w.used / l:chances) : '–')]
  endfor
  let l:out += s:AppRows(l:runs)

  let l:rows = filter(reverse(sort(keys(l:weeks))), 'l:weeks[v:val].bursts[0]')[:7]
  if !empty(l:rows)
    let l:out += ['', 'BURSTS, typing without a pause of 2 seconds', '  ' . s:Pad('From', 10) . s:Pad('Bursts', 13) . s:Pad('Characters', 14) . s:Pad('Seconds', 11) . s:Pad('WPM', 7) . 'Longest']
    for l:key in reverse(l:rows)
      let l:b = l:weeks[l:key].bursts
      let l:out += ['  ' . s:Pad(substitute(l:key, '^\d*-0\=\(\d*\)-0\=', '\1/', ''), 10) . s:Pad(l:b[0], 13) . s:Pad(l:b[1] / l:b[0], 14)
            \ . s:Pad(printf('%.1f', l:b[2] / 1000.0 / l:b[0]), 11) . s:Pad(s:Wpm(l:b[1], l:b[2] / 1000.0), 7) . l:b[3]]
    endfor
  endif

  let l:out += s:HabitRows(l:habits)

  " a pair says something once it was typed 20 times
  let l:known = map(filter(items(l:pairs), 'v:val[1][0] >= 20'), '{"pair": v:val[0], "n": v:val[1][0], "ms": v:val[1][1] / v:val[1][0], "again": v:val[1][2]}')
  let [l:n, l:ms] = [0, 0]
  for l:p in values(l:pairs)
    let l:n += l:p[0]
    let l:ms += l:p[1]
  endfor
  let l:out += ['', 'LETTER PAIRS' . (l:n ? '   ' . l:ms / l:n . ' ms on average' : '')]
  if len(l:known) < 10
    let l:out += ['  Not enough yet: ' . len(l:known) . ' of the 10 pairs needed were typed 20 times.']
  else
    let l:slow = sort(copy(l:known), {a, b -> b.ms - a.ms})[:7]
    let l:out += ['  Slowest         ' . join(map(l:slow, 'v:val.pair . " " . v:val.ms . " ms"'), ' · ')]
    let l:again = map(filter(l:known, 'v:val.again > 1'), 'extend(v:val, {"rate": 1000 * v:val.again / (v:val.n + v:val.again)})')
    let l:again = sort(l:again, {a, b -> b.rate - a.rate})[:7]
    let l:out += ['  Most corrected  ' . (empty(l:again) ? 'none twice' : join(map(l:again, 'v:val.pair . printf(" %.1f%%", v:val.rate / 10.0)'), ' · '))]
  endif

  let l:sum = 0
  for l:n in l:pauses
    let l:sum += l:n
  endfor
  if l:sum
    let l:names = ['up to 0.2 s', '0.2–0.5 s', '0.5–1 s', '1–2 s', '2–5 s', '5–30 s', 'longer']
    let l:out += ['', 'TIME BETWEEN CHARACTERS'] + map(l:names, '"  " . s:Pad(v:val, 14) . printf("%5.1f%%", 100.0 * l:pauses[v:key] / l:sum)')
  endif

  let l:rows = sort(s:Missed(l:shorter)[1], {a, b -> a.keys != b.keys ? b.keys - a.keys : a.word ># b.word ? 1 : -1})[:4]
  if !empty(l:rows)
    let l:out += ['', 'ABBREVIATIONS THAT WOULD SAVE THE MOST'] + map(l:rows, '"  " . s:Pad(v:val.word, 24) . s:Pad(v:val.short, 12) . v:val.keys . " keys"')
  endif

  let l:first = filter(sort(keys(l:now)), '!has_key(l:old, v:val) && !has_key(l:earlier, v:val)')
  let l:out += ['', 'SHORTCUTS', '  ' . len(l:now) . ' different ones in the last 7 days, ' . len(l:old) . ' in the 7 days before']
  let l:out += empty(l:first) || empty(l:old) && empty(l:earlier) ? [] : ['  New: ' . join(l:first, ' · ')]
  let l:out += ['', 'WPM is the text that stayed, with what abbreviations wrote; By hand is only what you typed.',
        \ 'Corrections are for each 100 characters typed by hand, when you go back and type on from there.',
        \ 'The phone is only in BY APP. Bursts, habits, letter pairs and what follows them are from Vim alone.',
        \ 'Bursts are by hand too, and have 10 characters or more; those columns are for one burst.',
        \ 'Under a speaker, speed also follows how fast they speak.']
  call s:ShowText(l:out, ' typing report · j k scroll · Esc ')
endfunction

" All that was typed in each app, and on each Mac when there is more than one
let s:apps = [['app', 'Vim, Mac app'], ['terminal', 'Vim, terminal'], ['click', 'Click and type'], ['phone', 'Phone'], ['', 'Vim, before this was kept']]
function! s:AppRows(runs) abort
  let l:macs = uniq(sort(filter(map(copy(a:runs), 'v:val.app ==# "phone" ? "" : v:val.mac'), 'v:val !=# ""')))
  let l:all = {}
  for l:r in a:runs
    let l:key = l:r.app . "\t" . (l:r.app ==# 'phone' || len(l:macs) < 2 ? '' : l:r.mac)
    if !has_key(l:all, l:key)
      let l:all[l:key] = {'active': 0.0, 'chars': 0, 'hand_active': 0.0, 'hand': 0, 'fixes': 0}
    endif
    let l:a = l:all[l:key]
    let l:a.active += l:r.active
    let l:a.chars += l:r.chars
    if l:r.hand
      let l:a.hand_active += l:r.active
      let l:a.hand += l:r.hand
      let l:a.fixes += l:r.fixes
    endif
  endfor
  let l:wide = len(l:macs) < 2 ? 28 : 46
  let l:out = []
  for [l:app, l:name] in s:apps
    for l:key in filter(sort(keys(l:all)), 'split(v:val, "\t", 1)[0] ==# l:app')
      let [l:a, l:mac] = [l:all[l:key], split(l:key, "\t", 1)[1]]
      let l:out += ['  ' . s:Pad(l:name . (l:mac ==# '' ? '' : ' · ' . l:mac), l:wide) . s:Pad(s:Minutes(l:a.active), 13) . s:Pad(l:a.chars, 12)
            \ . s:Pad(s:Wpm(l:a.chars, l:a.active), 7) . s:Pad(s:Wpm(l:a.hand, l:a.hand_active), 10) . (l:a.hand ? printf('%.1f in 100', 100.0 * l:a.fixes / l:a.hand) : '–')]
    endfor
  endfor
  return empty(l:out) ? [] : ['', 'BY APP, since the beginning', '  ' . s:Pad('Where', l:wide) . s:Pad('Typing', 13) . s:Pad('Characters', 12) . s:Pad('WPM', 7) . s:Pad('By hand', 10) . 'Corrections'] + l:out
endfunction

" What was done three times or more, the most frequent first
function! s:HabitRows(habits) abort
  let l:out = []
  for [l:kind, l:about, l:Show] in [
        \ ['end', 'At the end of a line, typed and taken away', {k -> k ==# ' ' ? 'space' : k}],
        \ ['for', 'One letter for another', {k -> k[0] . ' for ' . k[1]}],
        \ ['turn', 'In the wrong order', {k -> k . ' for ' . k[1] . k[0]}]]
    let l:all = sort(filter(items(get(a:habits, l:kind, {})), 'v:val[1] > 2'), {a, b -> a[1] != b[1] ? b[1] - a[1] : a[0] ># b[0] ? 1 : -1})[:5]
    if !empty(l:all)
      let l:out += ['  ' . l:about, '    ' . join(map(l:all, 'l:Show(v:val[0]) . " " . v:val[1] . "×"'), ' · ')]
    endif
  endfor
  let l:same = get(get(a:habits, 'same', {}), 'n', 0)
  let l:out += l:same > 2 ? ['  Taken away and typed again the same: ' . l:same . '×'] : []
  return empty(l:out) ? [] : ['', 'HABITS'] + l:out
endfunction

" The week a date is in, by its Monday, added if it is not there yet
function! s:Week(weeks, date, none) abort
  " noon, so that a change to summer time does not matter
  let l:at = strptime('%Y-%m-%d %H', a:date . ' 12')
  let l:key = strftime('%Y-%m-%d', l:at - (strftime('%u', l:at) - 1) * 86400)
  if !has_key(a:weeks, l:key)
    let a:weeks[l:key] = copy(a:none)
  endif
  return a:weeks[l:key]
endfunction

function! s:Wpm(chars, seconds) abort
  return a:seconds < 10 ? '–' : float2nr(round(a:chars / 5.0 / (a:seconds / 60)))
endfunction

function! s:Typing(word) abort
  if a:word ==# 'report'
    call s:Report()
    return
  elseif a:word ==# 'points'
    call s:TogglePace()
    return
  endif
  if a:word ==# 'off' || a:word ==# 'on'
    call s:EndRun()
    let s:typing = a:word ==# 'on'
    if s:typing
      call delete(s:NotesDir() . '/.typing-off')
    else
      call writefile([], s:NotesDir() . '/.typing-off')
    endif
    echo 'jot: typing data is ' . a:word
    return
  endif
  call s:EndRun()
  let l:runs = s:Runs()
  let l:here = filter(copy(l:runs), 'v:val.note ==# s:InNotes(expand("%:p"))')
  let l:out = []
  if !empty(l:here)
    let l:last = max(map(copy(l:here), 'v:val.last'))
    let l:days = strftime('%x', l:here[0].began) ==# strftime('%x', l:last) ? '%-I:%M %p' : '%-m/%-d/%Y %-I:%M %p'
    let l:out += ['THIS NOTE   ' . strftime('%-m/%-d/%Y %-I:%M %p', l:here[0].began) . ' – ' . strftime(l:days, l:last)] + s:TypingRows(l:here, 'Began') + ['']
  endif
  let l:out += empty(l:runs) ? [s:typing ? 'Nothing typed yet.' : 'Typing data is off; :typing on starts it.'] : ['ALL NOTES'] + s:TypingRows(l:runs, 'Notes')
  let l:out += empty(l:runs) ? [] : ['', 'Time leaves out breaks over 5 minutes; typing leaves out pauses over 5 seconds.', 'WPM counts five characters as a word, and leaves out the phone; :typing report has that by itself.']
  call s:ShowText(l:out, ' typing · :typing report for more · :typing off stops counting · Esc ')
endfunction

function! s:ShowText(lines, title) abort
  let s:hymn_url = ''
  let s:tall = popup_create(a:lines, {'title': a:title, 'border': [], 'padding': [0, 1, 0, 1], 'borderchars': ['─', '│', '─', '│', '┌', '┐', '┘', '└'],
        \ 'highlight': 'Normal', 'mapping': 0, 'zindex': 300, 'maxheight': &lines - 4, 'wrap': 0, 'filter': function('s:ScrollKey')})
endfunction

command! -nargs=? JotTyping call s:Typing(<q-args>)
cnoreabbrev <expr> typing getcmdtype() ==# ':' && getcmdline() ==# 'typing' ? 'JotTyping' : 'typing'

" ── words typed out that have an abbreviation ─────────────────────────────
" Every word typed in full is counted in memory, and its abbreviation shows under it for a moment
" (:abbrevs off hides that). At the end, or for :abbrevs, those with a shorter one in the abbreviation
" file ($JOT_ABBREV or ~/.abbrev.vim) are kept: in .typed-out-MAC in the notes folder, one file for
" each Mac, so that syncing loses none. :typing off stops all of this.
let s:words = {}
" the word being typed: its line, first column, the column after it, and characters in a row not from the keyboard
let s:word = {}
" the words ended on the line typed on, by their first column: [text, counted]. One that is gone back into and
" changed, also after a wrong abbreviation, counts as the word it has become
let s:ended = {'buf': 0, 'line': 0, 'at': {}}
let s:between = '[[:space:]—–/]'

function! s:Word() abort
  if !s:typing || !exists('*state') || !s:Wanted() || get(b:, 'jot_lock', 0)
    return
  endif
  let [l:line, l:col] = [line('.'), col('.')]
  " Vim types what an abbreviation stands for by itself, after taking the abbreviation away
  let l:auto = state('m') !=# ''
  let l:w = s:word
  let l:same = !empty(l:w) && l:w.buf == bufnr('%') && l:w.line == l:line && l:col > l:w.from && l:col <= l:w.end
  if v:char =~# s:between
    " letters may only have been taken away at its end
    let s:word = empty(l:w) ? s:Back(l:line, l:col) : l:w
    call s:WordEnd(l:col)
    return
  endif
  if !l:same
    let l:again = !empty(l:w) && l:w.line == l:line && l:col == l:w.from
    if !l:again
      call s:WordEnd()
    endif
    " joined to a word that was there already: not typed out
    let l:whole = l:col == 1 || strcharpart(strpart(getline('.'), 0, l:col - 1), strchars(strpart(getline('.'), 0, l:col - 1)) - 1) =~# s:between
    let s:word = l:whole || l:auto ? {} : s:Back(l:line, l:col)
    if empty(s:word)
      " an abbreviation after a bracket or a quotation mark: the word begins with that
      let l:from = l:auto ? l:col - len(matchstr(strpart(getline('.'), 0, l:col - 1), '\%(' . s:between . '\@!.\)\+$')) : l:col
      let s:word = {'buf': bufnr('%'), 'line': l:line, 'from': l:from, 'end': l:col, 'auto': 0, 'typed': l:whole && !(l:again && l:auto), 'was': ['', 0], 'wrote': ''}
    endif
    let l:w = s:word
  elseif l:auto && l:col < l:w.end
    let l:w.typed = 0
  elseif !l:auto && !l:w.typed && l:w.wrote !=# '' && l:col < l:w.end
    " what the abbreviation wrote is being changed by hand
    let l:w.typed = 1
    let l:w.was = [l:w.wrote, 0]
  endif
  " one may be waiting while Vim looks whether a map begins there
  let l:w.wrote = !l:auto ? l:w.wrote : l:w.auto ? l:w.wrote . v:char : v:char
  let l:w.auto = l:auto ? l:w.auto + 1 : 0
  if l:w.auto > 1
    let l:w.typed = 0
  endif
  let l:w.end = l:col + len(v:char)
endfunction

" The word in front of the cursor, if it was ended on this line before, to go on with it; or {}
function! s:Back(line, col) abort
  if s:ended.buf != bufnr('%') || s:ended.line != a:line
    return {}
  endif
  let l:head = matchstr(strpart(getline('.'), 0, a:col - 1), '\%(' . s:between . '\@!.\)\+$')
  let l:was = get(s:ended.at, a:col - len(l:head), [])
  return l:head ==# '' || empty(l:was) || stridx(l:was[0], l:head) != 0 ? {}
        \ : {'buf': bufnr('%'), 'line': a:line, 'from': a:col - len(l:head), 'end': a:col, 'auto': 0, 'typed': 1, 'was': l:was, 'wrote': ''}
endfunction

function! s:Bare(text) abort
  return substitute(a:text, '^[[:punct:]“”‘’]\+\|[[:punct:]“”‘’…]\+$', '', 'g')
endfunction

" The word is read from the note, as corrected, up to a column when it ends in front of other text
function! s:WordEnd(...) abort
  let l:w = s:word
  let s:word = {}
  if empty(l:w) || l:w.buf != bufnr('%')
    return
  endif
  let l:text = matchstr(strpart(getline(l:w.line), l:w.from - 1, a:0 ? max([0, a:1 - l:w.from]) : 99999), '^\%(' . s:between . '\@!.\)\+')
  if s:ended.buf != l:w.buf || s:ended.line != l:w.line
    let s:ended = {'buf': l:w.buf, 'line': l:w.line, 'at': {}}
  endif
  let l:same = l:w.was[0] !=# '' && s:Bare(l:text) ==# s:Bare(l:w.was[0])
  let l:count = l:w.typed && !l:same && strchars(l:text) > 1
  let s:ended.at[l:w.from] = [l:text, l:same ? l:w.was[1] : l:count]
  if l:count
    if l:w.was[1] && get(s:words, l:w.was[0], 0)
      let s:words[l:w.was[0]] -= 1
    endif
    let s:words[l:text] = get(s:words, l:text, 0) + 1
    let l:word = s:abbrevs.ready && s:hints ? s:Known(s:abbrevs.short, l:text) : ''
    if l:word !=# ''
      " not from here: no window may be opened while a character is on its way in
      call timer_start(0, function('s:Hint', [s:abbrevs.short[l:word], l:w.buf, l:w.line, l:w.from + stridx(l:text, l:word)]))
    endif
  endif
endfunction

" The abbreviation, right under the word, or above it on the last line of the window. Also in the preview
let s:hints = !filereadable(s:NotesDir() . '/.abbrevs-off')
let s:hint = 0
function! s:Hint(short, buf, line, col, timer) abort
  if a:buf != bufnr('%')
    return
  endif
  if s:Running() && !s:IsStudy()
    " the preview must have the word before its abbreviation can go under it
    call timer_stop(s:timer)
    call s:Flush(0)
    call s:Send({'hint': {'short': a:short, 'line': a:line, 'column': strchars(strpart(getline(a:line), 0, a:col - 1))}})
  endif
  if !exists('*popup_create')
    return
  endif
  let l:at = screenpos(win_getid(), a:line, a:col)
  if !l:at.row
    return
  endif
  call popup_close(s:hint)
  highlight default JotAbbrev cterm=bold ctermfg=16 ctermbg=208 gui=bold guifg=#1c1c1c guibg=#e8893a
  let l:under = l:at.row < win_screenpos(0)[0] + winheight(0) - 1
  let s:hint = popup_create(' ' . a:short . ' ', {'line': l:at.row + (l:under ? 1 : -1), 'col': l:at.col, 'highlight': 'JotAbbrev', 'time': 1800, 'zindex': 40, 'wrap': 0})
endfunction

" short: {word: its shortest abbreviation}, for single words that it makes shorter. The file can have
" many thousands of lines, so while someone may be typing it is read a few hundred at a time
let s:abbrevs = {'time': -2, 'ready': 0, 'lines': [], 'all': {}, 'items': [], 'short': {}}
function! s:AbbrevFile() abort
  return empty($JOT_ABBREV) ? expand('~/.abbrev.vim') : $JOT_ABBREV
endfunction

function! s:OpenAbbrevs() abort
  let l:file = s:AbbrevFile()
  let s:abbrevs = {'time': getftime(l:file), 'ready': 0, 'lines': filereadable(l:file) ? readfile(l:file) : [], 'all': {}, 'items': [], 'short': {}}
endfunction

function! s:ReadAbbrevs(count) abort
  let l:a = s:abbrevs
  if !empty(l:a.lines)
    for l:line in remove(l:a.lines, 0, min([a:count, len(l:a.lines)]) - 1)
      let l:p = split(l:line)
      " a later line for the same abbreviation wins, as in Vim
      if len(l:p) > 2 && l:p[0] =~# '^i\=\%(nore\)\=ab\a*$'
        let l:a.all[l:p[1]] = len(l:p) == 3 ? l:p[2] : ''
      endif
    endfor
    let l:a.items = empty(l:a.lines) ? items(l:a.all) : []
  elseif !empty(l:a.items)
    for [l:short, l:word] in remove(l:a.items, 0, min([a:count, len(l:a.items)]) - 1)
      let l:n = strchars(l:short)
      if l:n < strchars(l:word) && (!has_key(l:a.short, l:word) || l:n < strchars(l:a.short[l:word]) || (l:n == strchars(l:a.short[l:word]) && l:short <# l:a.short[l:word]))
        let l:a.short[l:word] = l:short
      endif
    endfor
  endif
  let l:a.ready = empty(l:a.lines) && empty(l:a.items)
endfunction

function! s:AbbrevsLater(timer) abort
  if s:abbrevs.time == -2
    call s:OpenAbbrevs()
  endif
  call s:ReadAbbrevs(600)
  if s:abbrevs.ready
    call timer_stop(a:timer)
  endif
endfunction

" All of them now, read again if the file has changed
function! s:Shorter() abort
  if s:abbrevs.time != getftime(s:AbbrevFile())
    call s:OpenAbbrevs()
  endif
  while !s:abbrevs.ready
    call s:ReadAbbrevs(100000)
  endwhile
  return s:abbrevs.short
endfunction

" The word in a text that has an abbreviation: without the punctuation around it, else as it is; or none
function! s:Known(shorter, text) abort
  let l:bare = s:Bare(a:text)
  return has_key(a:shorter, l:bare) ? l:bare : has_key(a:shorter, a:text) ? a:text : ''
endfunction

function! s:TypedOut(shorter) abort
  let l:out = {}
  for [l:text, l:n] in items(s:words)
    let l:word = s:Known(a:shorter, l:text)
    if l:word !=# '' && l:n
      let l:out[l:word] = get(l:out, l:word, 0) + l:n
    endif
  endfor
  return l:out
endfunction

function! s:ReadWords(file) abort
  try
    let l:got = json_decode(join(readfile(a:file), ''))
    return type(l:got.words) == v:t_dict && type(l:got.since) == v:t_number ? l:got : {}
  catch
    return {}
  endtry
endfunction

function! s:SaveWords(shorter) abort
  let l:new = s:TypedOut(a:shorter)
  let s:words = {}
  if empty(l:new)
    return
  endif
  let l:file = s:NotesDir() . '/.typed-out-' . s:Mac()
  let l:all = extend({'since': localtime(), 'words': {}}, s:ReadWords(l:file))
  for [l:word, l:n] in items(l:new)
    let s:skill.missed += l:n
    let l:all.words[l:word] = get(l:all.words, l:word, 0) + l:n
  endfor
  try
    call writefile([json_encode(l:all)], l:file)
  catch
    call s:Warn('words typed out not saved: ' . v:exception)
  endtry
endfunction

function! s:EndWords() abort
  call s:WordEnd()
  if !empty(s:words)
    call s:SaveWords(s:Shorter())
  endif
endfunction

" Since when, and the words typed out, on all Macs: [time, [{word, short, n, keys}]]
function! s:Missed(shorter) abort
  let [l:since, l:words] = [localtime(), {}]
  for l:file in glob(s:NotesDir() . '/.typed-out-*', 1, 1)
    let l:got = l:file =~# 'sync-conflict' ? {} : s:ReadWords(l:file)
    if !empty(l:got)
      let l:since = min([l:since, l:got.since])
      for [l:word, l:n] in items(l:got.words)
        let l:words[l:word] = get(l:words, l:word, 0) + l:n
      endfor
    endif
  endfor
  " one that has lost its abbreviation since is left out
  return [l:since, map(filter(items(l:words), 'has_key(a:shorter, v:val[0])'),
        \ '{"word": v:val[0], "short": a:shorter[v:val[0]], "n": v:val[1], "keys": v:val[1] * (strchars(v:val[0]) - strchars(a:shorter[v:val[0]]))}')]
endfunction

" gw: an abbreviation for the word at the cursor, or the selection. It works at once and goes to the end of the
" abbreviation file; with no answer, the word goes to abbrevs.md in the notes folder, and gw on it there asks again.
function! s:Chosen() abort
  let l:text = trim(substitute(join(getregion(getpos('v'), getpos('.'), {'type': mode()}), ' '), '\s\+', ' ', 'g'))
  execute "normal! \<Esc>"
  return l:text
endfunction

function! s:WordsFile() abort
  return s:NotesDir() . '/abbrevs.md'
endfunction

function! s:NewAbbrev(text) abort
  let l:word = a:text
  if l:word ==# '' && resolve(expand('%:p')) ==# resolve(s:WordsFile())
    let l:word = trim(matchstr(getline('.'), '^\s*-\s\+\zs.*'))
  elseif l:word ==# ''
    let l:word = s:Bare(substitute(expand('<cWORD>'), s:mark, '', 'g'))
  endif
  if l:word !~# '\S'
    call s:Warn('no word here')
    return
  endif
  let l:short = get(s:Shorter(), l:word, '')
  if l:short !=# ''
    call s:WordList(l:word, 0)
    echo 'jot: "' . l:short . '" already writes "' . l:word . '"'
    return
  endif
  let l:short = trim(inputdialog('Abbreviation for "' . l:word . '" (Enter alone: later): ', '', "\<Esc>"))
  redraw
  if l:short ==# "\<Esc>"
    return
  endif
  let l:wrong = l:short =~# '[[:space:]|]' ? 'an abbreviation has no spaces' : has_key(s:abbrevs.all, l:short) ? '"' . l:short . '" already writes ' . (s:abbrevs.all[l:short] ==# '' ? 'something else' : '"' . s:abbrevs.all[l:short] . '"') : ''
  if l:short !=# '' && l:wrong ==# ''
    let l:line = 'iabbrev ' . l:short . ' ' . substitute(substitute(l:word, '<', '<lt>', 'g'), '|', '<Bar>', 'g')
    try
      execute l:line
      let l:file = resolve(s:AbbrevFile())
      " a last line without an end would swallow this one
      let l:open = getfsize(l:file) > 0 && readblob(l:file, -1) != 0z0A
      if writefile((l:open ? [''] : []) + [l:line], l:file, 'a') != 0
        throw 'could not write ' . l:file
      endif
      let s:abbrevs.all[l:short] = l:word
      if l:word !~# '\s' && strchars(l:short) < strchars(l:word)
        let s:abbrevs.short[l:word] = l:short
      endif
      let s:abbrevs.time = getftime(s:AbbrevFile())
      call s:WordList(l:word, 0)
      echo 'jot: "' . l:short . '" writes "' . l:word . '" from now on'
      return
    catch
      let l:wrong = substitute(v:exception, '^Vim[^:]*:', '', '')
    endtry
  endif
  let l:new = s:WordList(l:word, 1)
  if l:wrong !=# ''
    call s:Warn(l:wrong . '; "' . l:word . '" is on the list, :abbrevs list')
  else
    echo 'jot: "' . l:word . '" is ' . (l:new ? '' : 'already ') . 'on the list for later, :abbrevs list'
  endif
endfunction

" Puts a word on the list, or takes it off; whether that changed anything
function! s:WordList(word, on) abort
  let l:file = s:WordsFile()
  let l:here = resolve(expand('%:p')) ==# resolve(l:file)
  let l:lines = l:here ? getline(1, '$') : filereadable(l:file) ? readfile(l:file) : []
  let l:at = index(map(copy(l:lines), 'trim(matchstr(v:val, ''^\s*-\s\+\zs.*''))'), a:word)
  if (l:at >= 0) == a:on
    return 0
  elseif l:here
    " never a:on: a word there is on it
    if a:on
      call append(line('$'), '- ' . a:word)
    else
      call deletebufline('%', l:at + 1)
    endif
    call s:Autosave(0)
    return 1
  endif
  if a:on
    let l:lines = (empty(l:lines) ? ['# Words to abbreviate', ''] : l:lines) + ['- ' . a:word]
  else
    call remove(l:lines, l:at)
  endif
  call mkdir(s:NotesDir(), 'p')
  call writefile(l:lines, l:file)
  return 1
endfunction

function! s:Abbrevs(word) abort
  if a:word ==# 'list'
    if filereadable(s:WordsFile())
      call s:EditNote(s:WordsFile())
      echo 'jot: gw on a word gives it an abbreviation and takes it off'
    else
      call s:Warn('no words on the list; gw on a word puts it there')
    endif
    return
  endif
  if a:word ==# 'off' || a:word ==# 'on'
    let s:hints = a:word ==# 'on'
    if s:hints
      call delete(s:NotesDir() . '/.abbrevs-off')
    else
      call writefile([], s:NotesDir() . '/.abbrevs-off')
    endif
    echo 'jot: abbreviations are ' . (s:hints ? '' : 'not ') . 'shown under words typed out'
    return
  endif
  call s:WordEnd()
  let l:shorter = s:Shorter()
  if empty(l:shorter)
    call s:Warn('no abbreviations in ' . (empty($JOT_ABBREV) ? '~/.abbrev.vim' : $JOT_ABBREV))
    return
  endif
  call s:SaveWords(l:shorter)
  let [l:since, l:rows] = s:Missed(l:shorter)
  call sort(l:rows, {a, b -> a.n != b.n ? b.n - a.n : a.keys != b.keys ? b.keys - a.keys : a.word ># b.word ? 1 : -1})
  if empty(l:rows)
    let l:out = [s:typing ? 'No words typed out that have an abbreviation yet.' : 'Typing data is off; :typing on starts it.']
  else
    let l:sum = 0
    for l:r in l:rows
      let l:sum += l:r.keys
    endfor
    let l:out = ['TYPED OUT since ' . strftime('%-m/%-d/%Y', l:since) . '   ' . l:sum . ' keys more than their abbreviations', '  ' . s:Pad('Word', 24) . s:Pad('Type', 12) . s:Pad('Times', 8) . 'Keys']
          \ + map(l:rows, '"  " . s:Pad(v:val.word, 24) . s:Pad(v:val.short, 12) . s:Pad(v:val.n, 8) . v:val.keys')
  endif
  call s:ShowText(l:out, ' abbreviations · :abbrevs off hides them while typing · Esc ')
endfunction

command! -nargs=? JotAbbrevs call s:Abbrevs(<q-args>)
cnoreabbrev <expr> abbrevs getcmdtype() ==# ':' && getcmdline() ==# 'abbrevs' ? 'JotAbbrevs' : 'abbrevs'

" ── which shortcuts are used ─────────────────────────────────────────────
" Counted in memory, and added to .keys-used in the notes folder at the end. g? colors those not
" used yet, and :unused lists them all. The names are those in s:help.
let s:shortcuts = [
      \ ['gd', 'date and time at the top'], ['gs', 'speaker'], ['gS', 'new speaker from here'], ['gh', 'hymns'], ['gR', 'scripture reading'],
      \ ['gn', 'note on this word'], ['go', 'study session'], ['ga', 'ask about this point'], ['gA', 'study note on this point'],
      \ ['K', 'verses and footnotes'], ['gb', 'this point''s verses in the preview'], ['gB', 'all verses in the preview'],
      \ ['gO', 'only the outline in the preview'], ['gC', 'outline beside the preview'], ['gp', 'go to a point: gpII.B.3'],
      \ ['gz', 'text size and margins of the preview'], ['gV', 'this verse in bvim'], ['gw', 'abbreviation for this word'],
      \ [']]', 'next point'], ['[[', 'previous point'], ['zn', 'fold this point''s notes'], ['zN', 'fold all notes'], ['zM', 'fold all'], ['zR', 'open all'],
      \ ['Q', 'find a quote'], ['gQ', 'insert the copied quote'], ['gf', 'quotes to find later'], ['gl', 'your notes'], ['gr', 'notes with this verse'], ['gx', 'open the link'], ['gP', 'insert a PDF or a picture'],
      \ ['gy', 'share'], ['g?', 'the keys'],
      \ ['Enter', 'next point, while typing'], ['Tab', 'point down a level, while typing'], ['Shift-Tab', 'point up a level, while typing'],
      \ ['Ctrl-J', 'start a new point'], ['Ctrl-D', 'paragraph at the left margin, while typing'], ['Ctrl-L', 'verses'],
      \ ['Ctrl-F', 'note on the word just typed'], ['Ctrl-Q', 'find a quote, while typing'], ['Ctrl-T', 'date and time, while typing'], ['Ctrl-A', 'ask, or where it is answered, while typing']]
let s:used = {}

function! s:Used(name, value) abort
  let s:used[a:name] = get(s:used, a:name, 0) + 1
  if s:typing
    let s:skill.keys[a:name] = get(s:skill.keys, a:name, 0) + 1
  endif
  return a:value
endfunction

" Every map of this buffer that is in the list also counts
function! s:CountKeys() abort
  let l:used = expand('<SID>') . 'Used('
  for [l:name, l:about] in s:shortcuts
    let l:key = get({'Enter': '<CR>', 'Shift-Tab': '<S-Tab>', 'Tab': '<Tab>'}, l:name, substitute(l:name, '^Ctrl-\(.\)$', '<C-\1>', ''))
    for l:mode in ['n', 'i']
      let l:map = maparg(l:key, l:mode, 0, 1)
      if empty(l:map) || !l:map.buffer || l:map.rhs =~# 'Used('
        continue
      endif
      if l:map.expr
        let l:map.rhs = l:used . string(l:name) . ', ' . l:map.rhs . ')'
      elseif l:map.rhs =~# '<Cmd>call '
        let l:map.rhs = substitute(l:map.rhs, '<Cmd>call ', {-> '<Cmd>call ' . l:used . string(l:name) . ', 0) | call '}, '')
      else
        " the normal Ctrl-J types the one that counts
        continue
      endif
      call mapset(l:mode, 0, l:map)
    endfor
  endfor
endfunction

function! s:UsedFile() abort
  return s:NotesDir() . '/.keys-used'
endfunction

" {since: epoch seconds, keys: {name: times}}, this session included
function! s:AllUsed() abort
  let l:all = {'since': localtime(), 'keys': {}}
  try
    call extend(l:all, json_decode(join(readfile(s:UsedFile()), '')))
  catch
  endtry
  for [l:name, l:n] in items(s:used)
    let l:all.keys[l:name] = get(l:all.keys, l:name, 0) + l:n
  endfor
  return l:all
endfunction

function! s:SaveUsed() abort
  if get(g:, 'jot_notes', 0) && (!empty(s:used) || !filereadable(s:UsedFile()))
    try
      call writefile([json_encode(s:AllUsed())], s:UsedFile())
      let s:used = {}
    catch
    endtry
  endif
endfunction

function! s:Unused() abort
  let l:all = s:AllUsed()
  let l:never = filter(copy(s:shortcuts), '!get(l:all.keys, v:val[0], 0)')
  let l:rest = sort(filter(copy(s:shortcuts), 'get(l:all.keys, v:val[0], 0)'), {a, b -> l:all.keys[a[0]] - l:all.keys[b[0]]})
  let l:out = ['NOT USED since ' . strftime('%-m/%-d/%Y', l:all.since) . (empty(l:never) ? ': none' : '')] + map(l:never, '"  " . s:Pad(v:val[0], 12) . v:val[1]')
  if !empty(l:rest)
    let l:out += ['', 'USED, the least first'] + map(l:rest, '"  " . s:Pad(v:val[0], 12) . s:Pad(l:all.keys[v:val[0]] . "×", 9) . v:val[1]')
  endif
  call s:ShowText(l:out, ' shortcuts · j k scroll · Esc ')
endfunction

command! JotUnused call s:Unused()
cnoreabbrev <expr> unused getcmdtype() ==# ':' && getcmdline() ==# 'unused' ? 'JotUnused' : 'unused'

" ── the reminder line ────────────────────────────────────────────────────
" One line of keys at the bottom, for the mode you are in. :keys turns it off and on.
function! s:KeysOff() abort
  return s:NotesDir() . '/.keys-off'
endfunction

function! JotKeys() abort
  if s:IsStudy()
    return mode() =~# '^[iR]'
          \ ? ' ^J next question  ^A answered at…  ^L verse  Enter new line  Esc done'
          \ : ' g? keys  go to the outline  ga answered at…  gA study note  ^J question  gy share'
  endif
  return mode() =~# '^[iR]'
        \ ? ' Enter next point  Tab deeper  ^L verse  ^F note  ^T time  ^Q quote  Esc done'
        \ : ' g? keys  ' . (s:to_find ? 'gf ' . s:to_find . ' to find  ' : '') . 'gd date  gs speaker  gh hymn  gn note  K verse  Q quote  gl notes'
endfunction

let s:laststatus = &laststatus
function! s:ShowKeys() abort
  if get(g:, 'jot_notes', 0) && !filereadable(s:KeysOff())
    set laststatus=2
    setlocal statusline=%{JotKeys()}%<
  endif
endfunction

function! s:ToggleKeys() abort
  if filereadable(s:KeysOff())
    call delete(s:KeysOff())
    call s:ShowKeys()
  else
    call writefile([], s:KeysOff())
    let &laststatus = s:laststatus
    setlocal statusline<
  endif
endfunction

function! s:NotesKey(id, key) abort
  if a:key =~# '^[/nrmdhtlxHsS]$'
    let s:pick.do = a:key
    call popup_close(a:id, 1)
    return 1
  endif
  if a:key ==# ' '
    " ticks this note and goes on to the next
    let s:pick.items[s:pick.at].on = !s:pick.items[s:pick.at].on
    let s:pick.ticked = len(filter(copy(s:pick.items), 'v:val.on'))
    let l:title = s:pick.ticked ? s:pick.ticked . ' ticked · d delete ' . (s:pick.ticked == 1 ? 'it' : 'them') . ' · Space tick or untick · Esc' : s:pick.title
    call popup_setoptions(a:id, {'title': ' ' . l:title . ' '})
    return s:PickKey(a:id, 'j')
  endif
  return a:key =~# '^[1-9]$' ? 1 : s:PickKey(a:id, a:key)
endfunction

function! s:NotesDone(id, result) abort
  let l:pick = s:pick
  let s:pick = {}
  call popup_close(l:pick.detail)
  if a:result == 1
    " ask questions only once the list is off the screen
    let l:ticked = filter(copy(l:pick.items), 'v:val.on')
    if l:pick.do ==# 'd' && !empty(l:ticked)
      call timer_start(0, {-> s:DeleteTicked(l:ticked, l:pick.words)})
    else
      call timer_start(0, {-> s:NotesDo(l:pick.do, l:pick.items[l:pick.at], l:pick.words)})
    endif
  elseif get(g:, 'jot_list', 0) && bufname('%') ==# '' && !&modified
    " `jot ls`, nothing chosen
    quit
  endif
endfunction

function! s:NotesDo(do, item, words) abort
  let l:path = a:item.path
  if a:do =~# '[rm]' && s:Exists(s:MessageOf(l:path))
    " a study note goes by its message note's name, and moves with it
    let l:path = s:MessageOf(l:path)
  endif
  let l:name = fnamemodify(l:path, ':t:r')
  if a:do ==# 'open'
    execute 'hide edit' fnameescape(l:path)
    if a:item.line
      call cursor(a:item.line, 1)
    endif
    return
  elseif a:do ==# 'h'
    call s:History(l:path)
    return
  elseif a:do ==# 't'
    call s:Trash()
    return
  elseif a:do ==# 'H'
    call s:Notes(a:words =~? s:only_hidden ? '' : 'is:hidden')
    return
  elseif a:do =~# '[sS]'
    call s:NextSort(a:do ==# 'S')
    call s:Notes(a:words)
    return
  elseif a:do ==# 'x'
    call s:HideNote(l:path)
    call s:Notes(a:words)
    return
  elseif a:do ==# 'l'
    if s:LockedFile(l:path)
      call s:FreeNote(l:path)
    else
      call s:LockNote(l:path)
    endif
    call s:Notes(a:words)
    return
  elseif a:do ==# '/'
    let l:words = input('Find notes with: ', '')
    redraw
    call s:Notes(l:words)
    return
  elseif a:do ==# 'n'
    let l:new = trim(input('Name for the new note, or folder/name (Enter for the date and time): '))
    redraw
    let l:in = join(filter(map(split(matchstr(l:new, '.*/'), '/'), 'substitute(trim(v:val), "^\\.\\+", "", "")'), 'v:val !=# ""'), '/')
    let l:new = s:CleanName(matchstr(l:new, '[^/]*$'))
    let l:dir = s:NotesDir() . (l:in ==# '' ? '' : '/' . l:in)
    call mkdir(l:dir, 'p')
    let l:new = l:dir . '/' . (l:new ==# '' ? strftime('%Y-%m-%d-%H%M%S') : l:new) . '.md'
    execute 'hide edit' fnameescape(l:new)
    return
  endif

  let l:busy = s:Busy(l:path)
  if l:busy !=# ''
    call s:Warn('that note ' . l:busy)
  elseif a:do ==# 'r'
    let l:new = s:CleanName(input('New name for "' . strcharpart(a:item.text[0], 0, 40) . '": '))
    redraw
    if l:new !=# ''
      call s:MoveNote(l:path, fnamemodify(l:path, ':h') . '/' . l:new . '.md')
    endif
  elseif a:do ==# 'm'
    let l:to = trim(input('Move to folder (Tab lists them, new is fine, . for the top): ', '', 'customlist,JotFolders'))
    redraw
    if l:to =~# '\(^\|/\)\.\.\(/\|$\)'
      call s:Warn('only folders inside ' . s:NotesDir())
    elseif l:to !=# ''
      let l:to = substitute(l:to, '^[./]\+\|/\+$', '', 'g')
      call s:MoveNote(l:path, s:NotesDir() . (l:to ==# '' ? '' : '/' . l:to) . '/' . l:name . '.md')
    endif
  elseif a:do ==# 'd'
    let l:yes = input('Delete "' . strcharpart(a:item.text[0], 0, 50) . '"? It stays in the trash for a while. (y/n) ')
    redraw
    if l:yes =~? '^y'
      call s:DeleteNote(l:path)
    endif
  endif
  call s:Notes(a:words)
endfunction

" Why a note can't be moved or deleted now, or ''
function! s:Busy(path) abort
  if !bufloaded(a:path) && filereadable(fnamemodify(a:path, ':h') . '/.' . fnamemodify(a:path, ':t') . '.swp')
    return 'is open in another Vim; close it there first'
  endif
  return bufloaded(a:path) && getbufvar(a:path, '&modified') ? 'has unsaved changes' : ''
endfunction

" d in the notes list, with notes ticked
function! s:DeleteTicked(items, words) abort
  let l:n = len(a:items)
  let l:names = join(map(copy(a:items[:2]), 'strcharpart(v:val.text[0], 0, 24)'), ', ') . (l:n > 3 ? ', …' : '')
  let l:yes = input((l:n == 1 ? 'Delete ' . l:names . '? It stays' : 'Delete ' . l:n . ' notes (' . l:names . ')? They stay') . ' in the trash for a while. (y/n) ')
  redraw
  let l:kept = []
  " message notes first: each takes its study note along, so that they come back together
  let l:Study = {i -> s:MessageOf(i.path) !=# i.path}
  for l:i in l:yes =~? '^y' ? sort(copy(a:items), {a, b -> l:Study(a) - l:Study(b)}) : []
    if s:Exists(l:i.path) && (s:Busy(l:i.path) !=# '' || !s:DeleteNote(l:i.path))
      call add(l:kept, strcharpart(l:i.text[0], 0, 24))
    endif
  endfor
  call s:Notes(a:words)
  if !empty(l:kept)
    call s:Warn('not deleted (open in another Vim, or unsaved): ' . join(l:kept, ', '))
  endif
endfunction

function! s:CleanName(name) abort
  return substitute(substitute(trim(a:name), '\c\.md$', '', ''), '[/:]', '-', 'g')
endfunction

function! JotFolders(lead, line, pos) abort
  let l:dirs = filter(globpath(escape(s:NotesDir(), ',\ '), '**', 1, 1), 'isdirectory(v:val)')
  return filter(map(l:dirs, 'v:val[len(s:NotesDir()) + 1:]'), 'v:val !=# "" && stridx(tolower(v:val), tolower(a:lead)) >= 0')
endfunction

function! s:Commit() abort
  if get(g:, 'jot_notes', 0)
    call system(shellescape(s:root . '/bin/backup') . ' history')
  endif
endfunction

function! s:MoveNote(from, to) abort
  if a:from ==# a:to
    return
  elseif !empty(getftype(a:to)) && a:from !=? a:to
    call s:Warn('there is already a ' . fnamemodify(a:to, ':t:r') . ' there')
    return
  endif
  call mkdir(fnamemodify(a:to, ':h'), 'p')
  let l:here = bufnr('%') == bufnr(a:from)
  " a version before and after, so the history follows the new name
  call s:Commit()
  if rename(a:from, a:to) != 0
    call s:Warn('could not move the note')
    return
  endif
  call s:Commit()
  call s:TypingMoved(a:from, a:to)
  call s:OpenedLine([localtime(), s:InNotes(a:to), s:InNotes(a:from)])
  if filereadable(undofile(a:from))
    call rename(undofile(a:from), undofile(a:to))
  endif
  if l:here
    " the open buffer follows the file
    execute 'silent keepalt file' fnameescape(a:to)
    silent write!
  elseif bufexists(a:from)
    execute 'bwipeout' bufnr(a:from)
  endif
  if s:MessageOf(a:from) ==# a:from && filereadable(s:StudyOf(a:from))
    call s:MoveNote(s:StudyOf(a:from), s:StudyOf(a:to))
  endif
endfunction

" The note, with its study note, goes to jot's own trash; see trash.mjs
function! s:DeleteNote(path) abort
  let l:with = s:MessageOf(a:path) ==# a:path ? [a:path, s:StudyOf(a:path)] : [a:path]
  for l:file in l:with
    if s:Buf(l:file) && getbufvar(s:Buf(l:file), '&modified')
      call s:Warn('its study note has unsaved changes')
      return 0
    endif
  endfor
  call s:Commit()
  let l:out = s:TrashDo('put ' . shellescape(a:path))
  if type(l:out) == v:t_string
    for l:file in l:with
      if bufexists(l:file)
        " drop the buffer too, or autosave would bring the file back
        execute 'bwipeout!' bufnr(l:file)
      endif
    endfor
    let s:unsaved = 1
  endif
  return type(l:out) == v:t_string
endfunction

" What trash.mjs prints, or 0 after an error
function! s:TrashDo(args) abort
  let l:out = system('JOT_NOTES=' . shellescape(s:NotesDir()) . ' node ' . shellescape(s:root . '/trash.mjs') . ' ' . a:args)
  if v:shell_error
    call s:Warn(trim(l:out))
    return 0
  endif
  return trim(l:out)
endfunction

" t in the notes list
function! s:Trash() abort
  let l:out = s:TrashDo('list')
  if type(l:out) != v:t_string
    return
  endif
  let l:items = []
  for l:t in json_decode(l:out)
    let l:lines = s:Peek(split(l:t.text, "\n", 1))
    let l:folder = fnamemodify(l:t.path, ':h')
    call add(l:items, {'on': 0, 'note': 0, 'out': [], 'id': l:t.id,
          \ 'label': printf('%2d %s left  ', l:t.left, l:t.left == 1 ? 'day ' : 'days') . (l:folder ==# '.' ? '' : l:folder . '/ '),
          \ 'text': [s:Title(l:t.path, l:lines) . (l:t.study ? '  + study' : ''), ''] + l:lines[:200]})
  endfor
  if empty(l:items)
    redraw
    echo 'jot: the trash is empty'
    return
  endif
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  call s:ShowPicker(l:items, 0, 'Trash · Enter bring back · D delete for good now · E empty the trash · Esc', '')
  if !empty(s:pick)
    let s:pick.do = 'restore'
    call popup_setoptions(s:pick.list, {'filter': function('s:TrashKey'), 'callback': function('s:TrashDone')})
  endif
endfunction

function! s:TrashKey(id, key) abort
  if a:key ==# 'D' || a:key ==# 'E'
    let s:pick.do = a:key
    call popup_close(a:id, 1)
    return 1
  endif
  return a:key =~# '^[1-9 ]$' ? 1 : s:PickKey(a:id, a:key)
endfunction

function! s:TrashDone(id, result) abort
  let l:pick = s:pick
  let s:pick = {}
  call popup_close(l:pick.detail)
  if a:result == 1
    call timer_start(0, {-> s:TrashAct(l:pick.do, l:pick.items, l:pick.at)})
  endif
endfunction

function! s:TrashAct(do, items, at) abort
  if a:do ==# 'restore'
    let l:path = s:TrashDo('restore ' . a:items[a:at].id)
    if type(l:path) == v:t_string && l:path !=# ''
      let s:unsaved = 1
      execute 'hide edit' fnameescape(s:NotesDir() . '/' . l:path)
      redraw
      echo 'jot: brought back ' . l:path
    endif
    return
  endif
  let l:gone = a:do ==# 'E' ? a:items : [a:items[a:at]]
  let l:yes = input((a:do ==# 'E' ? 'Delete all ' . len(l:gone) . ' for good' : 'Delete "' . strcharpart(l:gone[0].text[0], 0, 45) . '" for good') . '? This cannot be undone. (y/n) ')
  redraw
  if l:yes =~? '^y'
    call s:TrashDo('remove ' . join(map(copy(l:gone), 'v:val.id')))
  endif
  call s:Trash()
endfunction

command! JotTrash call s:Trash()

" Themes go to the Mac's Trash
function! s:TrashNote(path) abort
  if !executable('/usr/bin/trash')
    call s:Warn('no trash command on this Mac; delete it in Finder')
    return
  endif
  let l:files = [a:path] + filter([undofile(a:path)], 'filereadable(v:val)')
  let l:out = system('/usr/bin/trash ' . join(map(l:files, 'shellescape(v:val)')))
  if v:shell_error
    call s:Warn('not deleted: ' . trim(l:out))
  elseif bufexists(a:path)
    " drop the buffer too, or autosave would bring the file back
    execute 'bwipeout!' bufnr(a:path)
  endif
endfunction

command! JotKeys call s:ToggleKeys()
cnoreabbrev <expr> keys getcmdtype() ==# ':' && getcmdline() ==# 'keys' ? 'JotKeys' : 'keys'
command! -nargs=* JotNotes call s:Notes(<q-args>)

" ── themes ───────────────────────────────────────────────────────────────
" A theme of your own is a text file, .themes/NAME.theme in the notes folder: a name, two or
" more spaces, a value. The preview follows it as you type. .theme holds the one in use.
let s:builtin = ['dark', 'black', 'light', 'sepia']
let s:colors = [
      \ ['background', '--bg', 'the page'],
      \ ['text', '--fg', 'anything not listed below'],
      \ ['title', '--title', '# headings'],
      \ ['main points', '--main', 'I. II. III.'],
      \ ['points', '--point', 'A. 1. a. and below'],
      \ ['notes', '--note', 'your notes under a point'],
      \ ['speaker', '--speaker', 'Speaker: lines'],
      \ ['verses', '--ref', 'verse references'],
      \ ['quotes', '--quote', '> quotes and inserted verses'],
      \ ['study', '--study', 'study labels and the bar beside them'],
      \ ['study text', '--study-fg', 'study questions and answers'],
      \ ['marks', '--accent', 'note numbers and the current line'],
      \ ['faded', '--dim', 'small print'],
      \ ['lines', '--faint', 'rules, borders'],
      \ ['boxes', '--panel', 'the verse popup']]
let s:sizes = [
      \ ['font', 'any font on this Mac'],
      \ ['size', 'in pixels'],
      \ ['width', 'characters across'],
      \ ['margin', 'minimum side margin in pixels'],
      \ ['spacing', 'between lines, 1.6 = normal']]

function! s:ThemeFile(name) abort
  return s:NotesDir() . '/.themes/' . a:name . '.theme'
endfunction

function! s:MyThemes() abort
  return sort(map(globpath(escape(s:NotesDir(), ',\ '), '.themes/*.theme', 1, 1), 'fnamemodify(v:val, ":t:r")'))
endfunction

" The theme in use
function! s:Theme() abort
  let l:file = s:NotesDir() . '/.theme'
  let l:all = s:builtin + s:MyThemes()
  for l:name in (filereadable(l:file) ? readfile(l:file, '', 1) : []) + [get(g:, 'jot_theme', '')]
    if index(l:all, l:name) >= 0
      return l:name
    endif
  endfor
  return 'dark'
endfunction

" All values of a built-in theme, from the stylesheet itself
function! s:Builtin(name) abort
  let l:css = join(readfile(s:root . '/src/style.css', '', 40), ' ')
  let l:vars = {}
  for l:rule in [':root', "\\[data-theme='" . a:name . "'\\]"]
    let l:body = matchstr(l:css, l:rule . '\s*{\zs[^}]*')
    call substitute(l:body, '\(--[a-z-]\+\):\s*\([^;]*\);', '\=len(extend(l:vars, {submatch(1): submatch(2)}))', 'g')
  endfor
  let l:mix = map(range(3), {_, i -> float2nr(round(0.82 * s:Rgb(l:vars['--fg'])[i] + 0.18 * s:Rgb(l:vars['--dim'])[i]))})
  call extend(l:vars, {'--title': l:vars['--fg'], '--main': l:vars['--accent'], '--point': l:vars['--fg'], '--speaker': l:vars['--fg'],
        \ '--note': call('printf', ['#%02x%02x%02x'] + l:mix)})
  let l:out = {'based on': a:name, 'font': get(g:, 'jot_font', 'Iowan Old Style'), 'size': get(g:, 'jot_size', 20),
        \ 'width': get(g:, 'jot_width', 70), 'margin': get(g:, 'jot_margin', 28), 'spacing': '1.6'}
  for l:c in s:colors
    let l:out[l:c[0]] = l:vars[l:c[1]]
  endfor
  return map(l:out, 'v:val . ""')
endfunction

function! s:Rgb(hex) abort
  let l:h = len(a:hex) == 4 ? substitute(a:hex[1:], '.', '&&', 'g') : a:hex[1:]
  return [str2nr(l:h[0:1], 16), str2nr(l:h[2:3], 16), str2nr(l:h[4:5], 16)]
endfunction

" The hex value of a color name, or ''
function! s:Named(name) abort
  if !exists('s:names')
    let s:names = {'aqua': '#00ffff', 'crimson': '#dc143c', 'fuchsia': '#ff00ff', 'indigo': '#4b0082', 'lime': '#00ff00',
          \ 'olive': '#808000', 'rebeccapurple': '#663399', 'silver': '#c0c0c0', 'teal': '#008080',
          \ 'gray': '#808080', 'grey': '#808080', 'green': '#008000', 'maroon': '#800000', 'purple': '#800080'}
    silent! runtime colors/lists/default.vim
    call extend(s:names, filter(copy(get(v:, 'colornames', {})), 'v:key =~# "^[a-z]\\+$" && v:val =~# "^#"'), 'keep')
  endif
  return get(s:names, tolower(a:name), '')
endfunction

function! s:GoodColor(value) abort
  return a:value =~? '^#\(\x\{3}\|\x\{6}\)$' || a:value =~? '^\(rgb\|hsl\)(.*)$' || s:Named(a:value) !=# ''
endfunction

" [name, value, column] of a line in a theme file, or []
function! s:ThemeLine(text) abort
  let l:keys = reverse(sort(map(s:colors + s:sizes, 'v:val[0]') + ['based on']))
  let l:m = matchlist(a:text, '\C^\(\s*\(' . join(l:keys, '\|') . '\)\%(\s*[:=]\s*\|\s\+\)\)\(\S.\{-}\)\%(\s\{2,}.*\)\?\s*$')
  return empty(l:m) ? [] : [l:m[2], l:m[3], len(l:m[1]) + 1]
endfunction

function! s:BadValue(name, value) abort
  return a:name ==# 'based on' ? index(s:builtin, a:value) < 0
        \ : a:name ==# 'font' ? 0
        \ : index(map(copy(s:sizes), 'v:val[0]'), a:name) >= 0 ? a:value !~# '^\d\+\(\.\d\+\)\?$' || str2float(a:value) <= 0
        \ : !s:GoodColor(a:value)
endfunction

" What the browser needs to show a theme; a:1 = its lines, if not those on disk
function! s:ThemeOpts(name, ...) abort
  let l:opts = {}
  for l:k in ['font', 'size', 'width', 'margin']
    if has_key(g:, 'jot_' . l:k)
      let l:opts[l:k] = g:['jot_' . l:k]
    endif
  endfor
  if index(s:builtin, a:name) >= 0
    return extend(l:opts, {'theme': a:name})
  endif
  let l:opts.theme = 'dark'
  let l:opts.colors = {}
  let l:vars = {}
  for l:c in s:colors
    let l:vars[l:c[0]] = l:c[1]
  endfor
  for l:l in a:0 ? a:1 : readfile(s:ThemeFile(a:name))
    let l:v = s:ThemeLine(l:l)
    if empty(l:v) || s:BadValue(l:v[0], l:v[1])
      continue
    elseif has_key(l:vars, l:v[0])
      let l:opts.colors[l:vars[l:v[0]]] = l:v[1]
    else
      let l:opts[l:v[0] ==# 'based on' ? 'theme' : l:v[0]] = l:v[1]
    endif
  endfor
  return l:opts
endfunction

function! s:UseTheme(name) abort
  call mkdir(s:NotesDir(), 'p')
  call writefile([a:name], s:NotesDir() . '/.theme')
  let s:unsaved = 1
  call s:Send({'opts': s:ThemeOpts(a:name)})
endfunction

" :theme lists them, showing each in the browser as you move; :theme NAME switches
function! s:Themes(name) abort
  let l:all = s:builtin + s:MyThemes()
  if a:name !=# ''
    let l:hit = filter(copy(l:all), 'v:val ==? a:name') + filter(copy(l:all), 'stridx(tolower(v:val), tolower(a:name)) == 0')
    if empty(l:hit)
      call s:Warn('no theme "' . a:name . '"; there is ' . join(l:all, ', '))
    else
      call s:UseTheme(l:hit[0])
      redraw
      echo 'jot: theme ' . l:hit[0]
    endif
    return
  endif
  let l:now = s:Theme()
  let l:items = []
  for l:name in l:all
    let l:mine = index(s:builtin, l:name) < 0
    call add(l:items, {'on': 0, 'note': 0, 'out': [], 'name': l:name, 'mine': l:mine, 'label': l:name ==# l:now ? '● ' : '  ',
          \ 'text': [l:name . (l:mine ? '' : '   (built in)')] + (l:mine ? filter(readfile(s:ThemeFile(l:name)), '!empty(s:ThemeLine(v:val))') : ['Press n to make your own from this one.'])})
  endfor
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  call s:ShowPicker(l:items, 0, 'Themes · Enter use · e change colors · n new from this · r rename · d delete · Esc', '')
  if !empty(s:pick)
    let s:pick.at = index(l:all, l:now)
    let s:pick.do = 'use'
    call s:DrawPicker()
    call popup_setoptions(s:pick.list, {'filter': function('s:ThemeKey'), 'callback': function('s:ThemeDone')})
  endif
endfunction

function! s:ThemeKey(id, key) abort
  if a:key =~# '^[enrd]$'
    let s:pick.do = a:key
    call popup_close(a:id, 1)
  elseif a:key !~# '^[1-9 ]$'
    call s:PickKey(a:id, a:key)
    if !empty(s:pick)
      call s:Send({'opts': s:ThemeOpts(s:pick.items[s:pick.at].name)})
    endif
  endif
  return 1
endfunction

function! s:ThemeDone(id, result) abort
  let l:pick = s:pick
  let s:pick = {}
  call popup_close(l:pick.detail)
  if a:result != 1
    call s:Send({'opts': s:ThemeOpts(s:Theme())})
    return
  endif
  call timer_start(0, {-> s:ThemeDo(l:pick.do, l:pick.items[l:pick.at])})
endfunction

function! s:ThemeDo(do, item) abort
  let l:name = a:item.name
  if a:do ==# 'use'
    call s:Themes(l:name)
    return
  elseif a:do ==# 'e' && a:item.mine
    call s:EditTheme(l:name)
    return
  elseif a:do =~# '[en]'
    let l:new = s:NewName(a:do ==# 'e' ? l:name . ' is built in. Name for your own copy: ' : 'Name for the new theme: ')
    if l:new !=# ''
      call s:MakeTheme(l:new, l:name)
      call s:EditTheme(l:new)
      return
    endif
  elseif !a:item.mine
    call s:Warn(l:name . ' is built in')
  elseif s:Buf(s:ThemeFile(l:name))
    call s:Warn('close that theme first (:q in its window)')
  elseif a:do ==# 'r'
    let l:new = s:NewName('New name for "' . l:name . '": ')
    if l:new !=# ''
      let l:used = s:Theme() ==# l:name
      call rename(s:ThemeFile(l:name), s:ThemeFile(l:new))
      if l:used
        call s:UseTheme(l:new)
      endif
    endif
  elseif a:do ==# 'd'
    let l:yes = input('Move the theme "' . l:name . '" to the Trash? (y/n) ')
    redraw
    if l:yes =~? '^y'
      call s:TrashNote(s:ThemeFile(l:name))
    endif
  endif
  call s:Send({'opts': s:ThemeOpts(s:Theme())})
  call s:Themes('')
endfunction

function! s:NewName(prompt) abort
  let l:new = substitute(s:CleanName(input(a:prompt)), '^\.\+', '', '')
  redraw
  if l:new !=# '' && index(map(s:builtin + s:MyThemes(), 'tolower(v:val)'), tolower(l:new)) >= 0
    call s:Warn('there is already a theme called ' . l:new)
    return ''
  endif
  return l:new
endfunction

function! s:MakeTheme(name, from) abort
  let l:lines = ['Your own theme. The browser follows as you type, and it is saved by itself.',
        \ 'Press Enter on a line for the color wheel, or type a color: #e0b062, gold, rgb(224, 176, 98).', '']
  if index(s:builtin, a:from) < 0
    let l:lines = l:lines[:1] + filter(readfile(s:ThemeFile(a:from)), 'v:key > 1')
  else
    let l:v = s:Builtin(a:from)
    for l:c in s:colors
      call add(l:lines, s:ThemeText(l:c[0], l:v[l:c[0]], l:c[2]))
    endfor
    call add(l:lines, '')
    for l:c in s:sizes
      call add(l:lines, s:ThemeText(l:c[0], l:v[l:c[0]], l:c[1]))
    endfor
    call add(l:lines, s:ThemeText('based on', a:from, 'used for any line you delete: ' . join(s:builtin, ', ')))
  endif
  call mkdir(s:NotesDir() . '/.themes', 'p')
  call writefile(l:lines, s:ThemeFile(a:name))
endfunction

function! s:ThemeText(name, value, about) abort
  return printf('%-14s', a:name) . printf('%-20s', a:value) . (strlen(a:value) > 18 ? '  ' : '') . a:about
endfunction

function! s:EditTheme(name) abort
  call s:UseTheme(a:name)
  call s:Autosave(0)
  let l:file = s:ThemeFile(a:name)
  if s:Buf(l:file) && bufwinid(s:Buf(l:file)) > 0
    call win_gotoid(bufwinid(s:Buf(l:file)))
  else
    execute 'rightbelow' (&columns >= 130 ? 'vsplit' : 'split') fnameescape(l:file)
  endif
  call search('^background', 'cw')
endfunction

" For the buffer of a theme file
function! s:SetupTheme() abort
  setlocal nowrap nofoldenable nospell statusline=\ Enter\ color\ wheel\ \ \ u\ undo\ \ \ :theme\ all\ themes\ \ \ :q\ done%<
  nnoremap <buffer> <silent> <CR> <Cmd>call <SID>PickValue()<CR>
  syntax clear
  syntax match Comment /\S\s\{2,}\S.\{-}\s\{2,}\zs.*$/
  syntax match Comment /\%<3l.*/
  autocmd! TextChanged,TextChangedI,TextChangedP,InsertLeave,BufEnter <buffer> call s:ThemeChanged()
  call s:ThemeChanged()
endfunction

function! s:ThemeChanged() abort
  if empty(prop_type_get('jotBad'))
    call prop_type_add('jotBad', {'highlight': 'Error'})
  endif
  call prop_remove({'type': 'jotBad', 'all': 1})
  for l:n in range(1, line('$'))
    let l:v = s:ThemeLine(getline(l:n))
    if !empty(l:v) && s:BadValue(l:v[0], l:v[1])
      call prop_add(l:n, l:v[2], {'type': 'jotBad', 'length': len(l:v[1])})
    endif
  endfor
  call s:Send({'opts': s:ThemeOpts(expand('%:t:r'), getline(1, '$'))})
  if &modified && !&readonly
    silent update
    let s:unsaved = 1
  endif
endfunction

" Enter: choose the color or the font of this line on the screen
function! s:PickValue() abort
  let l:v = s:ThemeLine(getline('.'))
  let l:color = !empty(l:v) && index(map(copy(s:colors), 'v:val[0]'), l:v[0]) >= 0
  if !l:color && (empty(l:v) || l:v[0] !=# 'font')
    call s:Warn(empty(l:v) ? 'put the cursor on a line with a color' : 'type the new value over the old one')
    return
  endif
  let l:now = !l:color ? l:v[1] : l:v[1] =~# '^#\x\{6}$' ? l:v[1] : l:v[1] =~# '^#\x\{3}$' ? '#' . substitute(l:v[1][1:], '.', '&&', 'g') : s:Named(l:v[1])
  let l:to = [bufnr('%'), l:v[0]]
  call job_start(['osascript', '-l', 'JavaScript', s:root . '/bin/pick.js', l:color ? 'color' : 'font', l:now ==# '' ? '#808080' : l:now],
        \ {'out_cb': {_, out -> s:SetValue(l:to[0], l:to[1], trim(out))}, 'err_cb': function('s:OnErr')})
  echo 'jot: choose in the window that opens'
endfunction

function! s:SetValue(buf, name, value) abort
  if a:value ==# ''
    return
  elseif bufnr('%') != a:buf
    call s:Warn('go back to the theme and press Enter again')
    return
  endif
  for l:n in range(1, line('$'))
    let l:v = s:ThemeLine(getline(l:n))
    if !empty(l:v) && l:v[0] ==# a:name
      let l:about = matchstr(strpart(getline(l:n), l:v[2] - 1 + len(l:v[1])), '\S.*')
      call setline(l:n, s:ThemeText(a:name, a:value, l:about))
      call s:ThemeChanged()
      redraw
      echo 'jot: ' . a:name . ' is now ' . a:value
      return
    endif
  endfor
endfunction

function! JotThemes(lead, line, pos) abort
  return filter(s:builtin + s:MyThemes(), 'stridx(tolower(v:val), tolower(a:lead)) == 0')
endfunction

command! -nargs=? -complete=customlist,JotThemes JotTheme call s:Themes(<q-args>)
cnoreabbrev <expr> theme getcmdtype() ==# ':' && getcmdline() ==# 'theme' ? 'JotTheme' : 'theme'
augroup jotthemes
  autocmd!
  autocmd BufReadPost */.themes/*.theme call s:SetupTheme()
augroup END

" ── cheat sheet ──────────────────────────────────────────────────────────
" Keep in step with the maps in s:SetupFolds().
let s:help = [
      \ 'NORMAL MODE',
      \ '  gd       date and time at the top       gy  share: copy, HTML, PDF',
      \ '  gs       speaker: name or initials (rk)   gS  new one from here',
      \ '  go       study session for this note      ga  ask about this point',
      \ '  gh       hymns: 499 1159, or words from the title',
      \ '  gR       scripture reading: eph 1:3-6; rom 8:29',
      \ '  gn       note on this word (¹); from the note, back to the word',
      \ '  K        verses and footnotes; on a Hymn: line, the words',
      \ '  gO       toggle outline only in the preview   gC  outline beside it',
      \ '  gz       text size and margins of the preview   gV  this verse in bvim',
      \ '  gw       give this word an abbreviation, or keep it on a list for later',
      \ '  gb       show or hide this point''s verses in the preview   gB  all',
      \ '  Q        find a quote: words, or nee / lee / ls + words',
      \ '  gQ       insert the copied quote         gf  quotes to find later',
      \ '  gl       your notes: find, sort, move, delete…   gr  with this verse',
      \ '  gx       open the link: a note, Apple Notes, a file, the web',
      \ '  gP       insert a PDF or a picture, shown in the preview and on the phone',
      \ '  Ctrl-D   toggle the current note paragraph at the left margin while typing',
      \ '  ]]  [[   to the next, previous point   Ctrl-J  start a new one',
      \ '  gp       to a point by its number: gpII.B.3',
      \ '  za       fold this point   zM fold all   zR open all',
      \ '  zn       fold only this point''s notes   zN  all notes; again to open',
      \ 'WHILE TYPING',
      \ '  Enter    next point; again for a note (then Ctrl-J: next point)',
      \ '  Tab      empty point down a level     Shift-Tab  up',
      \ '  Ctrl-L   verses; on a Speaker: or Hymn: line, fill it in',
      \ '  Ctrl-F   note on the word just typed; again to go back',
      \ '  Ctrl-Q   find a quote           Ctrl-T   date and time here',
      \ 'IN THE NOTES LIST (gl)',
      \ '  l  lock with a password or PIN, or take the lock off   x  hide   H  hidden notes',
      \ 'IN A LIST',
      \ '  j k  move    Space  tick    Enter  insert    Esc  cancel',
      \ '  1-9  tick that footnote    quotes: o ministrybooks.org, v by volume, l later',
      \ 'COMMANDS',
      \ '  :theme colors   :sample to try the keys   :keys the hint line',
      \ '  :cursor  :selection  shown in the preview, or not',
      \ '  :typing  speed and time, by speaker   :unused  keys not used yet',
      \ '  :typing report  trends, slow letter pairs, corrections',
      \ '  :typing points  words a minute of each point, in gC',
      \ '  :abbrevs words typed out that have an abbreviation   :abbrevs list  those for later',
      \ '  :undos   what was undone and then typed over',
      \ '  :Lock  lock this note, or close the open ones   :Unlock  for good   :Hide']

let s:study_help = [
      \ 'STUDY NOTE',
      \ '  go       to the point in the outline, and back',
      \ '  ga       where it is answered: pick points from the outline',
      \ '  gA       a study note on a point, or on the intro or the end',
      \ '  gd       a new session, with the date',
      \ '  gy       share: copy, PDF, or a handout with only the questions',
      \ '  ]] [[    go to the next, previous one   Ctrl-J  start a new question',
      \ '  zn       fold this answer       zN  all answers; again to open',
      \ 'WHILE TYPING',
      \ '  Ctrl-J   next question        Ctrl-A   where it is answered',
      \ '  Enter    below the question, for the answer',
      \ '  Ctrl-L   verses               Ctrl-Q   find a quote',
      \ 'IN THE MESSAGE NOTE',
      \ '  go       to the study of the point you are on',
      \ '  ga       ask a question about it     gA   a study note on it',
      \ '  g?       there: all the other keys']

function! s:Help() abort
  let s:tall = popup_create(s:IsStudy() ? s:study_help : s:help, {'title': s:IsStudy() ? ' jot keys ' : ' jot keys · j k scroll · in color: not used yet ', 'border': [], 'padding': [0, 1, 0, 1],
        \ 'borderchars': ['─', '│', '─', '│', '┌', '┐', '┘', '└'], 'highlight': 'Normal', 'mapping': 0,
        \ 'zindex': 300, 'maxheight': &lines - 2, 'filter': function('s:ScrollKey')})
  let s:hymn_url = ''
  if !s:IsStudy() && get(g:, 'jot_notes', 0)
    highlight default JotUnused ctermfg=208 guifg=#d7772a
    let l:used = s:AllUsed().keys
    for [l:name, l:about] in s:shortcuts
      if !get(l:used, l:name, 0)
        call win_execute(s:tall, 'call matchadd("JotUnused", ' . string('\C\%(^  \|  \)\zs\V' . escape(l:name, '\') . '\m\ze\%( \|$\)') . ')')
      endif
    endfor
  endif
endfunction

" ── speaker and hymns ────────────────────────────────────────────────────
" gs sets the "Speaker:" line and gh adds "Hymn:" lines, at the top of the note, from
" wherever the cursor is. gS adds a timed "Speaker:" line at the cursor, for when someone
" else takes over; below it, gs changes that one. Ctrl-L / K on such a line completes it.
let s:hymn_at = 0

" Known names, latest used first, one per line. "Samuel Carter = sam" gives a name its own
" acronym on top of its initials.
function! s:SpeakerFile() abort
  return s:NotesDir() . '/.speakers'
endfunction

" [[name, own acronym or ''], ...]
function! s:Speakers() abort
  let l:lines = filereadable(s:SpeakerFile()) ? readfile(s:SpeakerFile()) : []
  return map(filter(l:lines, 'v:val =~# "\\S"'), 'map(split(v:val . "=", "\\s*=\\s*", 1)[0:1], "trim(v:val)")')
endfunction

" 'Edward J. Marks' -> ['ejm', 'em']
function! s:Initials(name) abort
  let l:all = map(split(tolower(a:name), '[ .-]\+'), 'strcharpart(v:val, 0, 1)')
  return len(l:all) < 2 ? [] : [join(l:all, ''), l:all[0] . l:all[-1]]
endfunction

" Names for what was typed: by acronym, else by the start of any part of the name
function! s:FindSpeakers(text) abort
  let l:t = tolower(a:text)
  let l:hits = filter(s:Speakers(), 'tolower(v:val[1]) ==# l:t || index(s:Initials(v:val[0]), l:t) >= 0')
  if empty(l:hits)
    let l:hits = filter(s:Speakers(), '!empty(filter(split(tolower(v:val[0]), "[ .-]\\+"), "stridx(v:val, l:t) == 0"))')
  endif
  return map(l:hits, 'v:val[0]')
endfunction

function! JotSpeakers(lead, line, pos) abort
  let l:before = matchstr(a:lead, '^\%(.*,\|+\)\s*')
  let l:text = a:lead[len(l:before):]
  let l:names = l:text ==# '' ? [] : s:FindSpeakers(l:text)
  for [l:name, l:own] in s:Speakers()
    if stridx(tolower(l:name), tolower(l:text)) >= 0 && index(l:names, l:name) < 0
      call add(l:names, l:name)
    endif
  endfor
  return map(l:names, 'l:before . v:val')
endfunction

" An acronym or a lowercase word stands for a known name; anything else is a name as typed.
let s:short = '\v\C^(\l+|\u{2,4})$'

" Returns [name, own acronym to remember], or [] when cancelled
function! s:FullName(text) abort
  if a:text !~# s:short
    return [a:text, '']
  endif
  let l:hits = s:FindSpeakers(a:text)
  if len(l:hits) == 1
    return [l:hits[0], '']
  elseif len(l:hits) > 1
    let l:n = inputlist(['Which ' . a:text . '?'] + map(copy(l:hits), '(v:key + 1) . ". " . v:val'))
    return l:n >= 1 && l:n <= len(l:hits) ? [l:hits[l:n - 1], ''] : []
  endif
  redraw
  let l:name = trim(input('"' . a:text . '" is new. Full name: '))
  return l:name ==# '' ? [] : [l:name, index(s:Initials(l:name), tolower(a:text)) < 0 ? a:text : '']
endfunction

function! s:RememberSpeakers(used) abort
  let l:list = s:Speakers()
  for [l:name, l:own] in reverse(copy(a:used))
    let l:old = filter(copy(l:list), 'v:val[0] ==? l:name')
    call filter(l:list, 'v:val[0] !=? l:name')
    call insert(l:list, [l:name, l:own ==# '' && !empty(l:old) ? l:old[0][1] : l:own])
  endfor
  try
    call mkdir(fnamemodify(s:SpeakerFile(), ':h'), 'p')
    call writefile(map(l:list, 'v:val[0] . (v:val[1] ==# "" ? "" : " = " . v:val[1])'), s:SpeakerFile())
  catch
    call s:Warn('name not remembered: ' . v:exception)
  endtry
endfunction

" The line after which the speaker and hymns go: below a # title and a date
function! s:HeaderEnd() abort
  let l:n = getline(1) =~# '^#\s' ? 1 : 0
  while getline(l:n + 1) =~? '\v^\s*(date:|\d{1,4}[/.-]\d{1,2}([/.-]\d{1,4})?(\s+\d{1,2}:\d\d.*)?\s*$|(mon|tues|wednes|thurs|fri|satur|sun)day>|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\a*\.? \d)'
    let l:n += 1
  endwhile
  return l:n
endfunction

function! s:OnEmptyLine() abort
  return getline('.') =~# s:marker . '\s*$'
endfunction

function! s:AddHeader(at, lines) abort
  " an outline point or note right below, or a blank note, gets a blank line in between
  let l:below = getline(a:at + 1)
  let l:gap = l:below !=# '' && l:below !~# '^\s*\u\a*\( \u\a*\)\?:' || line('$') == max([a:at, 1])
  call append(a:at, a:lines + (l:gap ? [''] : []))
endfunction

function! s:Now() abort
  return strftime(get(g:, 'jot_date', '%-m/%-d/%Y %-I:%M %p'))
endfunction

" gd dates the note at the top. A date that is already there is kept, except that an empty
" "Date:" is filled in and today's date without a time gets the time.
function! s:Date() abort
  if s:IsStudy()
    call s:Session(1)
    call s:NextQuestion()
    startinsert!
    return
  endif
  let l:first = getline(1) =~# '^#\s' ? 2 : 1
  if s:HeaderEnd() < l:first
    call s:AddHeader(l:first - 1, [s:Now()])
  else
    let l:line = trim(getline(l:first))
    let l:label = matchstr(l:line, '\c^date:')
    let l:date = trim(l:line[len(l:label):])
    if l:date !=# '' && index([strftime('%-m/%-d/%Y'), strftime('%m/%d/%Y')], l:date) < 0
      call s:Warn('this note is already dated ' . l:date)
      return
    endif
    call setline(l:first, (l:label ==# '' ? '' : l:label . ' ') . s:Now())
  endif
  call s:HeaderDone()
endfunction

function! s:HeaderDone() abort
  call s:Queue()
  call s:Autosave(0)
  if !empty(s:run)
    let s:run.line = 0
  endif
endfunction

" The last line above the outline
function! s:TopEnd() abort
  let l:at = match(map(s:Parse(0)[1], 'v:val > 1'), 1)
  return l:at < 0 ? line('$') : l:at
endfunction

" The speaker line gs changes: the one in effect at the cursor, else an empty one, else
" the one at the top. 0 = none yet.
function! s:SpeakerAt() abort
  let l:at = search('\c' . s:speaker_line, 'bcnW')
  let l:at = l:at ? l:at : search('\c' . s:speaker_line . '\s*$', 'nw')
  let l:n = 1
  while !l:at && l:n <= s:TopEnd()
    let l:at = getline(l:n) =~? s:speaker_line ? l:n : 0
    let l:n += 1
  endwhile
  return l:at
endfunction

let s:time_end = '\s*(\d\{1,2}:\d\d[^()]*)\s*$'
function! s:Clock() abort
  return ' (' . strftime(get(g:, 'jot_time', '%-I:%M %p')) . ')'
endfunction

" a:1 = 1 adds a new speaker at the cursor
function! s:Speaker(name, ...) abort
  let l:new = a:0 && a:1
  let l:at = l:new ? 0 : s:SpeakerAt()
  let l:name = trim(a:name)
  let l:old = l:at ? trim(substitute(getline(l:at), '\c' . s:speaker_line, '', '')) : ''
  let l:time = matchstr(l:old, s:time_end)
  let l:old = l:old[:-len(l:time) - 1]
  if l:time ==# '' && (l:new || (l:at > s:TopEnd() && (l:old ==# '' || l:old =~# s:short)))
    let l:time = s:Clock()
  endif
  if l:name ==# ''
    " initials already typed on this line need no prompt
    let l:name = l:at == line('.') && l:old =~# s:short ? l:old
          \ : trim(input(l:new ? 'New speaker from here: ' : l:old ==# '' ? 'Speaker (name or initials): '
          \ : 'Speaker (now ' . l:old . '; + adds one): ', '', 'customlist,JotSpeakers'))
    if l:name[0] ==# '+'
      let l:name = l:old . ', ' . l:name[1:]
    endif
  endif
  let l:used = []
  for l:part in filter(split(l:name, '\s*,\s*'), 'v:val !=# ""')
    let l:full = s:FullName(l:part)
    if empty(l:full)
      redraw
      return
    endif
    call add(l:used, l:full)
  endfor
  redraw
  if empty(l:used)
    return
  endif
  let l:name = join(map(copy(l:used), 'v:val[0]'), ', ') . l:time
  if l:new
    let l:at = line('.')
    if s:OnEmptyLine()
      " above a point that was just started
      call append(l:at - 1, 'Speaker: ' . l:name)
    else
      if getline(l:at) =~# '\S'
        call append(l:at, '')
        let l:at += 1
      endif
      call setline(l:at, 'Speaker: ' . l:name)
      call cursor(l:at, len(getline(l:at)) + 1)
    endif
  elseif l:at
    call setline(l:at, matchstr(getline(l:at), '\c' . s:speaker_line) . ' ' . l:name)
    if l:at == line('.')
      call cursor(l:at, len(getline(l:at)) + 1)
    endif
  else
    call s:AddHeader(s:HeaderEnd(), ['Speaker: ' . l:name])
  endif
  call s:RememberSpeakers(l:used)
  call s:HeaderDone()
endfunction

function! s:HymnHere() abort
  let l:q = trim(substitute(getline('.'), '\c' . s:hymn_line, '', ''))
  " on a finished line, "499 Oh, what a life!", the server answers with the words
  call s:Hymn(l:q, line('.'))
endfunction

function! s:OpenWords(hymn) abort
  let s:hymn_url = type(a:hymn.url) == v:t_string ? a:hymn.url : ''
  if empty(a:hymn.lines)
    if s:hymn_url ==# ''
      call s:Warn('no words for this one')
    else
      call s:Browse(s:hymn_url)
    endif
    return
  endif
  let s:tall = popup_create(a:hymn.lines, {'title': ' ' . strcharpart(a:hymn.title, 0, &columns - 46) . ' · j k scroll' . (s:hymn_url ==# '' ? '' : ' · o atlcs.app') . ' · Esc ',
        \ 'border': [], 'padding': [0, 2, 0, 2], 'borderchars': ['─', '│', '─', '│', '┌', '┐', '┘', '└'],
        \ 'highlight': 'Normal', 'mapping': 0, 'zindex': 300, 'maxheight': &lines - 4, 'maxwidth': &columns - 8,
        \ 'filter': function('s:ScrollKey')})
  " it comes from the server's answer, with no key pressed
  call s:Room()
endfunction

" A link in a note: the one under the cursor, else the next in the line, else its last (links.mjs)
function! s:Follow() abort
  let [l:line, l:col, l:at, l:to] = [getline('.'), col('.') - 1, 0, '']
  while 1
    let l:m = matchstrpos(l:line, '\[[^]]\+\](\zs[^) \t]\+\ze)\|https\?://[^ \t<>)]\+', l:at)
    if l:m[1] < 0
      break
    endif
    let [l:to, l:at] = [l:m[0], l:m[2]]
    if l:at >= l:col
      break
    endif
  endwhile
  if l:to ==# ''
    call s:Warn('no link in this line')
    return
  endif
  silent! let l:res = json_decode(system('node ' . shellescape(s:root . '/links.mjs') . ' ' . shellescape(l:to) . ' 2>/dev/null'))
  if type(get(l:, 'res')) != v:t_dict
    call s:Warn('node could not open the link')
  elseif has_key(l:res, 'error')
    call s:Warn(l:res.error)
  elseif has_key(l:res, 'note')
    call s:EditNote(l:res.note)
  endif
endfunction

" gP: a PDF or a picture from the originals folder (embed.mjs), shown under its line in the preview
function! s:Embed(words) abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
    return
  endif
  let s:origin = [bufnr('%'), line('.'), getline('.')]
  call s:Send({'files': a:words})
endfunction

function! s:OpenFiles(files) abort
  if empty(a:files)
    call s:Warn('no PDF or picture like that')
    return
  endif
  let l:items = map(copy(a:files), '{"on": 0, "note": 1, "ref": "", "mark": "", "label": "", "out": [1], "file": v:val.line,
        \ "text": [v:val.name, v:val.folder, strftime("%Y-%m-%d", v:val.time)]}')
  let l:n = len(l:items)
  call s:ShowPicker(l:items, 0, l:n . (l:n == 200 ? '+' : '') . ' files · / search · Space pick several · Enter insert · Esc cancel', '')
  if !empty(s:pick)
    call popup_setoptions(s:pick.list, {'filter': function('s:FilesKey')})
  endif
endfunction

function! s:FilesKey(id, key) abort
  if a:key ==# '/'
    call popup_close(a:id, 0)
    call timer_start(0, {-> s:Embed(input('Words from the name or the folder (none: all): '))})
    return 1
  endif
  return s:PickKey(a:id, a:key)
endfunction

" Below a line; an empty one gives way
function! s:PutFiles(lines, at) abort
  if !&modifiable || empty(a:lines)
    return
  endif
  let l:at = foldclosedend(a:at) > 0 ? foldclosedend(a:at) : a:at
  let l:here = line('.') == a:at
  if getline(l:at) =~# '^\s*$'
    call setline(l:at, a:lines[0])
    call append(l:at, a:lines[1:])
    let l:at -= 1
  else
    call append(l:at, a:lines)
  endif
  if l:here
    call cursor(l:at + len(a:lines), 1)
    call cursor(0, col('$'))
  endif
  call s:Queue()
  call s:Autosave(0)
endfunction

" Files dropped on the Mac app, on a line of the preview or on Vim. The preview shows the message note, not its study note
function! s:Dropped(res) abort
  if !s:Wanted() || !empty(s:pick) || getcmdwintype() !=# ''
    call s:Warn('close the list first, then drop the file again')
    return
  endif
  call s:PutFiles(a:res.embed, a:res.at > 0 && a:res.at <= line('$') && !s:IsStudy() ? a:res.at : line('.'))
  if a:res.copied !=# ''
    redraw
    echo 'jot: copied to ' . a:res.copied
  endif
endfunction

function! s:EditNote(path) abort
  if mode() =~# '^[iR]'
    stopinsert
  endif
  normal! m'
  execute 'hide edit' fnameescape(a:path)
endfunction

function! s:Browse(url) abort
  call job_start(['node', s:root . '/links.mjs', a:url])
endfunction

" j k Ctrl-D Ctrl-U scroll the words, and o opens the hymn in atlcs.app; anything else closes them
function! s:ScrollKey(id, key) abort
  let l:by = get({'j': 1, "\<Down>": 1, 'k': -1, "\<Up>": -1, "\<C-D>": 8, ' ': 8, "\<C-U>": -8}, a:key, 0)
  if !l:by
    call popup_close(a:id)
    if a:key ==# 'o' && get(s:, 'hymn_url', '') !=# ''
      call s:Browse(s:hymn_url)
    endif
    return 1
  endif
  let l:pos = popup_getpos(a:id)
  let l:max = max([1, line('$', a:id) - l:pos.core_height + 1])
  call popup_setoptions(a:id, {'firstline': max([1, min([l:pos.firstline + l:by, l:max])])})
  return 1
endfunction

function! s:Hymn(query, ...) abort
  if !s:Running()
    call s:Warn('run :JotPreview first')
    return
  endif
  let l:q = trim(a:query ==# '' ? input('Hymn number(s) or words: ') : a:query)
  redraw
  if l:q !=# ''
    let s:hymn_at = a:0 ? a:1 : 0
    let s:origin = [bufnr('%'), line('.'), getline('.')]
    call s:Send({'hymn': l:q, 'words': a:0})
  endif
endfunction

function! s:OpenHymns(res) abort
  if s:origin != [bufnr('%'), line('.'), getline('.')]
    return
  endif
  let l:lines = map(copy(a:res.hymns), '(v:val.n ? v:val.n . " " : "") . v:val.title')
  if empty(l:lines)
    call s:Warn('no hymn has those words')
  elseif a:res.exact
    call s:AddHymns(l:lines)
  else
    let l:items = map(copy(a:res.hymns), '{"on": 0, "note": 1, "ref": "", "mark": "",
          \ "text": [v:val.title . (v:val.line ==# "" ? "" : "  · " . v:val.line), ""] + v:val.words,
          \ "label": printf("%4s  ", v:val.n ? v:val.n : ""), "out": ["Hymn: " . l:lines[v:key]], "hymn": l:lines[v:key]}')
    let l:n = len(l:items)
    call s:ShowPicker(l:items, 0, l:n . (l:n == 60 ? '+' : '') . ' found · Space pick · Enter insert · Esc cancel', '')
  endif
endfunction

" gR: one "Scripture Reading:" line, below the hymns, else the speaker, else at the top.
" The preview's server spells the books as jot does: eph 1:3 -> Eph. 1:3
function! s:Reading(text) abort
  if s:IsStudy()
    call s:Warn('the scripture reading goes in the message note')
    return
  endif
  let l:at = match(getline(1, '$'), '\c' . s:reading_line) + 1
  let l:old = l:at ? trim(substitute(getline(l:at), '\c' . s:reading_line, '', '')) : ''
  let l:text = trim(a:text ==# '' ? input('Scripture reading: ', l:old) : a:text)
  redraw
  if l:text ==# '' || l:text ==# l:old
    return
  endif
  let l:line = 'Scripture Reading: ' . l:text
  if l:at
    call setline(l:at, l:line)
  else
    let l:top = s:TopEnd()
    let l:at = l:top
    while l:at > 0 && getline(l:at) !~? s:hymn_line
      let l:at -= 1
    endwhile
    let l:at = l:at ? l:at : match(getline(1, l:top), '\c' . s:speaker_line) + 1
    call s:AddHeader(l:at ? l:at : s:HeaderEnd(), [l:line])
  endif
  let s:reading = [bufnr('%'), l:line]
  call s:Send({'reading': l:text})
  call s:HeaderDone()
endfunction

function! s:TidyReading(text) abort
  let [l:buf, l:line] = get(s:, 'reading', [0, ''])
  let l:at = l:buf == bufnr('%') ? index(getline(1, '$'), l:line) + 1 : 0
  let s:reading = [0, '']
  if l:at && l:line !=# 'Scripture Reading: ' . a:text
    silent! undojoin
    call setline(l:at, 'Scripture Reading: ' . a:text)
    call s:HeaderDone()
  endif
endfunction

function! s:AddHymns(hymns) abort
  let l:lines = map(copy(a:hymns), '"Hymn: " . v:val')
  let l:at = s:hymn_at
  if !l:at
    " after the last hymn; an empty "Hymn:" line is filled in
    let l:top = s:TopEnd()
    let l:n = l:top
    while l:n > 0 && getline(l:n) !~? s:hymn_line
      let l:n -= 1
    endwhile
    let l:at = search('\c' . s:hymn_line . '\s*$', 'nw')
    if l:at
      " filled in below
    elseif l:n
      call append(l:n, l:lines)
    else
      let l:speaker = match(getline(1, l:top), '\c' . s:speaker_line) + 1
      call s:AddHeader(l:speaker ? l:speaker : s:HeaderEnd(), l:lines)
    endif
  endif
  if l:at
    let l:here = l:at == line('.')
    call setline(l:at, l:lines[0])
    call append(l:at, l:lines[1:])
    if l:here
      let l:last = l:at + len(l:lines) - 1
      call cursor(l:last, len(getline(l:last)) + 1)
    endif
  endif
  call s:HeaderDone()
endfunction

command! -nargs=* -complete=customlist,JotSpeakers Speaker call s:Speaker(<q-args>)
command! -nargs=* Hymn call s:Hymn(<q-args>)
command! -nargs=* Embed call s:Embed(<q-args>)
command! Outline call s:ToggleSidebar()
command! -nargs=* Reading call s:Reading(<q-args>)
command! -nargs=* Quote call s:Quote(<q-args>)
command! -nargs=* -complete=customlist,JotSources QuoteAdd call s:QuoteAdd(<q-args>)
command! -nargs=+ Verse call s:Look(<q-args>, 0, 1)
" A fresh copy in Vim's temp folder, so nothing done to it is kept
function! s:Sample() abort
  call s:Autosave(0)
  let l:file = fnamemodify(tempname(), ':h') . '/sample.md'
  call writefile(readfile(s:sample), l:file)
  silent execute 'hide edit!' fnameescape(l:file)
  if !get(b:, 'jot', 0)
    call s:Start()
  endif
  redraw
  echo 'sample note, not kept · Ctrl-^ goes back to yours · g? shows the keys'
endfunction

command! JotSample call s:Sample()
cnoreabbrev <expr> sample getcmdtype() ==# ':' && getcmdline() ==# 'sample' ? 'JotSample' : 'sample'
command! JotPreview call s:Start()
command! JotStop call s:Stop()

augroup jot
  autocmd!
  autocmd FileType markdown call s:OnFileType()
  autocmd TextChanged,TextChangedI,TextChangedP,CursorMoved,CursorMovedI,BufEnter * call s:Queue()
  if exists('##ModeChanged')
    autocmd ModeChanged * call s:Queue()
  endif
  autocmd BufReadPost *.md call s:Opened()
  autocmd BufEnter *.md call s:NoteOpened()
  autocmd BufReadPost,BufWritePost *.md call s:OnDisk()
  " a study note of a locked note is locked too
  autocmd BufNewFile *.study.md if s:LockedFile(s:MessageOf(expand('%:p'))) | call s:Guard() | call timer_start(0, {-> s:Ready('')}) | endif
  autocmd BufWritePre *.md if get(g:, 'jot_notes', 0) && expand('<afile>:p') ==# expand('%:p') | call s:KeepOther(1) | endif
  if get(g:, 'jot_notes', 0)
    " having this at all stops Vim from asking what to do
    autocmd FileChangedShell *.md let v:fcs_choice = ''
  endif
  autocmd TextChangedI,TextChangedP * call s:Autosave(500)
  autocmd TextChanged,InsertLeave * call s:Autosave(0)
  if exists('##SafeState')
    autocmd SafeState * call s:CheckFolds()
  endif
  autocmd VimEnter * if get(g:, 'jot_notes', 0) | call timer_start(2000, function('s:LoadAgain'), {'repeat': -1}) | endif
  autocmd VimEnter * if get(g:, 'jot_list', 0) | call timer_start(0, {-> g:jot_list == 3 ? s:Finds() : g:jot_list == 2 ? s:Trash() : s:Notes($JOT_FIND)}) | endif
  autocmd VimEnter * call timer_start(300, {-> [s:CountFinds(), execute('redrawstatus')]})
  autocmd VimLeavePre * call s:EndRun() | call s:EndWords() | call s:SaveSkill(localtime()) | call s:SaveUsed() | call s:Backup() | call s:Stop()
  if get(g:, 'jot_notes', 0)
    autocmd InsertCharPre * call s:Typed() | call s:Word()
    autocmd InsertLeave * call s:WordEnd() | call s:LineEnd()
    autocmd CursorMovedI * if !empty(s:word) && s:word.line != line('.') | call s:WordEnd() | endif
    autocmd VimEnter * if s:typing | call timer_start(10, function('s:AbbrevsLater'), {'repeat': -1}) | endif
    autocmd InsertEnter * if !empty(s:run) | let s:run.line = 0 | endif
  endif
augroup END
