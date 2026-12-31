# Changelog

## 0.27.5 - 2026-12-31

- **Security update for a bundled library:** js-yaml is now 4.3.3 (GHSA-2xrw-5p2q-h55j).
  The 0.27.4 installers still carried 4.3.2.
- **Fewer git processes at idle:** the status bar's identity check is one git process
  instead of three, the branch comes from the same `git status` that counts changes,
  and Mission counts each project's changes from the list it already reads instead of
  asking git a second time. Measured: 30 to 15 git processes a minute in the Terminal
  view with one project, 302 to 143 in Mission with eight.
- **Chord labels say what works where you are:** in the Terminal view the search pill
  and File > Find Anything show Ctrl+Shift+P (a focused terminal keeps Ctrl+K), and
  View > Zoom shows no chord, because Ctrl+= there sizes the terminal's text. Find
  Anything from the menu no longer types Ctrl+K into a focused terminal.
- **Opening a window closes the project menu:** Ctrl+K, F1 or Settings no longer leave
  the menu drawn over the new window's backdrop.
- **"The agent has exited" now sticks, and is said only when it is known:** after
  Approve is refused because DevDeck saw the agent's shell left on its own, the tile
  shows AGENT EXITED instead of WAITING with a Reply box, and it leaves the strip, the
  Mission headline and the "wants you" count. When DevDeck cannot tell (a WSL pane, a
  check that timed out) it still types nothing, but says "DevDeck couldn't confirm the
  agent is running" and leaves the session and its counts as they were. The record
  also ends when the agent reports in over its hook or DevDeck types into it again.
- **Browser comments say where they went:** → Agent names the session it sends to
  ("Send 2 comments to fakea 1"), the send goes to that session or not at all, and sent
  comments stay in the list, marked "Sent to fakea 1", until the page reloads or you
  clear them. Feedback is now handed to the agent as a file in the project
  (`.devdeck/feedback/`, kept out of git, newest 20 kept), with only a fixed line naming
  it by its full path typed into the terminal (so an agent in a worktree finds it), and
  only when an agent is really running there and no permission prompt is waiting. The
  button's tip and the confirmation ("Saved to .devdeck/feedback/feedback-….md and sent
  to fakea 1") say a file was written. The feedback folder carries its own `.gitignore`,
  rewritten on every send, so no parent ignore rule can let it be committed. A project
  folder whose name holds characters such as `$`, `;`, `&` or `%` is not typed into the
  terminal; the toast says where the file was saved instead. A double click sends once,
  and a refusal reads as one sentence. The file marks your notes apart from captured page
  output; every URL in it keeps only its scheme, host and path (query and fragment
  become `?…` / `#…`), and credentials in console lines are masked.
  Console styling (`%c`) no longer leaks into it, and the selector tag is no longer in
  the accent colour.
- **The Browser's address field shows the address being loaded** when no page is open
  yet, and the page area says it is connecting, then that nothing has answered after
  10 seconds, with Stop. Entering the same address twice, a redirect or a load that
  ends as a download no longer leaves it counting.
- **Exit codes read the same on a Mission tile as in the terminal:** a Windows status
  shows as `EXITED 0xC000013A` on the tile and "exited with code 0xC000013A" on the
  terminal's bar, not `-1073741510`.
- **Approve and Deny in the Terminal view:** the tab whose agent is asking shows the same
  Approve / Deny row as Mission, floating over the terminal so it never resizes it, and
  printing the question when the terminal is not showing it. For the moment after they
  appear the buttons look disabled, instead of silently ignoring a click. The Live board's cards no longer print the question
  twice, and the strip counts every question it shows, as "2 need you (1 seen)".
- **Clearer first look:** an empty Tasks board explains what dragging a card to Doing
  does (or, with no AI agent preset, that one is needed first), and Mission's at-rest
  projects say "2 ahead · 1 behind" or "in sync" in full instead of `↑0 ↓2`.

## 0.27.4 - 2026-12-31

- **Settings opened from the palette lands on its section:** "Settings: About" at the
  smallest window shows About selected in the sidebar with the focus ring on it, not on
  Appearance, and Esc returns focus to where you were before the palette.
- **Reduced motion stops more moving things:** with Windows' "Show animations" off,
  the terminal cursor and the editor caret stop blinking and the editor scrolls without
  easing, following the setting while DevDeck is open; toasts and the pipeline bar
  appear without sliding in, and the Overview chevrons, launch cards and progress and
  usage bars stop moving. Colour fades still run.
- **Remote pairing says what is true when the server isn't running:** no "Scan the QR
  code above" without a QR, the reason it didn't start is in the status box, and the
  pairing token is shown (Show/Copy) only while the server runs. Regenerate is always
  available, remote on or off, so a leaked token can be replaced before the server
  starts again. "Auto (legacy)" is listed only on installs that are using it.
- **The selected Network card is marked like the theme cards**, with a ring and a check,
  and every single-choice group in Settings (Network, Device expiry, AI agent / Normal)
  tells a screen reader which option is selected. Network and Device expiry are radio
  groups: one Tab stop, the arrow keys move, and Space or Enter chooses.
- **Split panes can be resized from the keyboard:** Tab to the divider and use the arrows,
  or press Ctrl+Alt+Shift+arrows in a pane. F1 lists the chord.
- **The palette finds what you typed:** "git" lists the Git settings first instead of
  "Go to Editor", "pane" puts "Zoom the focused pane" above a project whose folder path
  happens to contain the letters, and "split" finds the new Split right and Split down
  commands. Abbreviations such as "gtt" and "gte" still reach Go to Terminal, and a
  word's consonants from its first letter ("stg" Settings, "sc" Shortcuts, "tmnl"
  Terminal) reach that word.
- **Settings > Shortcuts sets each key in its own chip, as F1 does.** In both, a long
  description ("Recent project", "Find anything") puts its explanation on a second line,
  and F1 is wider, so no row wraps to six lines.
- **Smaller copy fixes:** About describes DevDeck the way first run does (it runs claude,
  codex and gemini, not only Claude); first run has no empty bar above the view keys
  and one "Open folder…" in the palette; notification settings say "when an agent needs
  you" and "when an agent finishes and is waiting" instead of "(loud)" and "(soft)".
- **Run mode buttons use the app's icons** instead of text symbols.
- **Resizing the window no longer stutters with several terminals open.** Terminals
  re-wrap once, about a tenth of a second after the window stops changing size, instead
  of on every frame of the drag; the final size is exact.
- **Approve and Deny answer faster.** The check that the agent is still running now asks
  Windows about the few processes in that terminal instead of listing every process on
  the machine. It still refuses whenever it cannot tell.
- **The Changes window opens quickly on a large change set.** It draws the first 300
  files and says how many more are not shown (and how many of those are staged), with
  Show 500 more / Show all; arrowing past the cut draws the row you select. Line counts
  asked for while one is still running share the next count instead of running side by
  side.

## 0.27.3 - 2026-12-30

- **Approve/Deny never types into a bare shell.** If the agent behind a prompt has
  exited, an answer from the desktop or the phone is refused ("the agent has exited")
  and the card goes away, instead of typing `y` or a digit into the shell, where cmd.exe
  could run a repo's `y.bat`. When DevDeck can't tell whether the agent is alive, it
  refuses. A phone that is revoked or disconnects while an answer is being checked can
  no longer type anything it queued.
- **Typing in a large Markdown file is instant again:** the preview and word count
  settle 250 ms after you stop typing and aren't built at all in Edit (500 KB file:
  420-710 ms per key down to 23-44 ms). A Markdown file over 300 KB opens in Edit with
  "Large file: preview off" (1.9 MB: 2.6 s and +280 MB down to 0.33 s and +24 MB);
  Split and Preview still work on it.
- **Large CSS, SCSS, LESS and JSON files open with colours only**, without their language
  worker (1.9 MB CSS: +228 MB down to +34 MB). Whether a file is large is decided when
  it opens, so editing across the line doesn't switch modes under the cursor.
- **The Changes window keeps file names whole** and shrinks the folder instead; "modified"
  is the unmarked default. Each file shows `+n −m`, and the header shows the total.
- **A project whose folder is gone stops offering actions that need it:** it leaves
  "Uncommitted changes", offers `Locate…`, and Changes and Review explain why their
  actions are off. Locate from inside the Changes window carries on at the new folder.
- **A disabled button says why and helps:** Commit with no message puts the cursor in the
  message box; the other actions show the reason.
- **A dead terminal offers the fix:** Restart is quiet when it can't work, `Locate…` or
  "Terminal settings" takes the accent, and the cursor stops blinking.
- **Tasks hold at 150% zoom and 900px:** no clipped "Dispatch", no nested scrollbars.
- **The ensō appears only on first run**, so empty states don't look like they're loading.

## 0.27.2 - 2026-12-30

- **An answered Approve/Deny card no longer comes back.** About 6 s after you answered,
  the same card could reappear, live, over an idle shell prompt; its button would have
  typed the answer into the shell. The terminal tail now keeps screen rows apart, a
  menu counts only while it is the last thing on screen, and a prompt is offered again
  only once the agent actually draws it again.
- **Toasts no longer cover a modal's buttons** ("Commit all" sat under "needs you").
  While a window is open they go under its scrim, and so does the pipeline bar; a
  removal's Undo stays on top, and the toasts beside it let clicks through.
- **Git missing says "git not found"** on the deck and in Mission, instead of
  "not a git repository" and "No uncommitted changes". A project whose folder was
  moved or deleted says "folder not found" instead, and no longer makes every
  other project say git is missing.
- **The keyboard comes back to the terminal** after the palette closes, after any other
  view, and after jumping to a session from a toast or Ctrl+Shift+J.
- **Ctrl+Shift+J always answers:** it also reaches a session you have looked at that is
  still blocked on you, and says "Nothing is waiting on you" when nothing is.
  The attention toast says "needs you", like every other surface.
- **A Mission tile that asks you shows what it is asking about** (the lines above the
  question), not the Deny option. A long command scrolls inside the tile after six
  lines instead of stretching the tiles beside it, and its tooltip keeps the lines.
- **The pipeline bar no longer sits on the deck's key row.**
- **Mission's ports name their owner in the chip** (`:3011 node.exe · pid 1234`), readable
  without a mouse.
- **Removing a Browser comment is a real button** (keyboard and screen reader).
- **Phone:** a session's title uses the header's free width in the terminal view.
- **Mission:** "In-flight changes" in sentence case, and the changes section no longer
  says "No uncommitted changes" under a tile that says CHANGED. When git still counts
  nothing after re-reading (the agent wrote an ignored file), it says so instead of
  "Checking your projects for changes…" forever.
- **High contrast:** theme cards and accent swatches keep their colours; Approve is
  filled and Deny outlined.
- **A large diff opens without freezing the Changes window.** It draws the first 2,000
  rows, says how many more lines are not shown, and offers "Show 2,000 more" and
  "Show all". A row with a queued comment is always drawn, wherever it is.
- **Settings > Terminal shows what scrollback costs:** the memory one full pane holds
  at the number you type (about 12 MB at 10,000 lines, 123 MB at 100,000).
- **"Start all" starts the sessions.** For agents with no resume command it started
  nothing and said "nothing to resume"; it now starts each one in a new conversation,
  as each pane's own Start does.
- **"Resume all" resumes agents that only have a continue flag** (`codex resume`): it
  started nothing. Each pane now continues as its own Resume does, one per folder;
  a second pane in the same folder keeps its card, since it would reattach to the
  same conversation.

## 0.27.1 - 2026-12-30

- **Reopening a TypeScript or JavaScript file right after closing the last one is instant again.**
  The language worker now waits a minute before stopping (first error underline 20-40 ms
  instead of 0.5-0.8 s); it still frees its memory a minute after the last script tab closes.
- **Closing a terminal no longer leaves a pipe handle behind** in the app until quit
  (25 closes: +0 pipes, +19 OS handles, was +25 and +44).
- **The deck no longer crashes when its keys do not fit.** Three projects with two
  sessions each in a 1280 px window replaced the deck with "The deck hit an error"
  (React #185) in 34 of 40 runs; 0 of 30 now. If the deck ever does fail, it says so
  in one bar - "Your sessions are still running" with Try again and Copy diagnostics -
  instead of a card that took half the window and told you to reload with no way to.
- **View > Zoom In / Zoom Out / Actual Size** (Ctrl+= / Ctrl+- / Ctrl+0, 80-150%),
  remembered with the window. In the Terminal view, and from any focused terminal,
  those keys still size the terminal's text; the View menu and the palette's
  "Zoom interface" commands (which show the current level) zoom it from anywhere.
  Ctrl++ works on layouts where "+" or "=" needs Shift.
- **Saving a read-only or locked file says so in a sentence** ("is read-only or
  locked, so it was not saved. Your edits are still in the tab") instead of
  Node's EPERM text with an internal temp-file name. Busy, full-disk and
  missing-folder saves get their own sentences.
- **Six more error messages lost "Error invoking remote method..."** (stage in
  Changes, the Extend-agent modal, Remote devices, MCP removal, the remote
  server's bind error). A test now keeps raw IPC messages out of the renderer.
- **Toasts work from the keyboard.** Dismiss is a real button, a "needs you" toast's
  sentence is a button that opens the session, and that toast no longer times out
  while you hover or focus it (moving the pointer off no longer restarts it while
  focus is still inside). Only the parts you can click look clickable.
- **Form labels are larger** (11 px, secondary text) in Startup commands, Settings'
  navigation headings and pipeline gates; 10 px is kept for chips and counters.
- **Ochre, sage, teal and moss project chips are a shade darker,** so the white
  initials on every chip colour clear 4.5:1 (they were 3.45-3.98).
- **Palette project rows no longer repeat the folder name** after the title, which
  also stopped long names being cut off mid-word.
- **Mission's "Projects at rest" no longer claims "git as of your last fetch"** over a
  column that is the last commit's age; the age and subject say "last commit".
- **The launch popover's note for a folder without git** now reads "Worktrees need a
  git repository with at least one commit, and this folder is not one yet."
- Smaller: "Add starter commands" wears a plus, not a refresh arrow; a picked
  element's text keeps its line breaks as " / "; a Browser comment from another page
  names that page; a focused field has one focus ring, not two; an idle shell's
  Mission tile wraps its prompt path instead of cutting it after "PS".
- **Shortcuts no longer act on what a window is covering.** With the palette,
  search, help, review or a dialog open, the session keys (new, close, split,
  switch, start an agent), `Ctrl+Tab`, `Alt+1`..`9`, the composer, and the
  Browser's `Ctrl+L` and `Ctrl+Shift+R` still worked on the page behind it: a
  terminal could close, or a paid agent start, out of sight. They now do
  nothing until the window is closed. `Ctrl+Shift+K` still closes the palette
  and switches project.
- **Typing over Review with agents stays in it.** It opened on top but left
  focus in the terminal behind, where Enter would have run what you typed.
- **`Ctrl+Shift+F` in a terminal shows the find bar on top.** It opened behind
  the shortcuts, glossary, palette or review, and the typing went into it. It
  now closes them first, and does nothing behind any other dialog.
- **Nothing opens hidden behind a confirm.** The palette, search, review and
  help keys wait until it is answered; they used to open underneath and take
  the typing.
- **Esc closes the window on top wherever focus is.** It did nothing in the
  palette and search once focus had left them, nor, since 0.26.4, in the
  shortcuts window after `Ctrl+Shift+T`.
- **Tab stays inside the palette, search, glossary and confirm boxes**, and
  `Shift+Tab` right after a dialog opens no longer leaves it.
- **File > Open Recent closes the palette or help first**, and says why when
  another dialog has to be closed before switching project.

## 0.27.0 - 2026-12-30

- **Closing an editor tab with unsaved edits asks first.** The close button
  and Delete on the tab strip used to drop the edits silently. Now: Save and
  close, Discard, or Cancel. A save that is refused keeps the tab open.
- **Removing something in Settings can be undone.** Snippets, pipelines and
  their steps, startup commands, SSH hosts, MCP servers, triggers and routing
  rules are removed at once with an Undo in a toast, as on the Tasks board.
  The toast stays 10 s and holds while you hover or focus it, and Ctrl+Z
  (outside a text field) undoes the latest removal while Settings is open.
  An Undo that can no longer apply says so ("the pipeline was removed")
  instead of pretending; an MCP server's Undo goes away when you leave that
  list. A Git account asks first, because its stored token cannot be restored.
- **Editor errors read as sentences.** "Error invoking remote method
  'fs:read'" is gone; a binary or over-2 MB file says what to do next. The
  message floats over the foot of the editor with a dismiss button instead of
  pushing the tabs down, the editor shrinks so it covers no line, and it
  clears when you switch tabs or a save goes through.
- **The tab you open scrolls into view**, and the tab strip's scrollbar no
  longer sits on the active tab's underline (the wheel scrolls the strip; a
  fade at the edge says more tabs are there).
- **Files with a UTF-8 byte-order mark open cleanly.** The mark is hidden while
  you edit, written back on save, and shown as `UTF-8 BOM` beside the tabs.
- **Ctrl+K no longer lists letters scattered across a long title** above the
  real hit: `mcp`, `ssh` and `bap` stop matching "Live board - every
  terminal...". Acronyms (`tfs` for "Terminal font size") still match when
  their words are adjacent or one apart.
- **Task card titles can be renamed from the keyboard** (Enter, Space or F2 on
  the title). At 900 px the Dispatch button keeps its verb and lets the agent
  name give way.
- **Settings' section list is one Tab stop**; Up/Down/Home/End move between
  sections.
- **Warnings drop the `⚠` glyph** for the red risk stripe, and the remote-access
  warning now sits under Enable instead of at the end of the section.
- **Closing the last TypeScript or JavaScript file frees its memory.** The

  language worker used to live until the window closed: about 160 MB left

  after closing one `.ts`, 230 MB after six. It now stops (about 100 MB) and

  starts again on the next open, whose first error marks take ~0.5 s.

- **Mission reads git once per folder, not once per session.** Five agents

  in one tree ran five identical `git status`es every 8 s; now one

  (on a 17,000-file repo, 61-67 git calls per 30 s down to 29-35).

- Smaller: pipeline step arrows and Run use the app's icons, the step agent
  picker no longer clips "Removed agent", and proxy placeholders start "e.g."
  so they do not read as saved values.

## 0.26.4 - 2026-12-30

- **An agent waiting on its helpers no longer reads as finished.** Claude ends
  its turn when it hands work to background sub-agents or a workflow and wakes
  itself when they report. DevDeck took that for the end: "finished and is
  waiting for you", the card in Review, the pipeline step done - and then no
  notification at the real finish. It now stays working, the pane says
  `still working: 2 helpers running` (also on Mission's tile, the Board card
  and the deck key's tooltip), and you are notified once, at the real finish.
  Questions still come straight through. If the helpers end and the agent
  never picks it up, or nothing is heard for 30 minutes, DevDeck says so
  instead of claiming work for ever. Claude panes with DevDeck's hooks only,
  Claude Code 2.1.145 or later.
- **A turn that ends with a background command running says so.** The pane
  shows `1 command running` and the notification reads "ended its turn - 1 task
  still running", because a dev server and a test run look the same from here.
  You are notified again when that command ends and the agent finishes.
- **"Install when agents are done" waits for helpers too.** It could restart
  DevDeck, and kill them, between an agent's turn and its helpers' reports.
- **No second notification a minute after every finish.** Claude's idle
  reminder was announced as "needs attention"; it is a reminder of a turn you
  were already told about.
- **Typing over the shortcuts window (F1) stays in it.** It opened on top but
  left focus behind, so keys went on into the palette, the search box or the
  live terminal. It now takes focus, keeps Tab inside and gives focus back on
  close, like every other dialog.

## 0.26.3 - 2026-12-29

- **Find any setting from Ctrl+K.** Typing in the palette now also lists
  Settings sections (`Settings: Terminal`) and individual settings
  (`Terminal font family`, with where it lives beside it). Picking one opens
  Settings at that section, scrolls the row into view, focuses its control
  and marks the row with the palette's selected-row stripe until you next
  press a key, click or scroll. The Settings group comes last and only once
  something is typed, so it never pushes sessions, projects or commands
  down, and it takes the cursor only when nothing above matched better than
  scattered letters (`term` still lands on Go to Terminal). Settings itself
  still has no search box.
- **Settings says whether the terminal font is installed.** Under Font
  family, one line: every font in the list is installed and which one
  terminals use (a generic like `monospace` typed first is what draws);
  which ones are not installed and what terminals fall back to; that a
  generic family needs no check; or, when it couldn't check, why (not
  Windows, or the font list couldn't be read). Installed fonts are read from
  the Windows registry with reg.exe (never PowerShell) and re-read after 30
  s, so a font installed while DevDeck runs shows up without a restart. The
  line updates after a pause in typing. A missing font is still saved - it
  is a fact, not an error.
- **Help, the palette, search and review no longer hide each other.** `F1` over
  the glossary opened the shortcuts behind it, and the keys for the palette,
  search and review could open one behind another window, with the typing
  going into the hidden one. What you open now comes up on top.

## 0.26.2 - 2026-12-29

- **Claude panes restored at startup get their hooks again.** The local
  listener started 300 ms after settings loaded, so a restored or
  auto-resumed Claude pane could spawn before it was up and run without
  hooks. It now starts as settings load.
- **DevDeck starts about 0.2 s sooner.** The updater and the HTTPS certificate
  generator now load when first needed instead of at launch (they were ~170
  ms of the main process's ~270 ms of module loading).
- **Closed split panes no longer stay in memory** (allotment 1.20.6: each
  closed pane's DOM, ~80 KB, used to be retained until quit).
- **Mission's Approve and Deny ignore a click that lands as their tile moves**,
  like the Live board's: one pair of buttons now serves both, re-armed for
  0.6 s when the tile's question or position changes (including moving
  between Live board groups).
- **A run DevDeck could not price says "not priced", not "$0".** Pricing
  reads Claude Code transcripts, so a Codex, Gemini or shell-agent session
  found none and was recorded as an exclusive $0 that paid into the total.
  It is now recorded as unpriced, the row reads "not priced", and a
  headline with nothing priced under it says the same. Records already
  written that way are re-read as unpriced. A board card whose tokens are
  all from a model with no price is recorded the same way.
- **The Remote and MCP port fields only accept a usable port.** Remote
  saved 99999, and 0 from an emptied field; MCP snapped an empty field back
  to 8787 and restarted a running listener on every keystroke. Both now
  commit on blur or Enter, refuse anything outside 1024-65535 in words and
  keep the stored port. Esc with a draft cancels it instead of closing
  Settings. Main refuses an out-of-range port too, a bad saved
  port loads as the default, and MCP restarts are debounced like Remote's.
- **Every Settings field has a name.** Labels are tied to their controls,
  so clicking "Minimap" toggles it and a screen reader reads the setting
  rather than "checkbox, checked"; the unlabelled fields in card rows
  (names, step titles, gates, triggers, routing rules) carry one too.
- **A Settings section opens at its top**, not at the scroll offset the
  previous section was left at.
- **A pipeline step whose agent was removed says so.** The step's agent
  menu fell back to showing your first agent, a target the run would not
  use. It now shows "Removed agent (id)" with a warning under the step, and
  the run reports "its agent was removed" instead of "no session". Routing
  rules and Default agent name a removed agent the same way.
- **Settings copy that was untrue or internal.** The DevDeck MCP server has
  its own heading above the per-project list, its switch is labelled "Serve
  to agents" with the state beside it, and "Add to this project" is no
  longer an accent fill and says why it is off (no token until the server
  has run once). "Remove from project" now confirms. The device list only
  points at a QR code when there is one, the Models copy names your real
  first agent, the Resume-by-id placeholder is no longer clipped, and the
  Default agent hint is plain English.
- **Facts stopped spending the accent.** AI usage's BY AGENT / BY PROJECT
  bars and the identifiers in Settings prose are ink, not accent.
- **The pipeline bar tells running from blocked.** Its stripe, icon,
  progress and gate note were all accent whether the run was working or
  waiting on you; a running pipeline is now drawn in ink, and the accent
  stripe plus "waiting for you" mark a checkpoint. The step timeline opens
  from a real button (keyboard-reachable), its marks are icons rather than
  Unicode glyphs, and Stop / Continue are capitalised.
- **The phone says when it is offline, and stops offering answers.** When
  the connection dropped, the session list kept "working" and "needs you"
  at full strength and Approve stayed live under a status word one pixel
  wide. Now the list dims under "Not connected. This list is from 14:02 and
  may be out of date.", the terminal view shows a strip above the question,
  and Approve/Deny, Send and the keys are disabled until it reconnects; a
  key typed into the terminal meanwhile says "not sent" instead of
  vanishing. The dated list stays until a fresh one arrives.
- **The phone no longer says "No projects yet" while it is still loading**,
  and says "Not connected yet" when it never connected.
- **Phone accessibility.** Pinch zoom works again (text fields are 16px, so
  focusing one no longer zooms the page on iOS), session rows are buttons
  (reachable from a keyboard or switch), every icon-only key has a name,
  the attach button is an icon rather than an emoji, the status dots stop
  pulsing under reduced motion, and Approve keeps a border in high contrast.
- **Windows high contrast keeps "which one" visible.** Under forced
  colours the selected tab, Tabs/Grid, the active view key, the focused
  pane and the deck key's stripe all disappeared, along with the status
  dots. They now take a Highlight outline or stripe, and the dots keep
  their filled / diamond / bar shapes in system colours. The six skins are
  unchanged.

## 0.26.1 - 2026-12-29

- **Closing a terminal no longer leaves a process behind.** Every closed pane
  left its `conhost.exe` running until DevDeck quit (60 closes: 63 strays,
  ~0.85 MB private each). The pane is now killed before its process tree is
  walked, and child processes a pane started (a dev server, a `ping -t`) are
  still ended with it - checked in 20 of 20 rounds.
- **Approve and Deny on the desktop answer only the question you saw.** They
  used to type their keys straight into the agent, so an answer drawn from a
  screen up to a second old could land on the next question. They now go
  through the same check the phone's do: main refuses an answer whose screen
  moved on, that belongs to another session or was already given, and says
  so. On the Live board the buttons also ignore clicks for 0.6 s after the
  row under them changes or moves.
- **One blocked session gets one verdict everywhere.** The deck's status
  word, its strip count and Mission's sentence are read from a single
  function, so a session that is asking is not also "stalled" in one place
  and "waiting" in another. A question DevDeck parsed out of the terminal
  raises the deck key's dot to "needs you", the same as Mission's tile.
- **Board cards say what their agent is.** A card in Doing or Review carries
  a "stalled · silent 2m" or "not running" flag beside its dot, Jump reads
  "Open to start" for an agent that is not running, and a non-Claude card no
  longer claims "Activity is shown for Claude Code agents only" while it works.
- **"Starting…" waits for the Dispatch confirm.** Cancelling the dialog no
  longer leaves a card that says it is starting, and Ctrl+1-5 no longer
  switches view behind an open dialog.
- **Deck keys are named once.** A task tab is named after the task without a
  numeric suffix, and a compressed key shows only what tells it apart from
  its neighbours (FAKEB 1, FAKEB ADD). The bar compresses when its keys
  actually overflow, not at a fixed count.
- **First run is honest about what can run.** Run says "Open a project first",
  the palette lists only commands that work without a project, repeated view
  keys reuse one toast instead of stacking them, and the welcome says you can
  drop a folder anywhere in the window.
- **Search says when it could not search.** A missing folder or a git failure
  is listed in the footer and in the empty state instead of reading as "No
  matches", a per-project or total cap is disclosed, and the match is marked
  in each line.
- **The editor and the terminal strip work from the keyboard.** The file tree
  is a tree (arrows, Home/End, Enter), editor and terminal tabs are tablists
  with one tab stop (arrows, Home/End, Delete closes), close buttons are
  named, and the Markdown modes are buttons.
- **Focus on the Live board can answer the session it shows.** Approve and
  Deny sit under the focused session's header when it is asking.
- **Mission keeps its last change count** while it rechecks, instead of going
  back to "Checking…" every time you return.
- **Toasts stop framing themselves in the accent**, and a focused accent
  button is ringed in the text colour so the ring shows against its own fill.
- **Sumi keeps its own accent.** A profile saved without an accent loaded with
  Slate's instead of the theme's.
- **Esc closes the window on top, not the one under it.** With `F1` open over
  Settings, Esc closed Settings and left the shortcuts up.

## 0.26.0 - 2026-12-29

- **A terminal flooding output costs the app half the CPU it did.** Main kept
  copying its 256 KB replay buffer and re-cleaning the agent-watch tail for
  every ~180-byte chunk ConPTY delivers. Six panes printing 27 MB kept main
  busy for 6.5 s; now 3.1 s. Replays are the same size as before.
- **The accent left the editor's syntax and follows your pick to the cursors.**
  Keywords, operators and tags are blue and function names plain text, so the
  accent is no longer spent on every line of code. The terminal and editor
  cursors take the accent you picked instead of staying amber.
- **Slate's terminal yellow is a gold of its own.** It used to be the accent
  itself, so npm and git warnings and the editor's numbers painted it. Washi's
  bright yellow moved further from its copper accent for the same reason.
- **The accent swatches have names** (amber, sky, copper…) for a screen reader
  and in their tooltip, and the custom colour picker is labelled.
- **Todo cards stop shouting.** Dispatch is outlined at rest and fills only on
  the card under the pointer or keyboard focus. The move buttons say where
  they go ("Move to Review", "Move back to Doing"), and the card's buttons stay
  on one line at narrow widths.
- **The editor's "→ Agent" explains itself when there is no agent yet.** It
  stays hoverable and focusable with its reason, and clicking it opens the
  deck's launch popover.
- **The Changes modal marks the file you are reading** with the list-row
  stripe (it was invisible on Washi). The "AI" label and hunk headers no
  longer use the accent.
- **The terminal launcher scrolls at the window's edge** and centres a short
  row of cards under its heading.
- **Find in terminal sits inside the pane it searches** in a split or the Grid,
  under that pane's header, instead of covering the last pane's buttons.
- **Empty states put the ensō above their text**, so its ring no longer runs
  through the words.
- **A split pane has one name everywhere.** The deck, the palette, the Live
  board, notifications and "Closed …" toasts now call it what its pane header
  does ("shell 3 · pane 2", not "shell 3 (2)"). The palette marks the focused
  session "current".
- **The deck's git corner is never blank**: it says "reading git…", "not a git
  repository", "no commits yet", "couldn't read git" or "folder not found"
  where the branch would be.
- **Settings' remove buttons name what they remove** ("Remove api-server",
  not a list of identical "Remove"s) for a screen reader.
- **Settings hints sit under their own field**, not halfway to the next one.
- **The palette offers only what the launcher would**: a script the project's
  package.json lacks is not listed, and commands read "Run Dev server" rather
  than "New Dev server session". Project rows keep the folder name whole and
  say "4 terminals".
- **Copy fixes**: the Live board says "1 project", Settings → Git points at the
  deck rather than a status bar that no longer exists, and the Editor's empty
  state says what the tree's M and N letters mean instead of naming Monaco.
- **Buttons that show only a symbol have a name** for a screen reader: 27 of
  them had just a tooltip, which is not read out.

## 0.25.2 - 2026-12-29

- **Large scripts no longer cost ~170 MB.** A TS/JS file over 400 KB opens with
  its colours but without TypeScript's language service (no error checks,
  hovers or completions), and the tab bar says "Large file: colours only". A
  1.9 MB .ts now adds ~35 MB instead of ~170 MB, and closing it gives most of
  that back.
- **The Terminal grid leaves no hole**: the last card widens over the empty
  cells of its row (7 cards in 3 columns used to leave two blank cells).

## 0.25.1 - 2026-12-28

- **The Tasks board's switches fold behind "Dispatch settings"**, with one line
  that always shows their state ("Doing starts nothing · shared checkout").
  Empty Doing, Review and Done columns say what goes in them.
- **Settings is wider and taller**: a command line is no longer cut at about 22
  characters, Command takes its own full-width row, and the nav fits without a
  scroll of its own. The "Agents" nav item is named "Startup commands", like
  its page.
- **An empty folder says "Empty folder"** in the Editor's tree (or that it
  couldn't be read), and the Scripts popover with nothing to run says so and
  offers "Add a command".

## 0.25.0 - 2026-12-28

- **No more stray "PS C" line in split panes.** A split lays its panes out in
  two steps, and a shell started in between drew its first prompt about 18
  columns wide. A new pane now waits for its size to settle (60 ms, at most
  400 ms) before starting its shell.
- **The tab strip says when tabs are out of view**: a fade at the hidden edge
  and a "+N" button listing them.
- **A tab's right-click menu has the deck key's verbs** (new session in a
  worktree, Copy resume command, Restart when stopped) plus **Close others** and
  **Close to the right**, behind one question.
- **The launch popover no longer warns in red about sessions that aren't
  running**, and in a folder that isn't a git repository it says so instead of
  offering a worktree.
- **Mission**: a session that hasn't started says "Not started - open it to
  run." instead of "…", and no longer grows a Review button.
- **"Start all" instead of "Resume all"** when none of the waiting sessions can
  resume a conversation. The palette marks the current theme and style.
- **Much lower idle CPU while agents work.** The working dot pulsed forever and
  kept the GPU busy: 6-10% of a core with nothing else happening. It now pulses
  three times and then stays lit, and a waiting key breathes four times. With 1
  or 5 working agents the app idles at about 1.3% of a core.
- **The Editor frees a closed file's memory.** Every file opened in a session
  stayed loaded until quit; closing a tab now releases it (about 20-25 MB for a
  2 MB TypeScript file).
- **Mission spawns fewer processes.** The ports check (tasklist, docker,
  netstat) ran every 8 seconds even with its section collapsed. It now polls
  only while the section is open, and otherwise checks on entry and on focus.

## 0.24.1 - 2026-12-28

- **Resume works for "Claude (no permission prompts)".** That preset - the one
  most sessions run - shipped with no resume settings, so Resume, auto-resume
  after a restart and Copy resume command never appeared for it, even though
  every conversation id was being recorded. It now resumes with
  `claude --dangerously-skip-permissions --resume <id>` (or `--continue`).
  Any Claude preset with extra flags gets the same, and existing installs are
  repaired once on the next launch.
- **A permission-bypassing preset never resumes a guessed conversation.** Only
  a conversation DevDeck recorded for that pane resumes by itself; otherwise the
  pane asks, and says the conversation would continue with prompts off.
- `--permission-mode bypassPermissions` is now recognised as bypassing
  permissions (risk marking, resume rules), like `--dangerously-skip-permissions`.

## 0.24.0 - 2026-12-27

- **Split panes say which is which.** Each pane of a split tab has a slim
  header: its status dot, its own name ("shell 1 · pane 2"), the agent badge when
  the name doesn't say it, and Zoom / Close buttons. A lone pane has none. Grid
  cards use the same header, and its buttons can now be reached by keyboard.

## 0.23.0 - 2026-12-27

- **The deck strip counts what needs a look.** After a project's name:
  "1 needs you · 2 working", in that order; nothing when every session is idle.
- **Terminal tabs name their agent** with a badge when the tab's name no longer
  says it (a renamed tab, a worktree branch). "claude 1" gets no badge.

## 0.22.0 - 2026-12-27

- **One launch popover.** The caret beside "+ <agent>" now opens one popover for
  everything you can start: any agent (with model, a new git worktree, or Resume),
  and below it your saved commands, SSH hosts, shells and pipelines. It replaces
  the separate "Shells, agents & SSH hosts" menu. The deck's "+" opens the same
  popover, and on the active project it now offers a worktree too.
- **Right-click a deck key** for that session's verbs: Go to session, Rename,
  Restart (when it has stopped), New session in a worktree, Copy resume command,
  and Close.

## 0.21.3 - 2026-12-27

- **Windows PowerShell no longer drops characters your keyboard can't type.**
  Box drawing, arrows, check marks and similar symbols typed or pasted into a
  Windows PowerShell 5.1 pane used to vanish from the command line, because
  its line editor (PSReadLine 2.0) discarded them. DevDeck now sends each one
  as a key event carrying the character. Plain text is sent as before. Emoji
  are still lost in Windows PowerShell 5.1; PowerShell 7 handles them.

## 0.21.2 - 2026-12-27

- **Typing in Windows PowerShell after a resize no longer overwrites the
  prompt.** PSReadLine 2.0, which ships with Windows PowerShell 5.1, kept a
  stale input position when a pane got wider. DevDeck now starts Windows
  PowerShell with a small handler that corrects that position while the
  prompt is idle; it sends no keystrokes and does nothing for PSReadLine 2.2
  or later. A key typed in the first ~0.3 s after a resize can still land
  in the old place.

## 0.21.1 - 2026-12-27

- **Closing a terminal that is still running something asks first.** A tab,
  pane or the window whose shell is running a dev server, a build or
  `ping -t` names what would be stopped, because Undo reopens the shell but
  not the process. An idle shell still closes at once.
- **Security:** the Ideas agent's process cleanup runs taskkill from System32,
  never a copy in the current folder.

## 0.21.0 - 2026-12-27

### Fresh-eyes audit: colour, tooltips, terminal, first run

- **Brighter colours.** The accent swatches, editor and terminal palettes are
  brighter in Sumi, Washi and Slate. A contrast test now fails any text pair
  too faint to read.
- **Tooltips are never cut off or covered.** They render above everything and
  flip or shift to stay on screen. Every popover and menu closes with Esc or a
  click outside, and that click is not swallowed.
- **Terminal.** Closing and undoing a tab acts on the right tab. Git Bash is
  found wherever Git is installed, and its path can be set in Settings. Font
  size has bounds. A restored terminal keeps its output without blank padding.
  Ctrl+K and Ctrl+O reach the shell when a terminal has focus (the palette is
  Ctrl+Shift+P there). New scrollback setting; Find shows a live match count.
- **Editor syntax colouring works**, in each theme's colours.
- **Mission loads straight away**, and its project names open the project.
  The project name in the top bar lists your projects.
- **Glossary** (Shift+F1): one line for each of DevDeck's terms.
- **Open PR** on a repo with no remote explains why instead of showing a git error.
- **Discarding changes asks in the app**, not in a system dialog.
- **The menu bar hides until you press Alt**, and the title bar and window
  background follow the theme.

### Security

- Git and system tools (reg, tasklist, netstat, taskkill) run from absolute
  paths, never a copy planted in a project folder.
- A repository's own config can no longer run programs during DevDeck's
  automatic status, diff and log reads, including through submodules.
  Removing a worktree that contains submodules asks first.

### Known issue

- In Windows PowerShell 5.1, typing right after a resize can overwrite the
  prompt. This is PSReadLine 2.0's bug; updating PSReadLine or using
  PowerShell 7 avoids it.


## 0.20.0 - 2026-12-26

- **Hold Ctrl+Shift+K to see your recent projects.** Keep holding and tap K to
  walk back; release Ctrl to switch, Esc to stay. A quick tap still just flips
  to the previous project.
- **Agents waiting in other projects show on the project button.** A dot and a
  count beside the project name, and the same marker on that project's row in
  Ctrl+K and the recent-projects list. It clears when you visit the project.
- **Tasks is a view key again** - the fifth key on the deck, `Ctrl+5` - instead
  of an entry in the More menu.
- **Match system light / dark.** Settings > Appearance can follow Windows:
  Washi in light mode and your chosen dark theme (Sumi or Slate) in dark mode,
  switching as soon as Windows does. Off by default.
- **Projects at rest on Mission.** Every project with no agent running shows
  one line: branch, commits ahead/behind its upstream (as of the last fetch -
  DevDeck never fetches), and the last commit with its age.

## 0.19.1 - 2026-12-26

### Interface fixes from a hands-on review

- **Launch cards only offer commands the project has.** The cards, the launch
  menu and the Run button now share one check, so a folder without a
  package.json no longer offers `npm run dev`, and a missing script is not
  offered. A package.json that will not parse says so instead.
- **Terminals fit their pane.** The last columns are no longer cut off (the
  Modern Pro style's letter-spacing reached the terminal), grid cells fill the
  width, and the focused pane in a split is clearly marked in every theme.
- **Restart keeps the old output** with an "exited with code N" line, also after
  a split or grid change. Exit notices state the exit code.
- **Panes are named** by folder or running command instead of "shell N"; the
  paste confirmation shows its preview on its own line, with a line count, and
  no longer covers the prompt.
- **Activity drawer** closes on Esc (also from a terminal) and no longer covers
  the deck; Scripts and More stay usable above it. Popovers stay on screen.
- **Projects:** the project menu has its own icon instead of a switch-looking
  chevron, Ctrl+K shows the end of each path and marks the current project,
  and "Appearance..." is now "Icon & colour...". The first-run screen lost its
  duplicate button and misleading lines.
- **Browser** opens to a blank page ("Enter a URL or press Ctrl+L") or the
  project's last page, not google.com, and hides cache-busting URL parameters.
- **Changes view** shows hunks with line numbers instead of raw git headers,
  says "new"/"modified", and marks Discard as destructive. The editor's file
  tree shows changed files.
- **Settings** sections are grouped; theme names no longer imply a style.
  The Task board explains its auto-start toggles and their cost; AI usage
  shows "0m" at zero sessions.

## 0.19.0 - 2026-12-25

### Performance

- **About 47 MB less memory at startup.** The Browser panel now loads the first
  time you open it, instead of loading a hidden page at every launch
  (idle 153 MB to 106 MB, one fewer process). Once opened it stays loaded.

### Terminal copy and paste

- **Every paste route behaves the same.** Ctrl+V, Ctrl+Shift+V, Shift+Insert and
  right-click all paste once, through the same path. Pasted text can no longer
  end a bracketed paste early and run the rest as if typed.
- **Ctrl+C copies selected text** and interrupts only when nothing is selected,
  like Windows Terminal. A failed copy keeps the selection and sends nothing.
  Turn it off in Settings > Terminal.
- **Files and images paste as paths.** Copying files in Explorer pastes their
  paths; an image on the clipboard is saved as a PNG in your temp folder and
  its path is pasted. Pastes over 5 MB are refused rather than cut short.
- **Multi-line pastes ask first** in a shell that would run each line
  (Settings > Terminal > Confirm multi-line paste). Copied text loses trailing
  padding and, when every line has it, Claude Code's box border.
- **A long paste never holds the pane.** Pastes over 8 KB are fed in at the
  speed Windows' console accepts them (about 12.5 KB/s). Typing during that
  stops the rest of the paste at once, and the key you pressed is not sent;
  Ctrl+C stops it and interrupts. A toast says how much of the paste was sent.
- **Nothing claims "sent" when a paste swallowed it.** While a paste is going
  into a pane, approval buttons, broadcast and phone answers are refused with
  a reason and stay answerable, instead of being dropped. When a paste is cut
  short the notice says what was not sent: your key, a second paste, or other
  input.
- **Pasted paths are quoted for the pane's own shell** (single quotes in
  PowerShell, double quotes in cmd), using the shell the pane started with even
  if the default changes later. A path no quoting makes safe asks first.

## 0.18.0 - 2026-12-23

### Fixes

- **Search finds new files.** Project search only looked at files git already
  tracked, so a file you had not committed yet, or any project that is not a git
  repo, returned nothing. It now includes untracked files (ignored ones stay
  out) and searches non-repo folders directly.
- **Ctrl+K picks the command you typed.** Typing `Reopen` and pressing Enter
  ran Live board, whose long title happens to contain those letters in order.
  Commands whose title is, starts with, or has words starting with what you
  typed now come before scattered-letter matches, and Enter goes to the best
  match. Sessions and projects keep their own order.
- **Ctrl+K's focus ring covers the whole search row** instead of stopping short
  of the Open folder button.
- **Closing with unsaved Editor edits asks first.** Closing the window, File >
  Exit and Restart & install used to discard unsaved files without a word. They
  now say how many files are unsaved and which, in the same dialog as the
  running-agents question when both apply. Esc and Enter cancel. Install when
  agents are done also waits until every file is saved.

### Performance

- **Faster start.** The code editor now loads the first time you open the
  Editor view instead of on every launch: the startup bundle is 1.7 MB instead
  of 6.3 MB. The first visit to the Editor takes a moment longer (about 0.15 s).

### Terminals

- **Splitting a pane no longer wipes its output.** When a shell's prompt was
  wider than the half it was split into, the pane kept only a fragment of the
  prompt, and that fragment was what got saved and restored next launch. The
  cause was a split briefly telling the shell its pane was 2 columns wide,
  which made Windows' console throw away everything that no longer fit. DevDeck
  now never sends a size that small, so the output stays, on screen and in the
  saved copy.
- **Heavy output costs less CPU.** Output from one pane is sent to the window
  in batches of a few milliseconds instead of piece by piece: a 30,000-line
  burst went from about 30,000 messages to about 800. The first output after a
  pause (such as the echo of what you type) is still sent at once; during a
  burst, output waits at most 8 ms. A pane's last output always arrives before
  the "process exited" line.

## 0.17.0 - 2026-12-23

### Closing and updating

- **Restart & install asks first.** It used to stop running agents without a
  word. Now it asks the same question as closing the window, and offers
  **Install when agents are done**: the update waits until every agent has
  reported finishing its turn (Claude's Stop hook), then restarts. An agent
  that hasn't reported since it started (hooks off, or never given a prompt)
  keeps it waiting until you close that pane. Stop waiting from the toast or
  Settings > About. After the restart, Resume all brings the agents back.
- **Keep running (minimize)** in the close dialog minimizes the window instead
  of closing it. Agents keep running only while DevDeck is open: an update, a
  crash or a reboot still stops them. Esc and Enter still cancel.
- **File > Exit asks too.** It used to quit past the "agents still running"
  question; it now closes the window the same way the X button does.

### Worktrees

- **New worktrees get your ignored setup files.** If the repo has a
  `.worktreeinclude` (gitignore syntax; the file Claude Code and Orca also read),
  a worktree DevDeck creates gets a copy of the matching files git ignores,
  such as `.env`. Tracked and non-ignored files, links, and anything over
  1 GiB / 20,000 files are not copied, and existing files are never overwritten.
  The activity feed says what was copied and what was skipped, with the reason.
  Without the file, nothing changes.

## 0.16.0 - 2026-12-21

### Projects and terminals

- **Rename and pin projects.** A project can have a name other than its folder;
  pinned projects sit at the top of Ctrl+K. Pins replace project groups.
- **Split with an agent.** The caret beside Split right lists your agents, and
  Ctrl+Alt+\ splits with the primary one. The new pane is a tracked session with
  its own deck key and name.
- **Resume all** resumes the restored agent panes DevDeck can match to a
  conversation; the rest keep their own card.
- **Shell output survives a restart.** A restored shell pane shows its last
  output, dimmed, above a "New session" rule. Agent panes are never saved.
  The output is stored as plain text in DevDeck's folder until the pane is
  closed; Settings can turn this off.
- **Layouts** get a name, Open replaces the current tabs after saying how many
  running sessions it will close, and Delete can be undone.
- Split and zoom say why they are disabled; the tab menus work from the keyboard.

### Models

- **Pick the model when you launch** a Claude session, from a short "Models you
  use" list. The AI settings page is merged into Agents.
- **The model that actually ran** is shown on the deck key and Mission tile,
  read from the session's transcript, or "model not reported yet".

### Phone

- "+ Agent" starts your primary agent, and a phone launch no longer moves the
  desktop's project or its send-to-agent target.
- The phone uses the desktop's status words, including "not running".
- Removed from the phone: the HTTP tab, saving files, and the AI prompt box.
  The pairing token is masked in Settings.

### Fixes

- Ctrl+Shift+Enter can no longer start two sessions on one press.
- Ctrl+Shift+K returns to the right project after launching from another
  project's "+".

## 0.15.0 - 2026-12-20

### Review, cost and housekeeping

- **Comment on diff lines.** In Changes, click a line (or shift-click a range)
  and write a comment. Comments queue on the diff, and "Send to agent" sends
  them all in one message to the agent working in that folder. A card in
  Review goes back to Doing. Nothing is sent to a pane that has closed or
  stopped, and your comments are kept.
- **What each card cost.** Board cards show their own Claude session's tokens
  and an estimated cost (`2.1M tok · est. $1.23`), with a total in the Board
  header. It is read from Claude's local session logs: no keys, no network.
  Prices are updated, including the higher price of 1-hour cache writes, so
  the Usage panel's figures change too. A model without a known price shows
  tokens only, never "$0.00".
- **Worktree housekeeping.** Each worktree shows its disk size and whether its
  branch has anything not yet in main. A clean, merged worktree can be
  removed in one click. Anything else lists what would be lost and asks
  first. Linked folders such as a `node_modules` junction are unlinked, never
  emptied. Worktrees that are locked in git or have an open pane are never
  removed. Removing a worktree with uncommitted changes now always shows a
  confirmation that names what will be lost.
- **Collision note.** A running card shows when a file it changed was also
  changed in another running card's folder. It never blocks.
- **Mission headline.** One plain sentence ("Two agents working, one waiting on
  you") replaces the agent counter.
- The diff view no longer joins characters in the Washi theme's code font.

### Claude reports its own state

- Claude panes that DevDeck starts can now tell DevDeck themselves when they
  are working, waiting for you, running sub-agents, or done. Your own Claude
  hooks keep working, and nothing is written to your Claude settings.
  DevDeck asks once before turning on its local listener, which only accepts
  connections from this computer.
- Board cards show that live progress and move to Review when Claude says it's
  done, not after a few seconds of quiet. Pipeline steps wait for the same
  signal. Codex and custom agents keep the old quiet-based behaviour.
- Each pane gets its own credential, so one pane can't report for another.
  The credential is replaced every time the listener restarts, and DevDeck
  tells you which panes need restarting to keep reporting.

### Ideas

- Automatic Ideas runs are now off by default. **If you had them on, tick
  "Generate automatically" again**: the old setting couldn't tell "chosen" from
  "never touched", so it is reset. Generate still works on demand.
- The list of DevDeck features the Ideas agents get is now checked by a test,
  so they stop proposing things DevDeck already does.

### Fixes and hardening

- A board card started with Claude Code or Codex now passes its task on the
  launch line (`claude 'Task: …'`) instead of typing it in afterwards. In a
  folder Claude hasn't seen, the task used to land in the "trust this folder"
  question and be lost; now the question comes first and the task runs once
  you trust the folder. Other agents still get the task typed, but DevDeck
  stops and tells you if an approval question appears first.
- Browser comments: an element pick can no longer be faked or rewritten by the
  page, and a pick never clears the note you're typing. Page console errors
  and network addresses sent to an agent are cleaned and length-capped.
- Changes → Review / Explain only pastes the diff into an agent that accepts
  pastes safely; otherwise it asks the agent to run `git diff HEAD` itself.
- Removing a project clears its Browser state. A dev server the Browser
  started isn't restored as a plain shell after a restart.
- Ideas: "usage recording began" shows the real start; a failed run says when
  `NODE_OPTIONS` was not passed to the agents.
- Board: a finished card no longer picks up a new session after a restart, and
  a timestamp in the future can't make a card look active forever.

### Browser: preview your dev server

- The address bar works like a browser's. `localhost:5173`, `127.0.0.1:3000`,
  private network addresses and names like `myapp.test` open over http. Other
  domains open over https, and anything else is a Google search. Recent
  addresses you actually loaded are suggested as you type.
- Addresses that aren't web pages (`file:`, `javascript:` and the like) are
  refused, typed or from a link on a page, and the field says so.
- Next to the address, **Local** marks a page on this machine or network, a
  lock marks https, and **Not secure** marks any other http page.
- If a local address doesn't answer yet, a waiting screen replaces the error.
  It checks every 1.5 seconds for up to 10 minutes and loads the page by itself
  as soon as the server comes up. If the wait ran out while you were in another
  view, it tries once more when you come back to Browser.
- **Start dev server** on the waiting screen runs the project's dev script
  (from `package.json`, or a command you set) in a new terminal tab, without
  leaving Browser or changing the tab you were on in Terminal. Once it is
  running, the button becomes **Show dev server terminal**.
- The dev server tab doesn't start by itself when DevDeck reopens. It comes back
  as a plain shell, and the waiting screen offers Start again.
- Each project remembers its own page, including one it is still waiting on.
- Ctrl+L focuses the address bar. In the Browser view, Ctrl+Shift+R reloads
  without the cache.
- **The Browser panel now uses its own session, so you have to sign in to
  sites again.** Cookies and site data from earlier browsing are not carried
  over.

### Ideas: what to build next, from how you actually use DevDeck

- DevDeck keeps a small local log of which screens and actions you use. It is a
  fixed list of named events, never text you typed. Settings → Ideas can delete
  it.
- **Ideas** (deck menu) runs a short pipeline on your own Claude sign-in. An
  anonymised brief is written from that log, the crash log and, if you allow it,
  your own recent Claude prompts. Four proposers suggest improvements from
  different angles, a reviewer checks them against the evidence and picks and
  ranks a shortlist, and a director rules on whether each one fits DevDeck. A
  run took about 1.5 minutes and 57k tokens in testing.
- Automatic runs are **on by default**: about once a day, 3 minutes after
  DevDeck starts, if the last run is more than 20 hours old, at low priority.
  The first automatic run waits until DevDeck has recorded 3 days of usage,
  unless you press Generate now before then. Settings → Ideas turns it off.
- Each idea can be accepted, saved for later or dismissed. Its evidence shows the
  anonymised observations it cites. Accept turns it into a Task board card with
  its notes. Dispatching that card sends only the title.
  Dismissed ideas are remembered so they don't come back.
- **Privacy:** before anything else sees the brief, project, folder and personal
  names in it are replaced with "[name]". An observation that can't be cleaned
  reliably is dropped, and the report says how many were changed. Only the
  market agent can use web search, and it sees only the usage part of the brief
  and your reasons for dismissing earlier market ideas.
  None of the agents can use your hooks, MCP servers, memory or settings.

### Reach DevDeck from any network (experimental)

- New **Anywhere (Microsoft Dev Tunnels)** option under Settings → Remote →
  Network. Install the CLI once (`winget install Microsoft.devtunnel`), sign in
  with GitHub or Microsoft, and open the link on your phone signed in to the
  same account. No app on the phone, and nothing is opened on your Wi-Fi.
- The tunnel is private to your account, and the pairing token is still
  required. Microsoft runs the relay and can read the traffic; Settings says so
  before you turn it on.
- On every start, the port is recreated and access is reset for both the tunnel
  and the port. If anything anonymous is still allowed, DevDeck refuses to host.
  While the tunnel is up, its privacy is re-checked every 5 minutes, and it is
  stopped if it opened or the check keeps failing.
- A tunnel host left by a crashed run is stopped at the next launch.
- Settings counts connections that came over the tunnel, to judge whether
  peer-to-peer is worth building next.

## 0.14.1 - 2026-12-10

A point release, tagged but never published: it shipped as part of 0.15.0. 0.15.0 keeps the scope its spec gave it (window chrome, the
Mission headline, agent hooks), and none of that is in here.

### A restored pane comes back to its own conversation

- A restored agent pane resumes the conversation it was having, by id: from the
  one exact hook match DevDeck recorded, or from the only transcript nobody else
  can claim. When it can't prove which one is yours, it asks and names the
  candidates, instead of `--continue` picking the folder's newest.
- Undo after closing a pane reopens that pane's conversation, not the folder's
  latest. An agent that can't resume says it started fresh.
- Settings expose auto-resume and the per-preset resume-by-id template.

### The phone is a usable terminal

- Pairing works from an installed iPhone home-screen icon, and the key bar sends
  real keys instead of literal escape text.
- Opening a tab the desktop hasn't started yet starts it, says when it is
  starting or has exited, and holds what you type until it is ready.
- A port already in use is reported, not a crash; starting and stopping Remote
  quickly no longer races.

### Fixed: things that could lose work or show something untrue

- **Removing a worktree asks first** when it holds uncommitted files or open
  terminals, and names them. It used to run `git worktree remove --force` on one
  click.
- **Destructive confirmations start on Cancel** and ignore a bare Enter.
- **The Editor and Browser follow the active project.** Each project keeps its
  own open files (unsaved edits included), page and unsent comments; before,
  project A's files stayed open, and saveable, beside project B's tree.
- An unreadable `workspace.json` no longer hides intact projects behind the
  first-launch screen.
- Mission says it is checking for changes until git answers, instead of "No
  uncommitted changes".
- The dead-terminal bar names the cause: never started, killed by antivirus as
  it started, or exited with a code. It offers Terminal settings when Restart
  would just fail again.

### Interface

- **A desktop notification when an agent finishes while DevDeck isn't
  focused:** one per session per absence, its own toggle, on by default.
- **Overview is now Mission's Live board,** opened from Mission or the palette.
  Terminal's layout control is a labelled Tabs | Grid toggle.
- **The topbar caret opens the project menu** (environment, saved commands,
  appearance, MCP servers, groups, remove). It used to open the palette.
- **One name per action:** "Diff" for the diff and "Review with agents" for the
  paid reviewers (both were "Review changes"); Ctrl+K is "Find Anything" in the
  File menu too; the Tasks view names itself in the breadcrumb.
- **Legibility:** a 10px type floor and every UI size on the type scale; form
  fields have a visible border; every text colour clears 4.5:1 in every theme
  (status hues get text inks, Washi and Sumi/Slate faint text adjusted), and a
  test enforces it. Switching away from Washi no longer leaves its border colour
  behind. Buttons visibly press.


### The Work backend finally goes, minus the one part of it that was still running

- 0.14.0's audit of its own claims found the Work panel's backend still
  shipping: `src/main/work.ts`, `work:getConfig`, `work:saveConfig`,
  `work:test`, `work:items` and the `window.api.work` bridge, with no renderer
  caller since the panel was deleted. All of that is gone. Nothing else reached
  `work:*` — not the phone server, not the MCP tools, not the MCP server — so
  no route or tool leaves with it, and no production dependency or packaging
  glob changes (the module used only Node built-ins), which means the 0.14.0
  artefact is unaffected.
- **`createAzurePr` was not dead.** It is registered as `pr:createAzure` and
  the PR modal calls it on every Azure DevOps remote, so deleting `work.ts`
  wholesale would have broken pull-request creation. It survives as
  `src/main/azurepr.ts` with the Jira and work-item halves stripped out.
- **Your saved credentials are orphaned, not pruned** — the same ruling the
  panels got. `work.json` in userData still holds whatever was saved, and
  nothing writes it any more, so a downgrade finds it intact. The honest
  consequence: an Azure PAT saved before 0.14.0 still creates pull requests,
  and an install that never saved one now has no way to, because the screen
  that saved it is gone. The "no PAT" message says that instead of pointing at
  a settings screen that no longer exists.
- A new check, `tests/bridgeReach.test.ts`, asserts every group on the preload
  bridge is reached by the renderer. It is the narrowest rule that would have
  caught this one, and it was proven by re-adding `window.api.work` and
  watching it fail.

## 0.14.0 - 2026-09-12

A private beta build: one maintainer, Windows-only, self-signed. Nobody outside
this machine has run it. Two commits carry a **breaking change** — the deck
loses three panels and three keys, permanently, and this section says what that
costs before it says why. Around it: seven places the interface told a stranger
something that was not true, three proven security holes, a notifications
toggle that had delivered nothing for months, and the groundwork — an audit
gate, a security policy, an architecture boundary test — that the previous two
releases had been building toward without finishing.

### Breaking: the Database, API and Work panels are gone, and the deck goes from seven keys to four

- **The owner authorised this outright**, on the author's own usage rather than
  on the conditional beta test it had been pre-registered against: no
  `connections.json` has ever existed on the only machine that has ever run
  DevDeck, and `collections`, `gitAccounts`, `sshProfiles`, `routingRules` and
  `triggers` were all empty. Half the deck's stated justification was refuted
  by its own author. **This must never be written up as though users decided
  it — they were never asked.** `DbPanel`, `ApiPanel` and `WorkPanel` are
  deleted, and Database's and API's IPC handlers, preload channels, stores and
  every orphaned module underneath them go with them (`apiChain`, `apiTests`,
  `httpParams`, `curl`, importers, exporters, chain variables) — but **not
  Work's; see the correction below.** Tasks is demoted out of the deck
  entirely, folding into More. The deck is now **Mission, Terminal,
  Browser, Editor** — `Ctrl+1..7` is `Ctrl+1..4`. Roughly 6,000 lines removed
  across the two commits that did this.
- **Production dependencies go from 9 to 5.** `pg`, `mysql2`, `mssql` and
  `node-sqlite3-wasm` are gone, with `@types/pg` and `@types/mssql` behind
  them. They were required eagerly at the top of main's bundle before
  `whenReady`, and requiring the four in isolation cost 830ms — nearly all of
  it `mssql`. **Measured after the fact, the cold start actually got ~320ms
  faster** (1743ms → 1423ms restored, n=3), with the phase those requires
  blocked dropping ~356ms: about 43% of the isolated figure, because that phase
  overlaps Chromium work that does not shrink with it. The 830ms was a true
  measurement of a require and a false prediction of a cold start, and it was
  repeated in two commit messages before anyone checked. Three lines of
  security debt leave with the drivers rather than being patched:
  `rejectUnauthorized: false` on the Postgres and MySQL clients and an
  unconditional `trustServerCertificate` on the MSSQL one, so the SSL
  checkbox that lied about verifying a certificate is gone, not corrected.
- **Five MCP tools are retired, and they say so.** An agent's tool list is
  read once per session, and a project's own `CLAUDE.md` can name
  `devdeck_db_query` across many sessions — so a call to a retired tool name
  answers with what actually happened to it rather than "Unknown tool", which
  would have told the agent the server itself was broken.
- **Upgrading loses three panels. It does not lose your data.** Settings keys
  belonging to the removed panels are orphaned, never pruned — an explicit
  ruling, and a downgrade gets them back. Honouring it required fixing a bug
  first: `settings.ts` destructured a fixed whitelist of keys and saved
  exactly that shape, so deleting the panels would have silently dropped a
  user's orphaned data on its next save — a prune-by-omission invisible to
  the typecheck and to every existing spec. A failing test caught it before a
  single store was deleted; the fix keeps and spreads the whole raw settings
  payload, with modelled keys taking precedence, so there is no whitelist
  left to drift the next time a panel goes.
- **Correction, 2026-09-15: the Work backend was not deleted.** This entry
  originally read "deleted along with their IPC handlers, preload channels".
  That was true of Database and API and false of Work. `src/main/work.ts`, the
  four `work:*` IPC handlers and the `window.api.work` bridge all shipped in
  0.14.0 with no renderer caller anywhere — dead code holding an encrypted Jira
  API token, an Azure DevOps PAT and a per-provider insecure-TLS toggle. The
  sentence is corrected in place rather than quietly reworded, because the
  release it describes is published. The surface is removed in the next
  version; one function in that file was never dead and stays (below).

- A stale packaging glob was found on the way: `asarUnpack` still named
  `node-sqlite3-wasm` after this release drops it, and nothing had ever
  checked those globs against `dependencies`. Every `asarUnpack` entry must
  now resolve to a real, installed dependency, proven by re-adding the stale
  glob and watching the check fail.

### Seven ways the interface lied to a stranger, found and fixed before one exists

Verified across seven separate QA passes in the running app, not read off the
diff.

- **Conflicts that were not there.** Mission handed every session its
  project's entire dirty-file list and called any file two sessions shared a
  conflict — so two sessions in one repo, or two worktrees of the same
  project, reported conflicts over files neither had touched. Ownership is now
  attributed only to paths changed since each session's own launch baseline.
- **Working, waiting and attention were one colour.** A rule painted the
  waiting and attention dots with the accent, and a later rule of equal
  specificity painted them straight back to the same clay for every state —
  measurably identical, `rgb(201,144,106)` all three. The distinction now
  lives in form as well as colour: waiting is a hollow diamond, because
  colour alone cannot carry this when accent-on-clay measures 1.01:1 in one
  theme.
- **Approve answered with nothing at all.** The keypress reached the terminal
  and always had, but nothing on screen changed — the click now says what it
  sent, on both surfaces that offer it.
- **A dead session read as alive on eleven different surfaces**, each reading
  the raw process status instead of the one derived state — a corpse listed
  under "Running now" in the usage panel, offered by an "Idle" preset
  selector, still answered "needs you" by the command palette. All eleven now
  call one derivation, and a source scan pins that nothing else may.
- **Seven view keys took a click and did nothing on first run**, because they
  started `disabled`, and a disabled control dispatches no click, hover or
  focus event at all — so the tooltip explaining what they were could never
  be reached the one time a stranger needed it. They are `aria-disabled` now:
  focusable, hoverable, and their explanation survives being clicked.
- **A glance erased attention permanently, not just visually.** Looking at a
  pane set `seen`, which made the pane repaint, which satisfied the very
  acknowledgement gate that `seen` was supposed to be judged by — so opening
  the tab you were being asked about silently cancelled the request forever.
  Per the owner's ruling that acknowledgement should dim the nag and not
  destroy the state, a seen session now keeps its place in every attention
  count while still truthfully showing that the agent wants you.
- **Five agent sessions all wore the identical `CLAUDE` pill.** The badge is
  now a short label derived from the session, not a fixed word.

### Desktop notifications, which had never worked

`Notification.permission` read `denied`, the constructor never threw, and
`requestPermission` resolved `denied` — so the toggle in Settings had
delivered nothing and reported nothing for months, on the one surface a user
reaches for after they stop watching the deck. Notifications are now sent
from the main process over IPC, where the browser permission model that was
silently blocking them does not apply.

### Three proven security holes

- **The SSRF guard let almost every embedded-IPv4 address through.** It
  checked only the `::ffff:/96` form and missed NAT64, 6to4, both compatible
  forms, and Teredo — and one existing test asserted that a Teredo address
  was reachable, which was a test asserting the bypass rather than catching
  it. The guard now inspects every IPv4 address a literal carries and blocks
  if any of them is blocked.
- **An unauthenticated 488KB synchronous file read, on the thread that relays
  every terminal byte.** `/xterm.js` was re-read from disk on every request,
  above the authentication check, on the same event-loop thread the pty
  relay runs on. It is now read once and served from a memoized buffer with
  an ETag.
- **The diagnostics record leaked the user's home directory path.** Only the
  account-name segment was folded, so the shell, the install location and
  which package manager was used all still leaked in a stranger's paste — and
  the leak was not clipboard-only, it was also being written into the on-disk
  crash log.

### Q1 and Q2

- **An agent CLI can now declare that it is blocked**, instead of DevDeck
  inferring that from pty bytes. Inference — silence, a bell, a screen-scrape
  — produced four distinct bugs in a single week; a hook posting to the MCP
  server DevDeck already runs locally states the fact instead of guessing at
  it, and Mission now shows the agent's own words rather than DevDeck's
  inference when one is available.
- **A Windows taskbar badge carries the same attention count** that Mission
  and the deck already show, so the count is reachable without the window
  being focused. It is a hand-encoded 16x16 PNG, because nothing in the main
  process can render one.

### Also in this release

- **A stalled session is jumpable, and the count now agrees with the click.**
  The attention count included stalls; the "jump to what needs you" control
  could not find one, because it filtered a narrower set. Both now read one
  assembly.
- **An `npm audit` gate a single maintainer can actually clear**, scoped to
  production dependencies and to advisories with a fix available — a
  no-fix advisory or a moderate transitive dev-only finding cannot be cleared
  by anyone, so gating on either just produces a permanently red build.
- **`SECURITY.md`**, written after actually enabling GitHub's private
  vulnerability reporting rather than pointing at a channel that did not
  exist.
- **An architecture-boundary test.** The one place a value import crossed
  from the renderer into main is now a guarded edge rather than a memory;
  the scan is proven against import type, dynamic import, and re-export
  forms, not just a plain `import`.
- **The accent is spent on one thing, not fourteen.** A single Terminal frame
  had been colouring roughly a dozen unrelated elements with the app's one
  accent colour, so on the surface that matters most it pointed at nothing in
  particular.
- **The Pages deploy mechanism**, which publishes `site/` and only `site/`,
  scanned to prove it references nothing under `docs/`, over the workflow's
  own scoped token rather than a long-lived branch or a personal one.

## 0.13.0 - 2026-09-07

The release that removes things. Six surfaces, 78 of the 84 skins, and one crash
that made the app unopenable. There is no new panel here; the largest single
change is a subtraction, and each section says what the thing cost to keep.

It is also the first build since **0.10.0** that anything outside this machine
could install. `0.11.0`, `0.11.1` and `0.12.0` were tagged and never published, so
one installer carries four versions — their entries are directly below this one
and are not repeated here.

### A project whose folder had moved took the app down, and kept it down

The worst defect this codebase has shipped. Opening a terminal in a project whose
folder had been moved, renamed or unmounted killed the main process — and the tab
that did it was persisted, so every later launch died before the UI loaded. The
only way back was to hand-edit files under `userData`. Three faults, fixed at
three levels.

- **The throw.** node-pty's Windows agent raises error 267 for a bad `cwd` from
  inside `_completePtyConnection`, and it does it *asynchronously* — so `pty.ts`'s
  try/catch, which exists for the synchronous missing-shell throw, never saw it and
  the throw reached Electron's fatal main-process dialog. The directory is checked
  before anything is spawned, and the failure is reported through the same corpse
  notice and exit event a real process death uses, naming the folder rather than
  sending you to fix a shell that is fine.
- **The trap.** A tab that never started was written to `workspace.json` like any
  other tab, so the next launch restored it and retried the same doomed spawn. That
  is what turned one crash into a permanent one. `pty:exit` now carries whether
  anything was actually started, and **only never-started panes are dropped** — a
  shell you ran and exited still comes back, because restoring the arrangement is
  the feature and a tab that did its job is not one that never opened. The
  un-persist writes immediately instead of through the usual debounce, since the
  failure it guards against is exactly the one where the app does not survive to
  flush a timer.
- **The backstop.** An uncaught throw anywhere in main used to produce Electron's
  "A JavaScript error occurred in the main process" — a sentence that names no
  cause, offers no action, and leaves nothing on disk. It is now written into the
  diagnostics record 0.12.0 added, and the app quits *through* the same teardown a
  normal quit runs, so pty trees, sqlite handles and the WS server are closed. It
  quits rather than continuing on purpose: nearly every store in main is
  load-mutate-save, and a throw between the mutate and the save followed by a later
  successful save writes a half-mutated object over a good file — the
  workspace-destroying failure this codebase already survived once. An unhandled
  promise rejection is recorded and is **not** fatal; registering that listener does
  suppress Node's default of re-raising it as an uncaught exception, which is a real
  behaviour change and is only defensible because the record makes the failure
  visible instead of silent. The dialog path itself is not proven — forcing a real
  main-process throw was not done.

### Six surfaces and 78 skins are gone, and that is the feature

Every UI change had to be verified against the skin matrix, and **84 combinations
is what made each one expensive**: a label change in this same round overflowed the
app's own minimum window in one style, and nothing short of measuring all twelve
would have found it. That cost was paid on every change, forever, for combinations
nobody has ever selected. The same argument, in a different currency, applies to
each deleted surface: it is code that has to keep working, in a file somebody has
to read, for a job something else already does.

- **84 skins → 6.** Slate (default), Washi (light) and Sumi — the stated wabi-sabi
  north star — across Modern Pro and Wabi-sabi. Ten styles and four themes deleted,
  Aurora Glass, Neo Holographic and Kinetic Minimal among them; a recorded
  product-identity candidate named those three, the conflict was put on the table
  first, and the cut was made anyway. It is reversible — the CSS is in git. A
  `settings.json` naming a deleted skin falls back to the default instead of
  rendering an unstyled window, and it falls back in the **loaded state**, not only
  at apply time: resolving at apply alone was tried and was not enough, because the
  store kept the dead id, so the window painted as Slate while the Appearance picker
  showed nothing selected and every other reader — the Monaco theme, the xterm
  palette, the accent Reset button — indexed `undefined`. Your accent survives the
  migration; it is a choice that outlives the theme it was defaulted from.
  `styles.css` went 8,716 → 7,081 lines.
- **The Network view and the local capture proxy.** A general-purpose forward proxy
  for arbitrary client traffic, with no agent edge — Fiddler, mitmproxy and browser
  devtools own that job. An earlier audit had already ruled it a failure of the
  product's own test and it shipped anyway. Deck view keys: **eight → seven**.
- **`Settings → Corporate proxy` was not removed and is not affected.** Three
  modules in this repo have "proxy" in the name, and an earlier kill list treated
  two of them as one feature. What survives, unchanged: the upstream corporate proxy
  applied to every child DevDeck spawns so `npm`, `git` and `dotnet` work behind a
  firewall (plus `NODE_EXTRA_CA_CERTS`), and the browser's own request capture, which
  feeds the → Agent payload and the MCP tools. Both were verified still answering in
  the built app after the deletion.
- **ReleaseBoard.** A deployment tracker, and a team artifact, in a single-developer
  cockpit; GitHub Environments and the CI system own it. It also held a permanent
  seat in the deck's status region, which is the scarcest chrome in the app. Its five
  `release:*` IPC handlers went with it, because a live channel no code can reach is
  worse than the component was.
- **StandupModal.** It generates a standup. A single developer does not have one, and
  a team's standup is not a product feature. The git-log-scraping worklog stack behind
  it was deleted too, since the modal was its only consumer.
- **DotnetPanel**, and `Ctrl+Shift+B` with it — including the palette entry and the
  terminal's own key-swallow list, which would otherwise have eaten the chord and done
  nothing. It jumps to file:line, i.e. it helps you author, which is Visual Studio's
  job, and it was stack-specific in a stack-agnostic product. The .NET review lens and
  `dotnet` project detection are unrelated and stay.
- **Terminal recording** and its modal. Buried under an overflow menu, never promoted,
  no agent edge; asciinema owns this. The run **ledger** also "records" and is
  untouched — it prices real tokens from agent transcripts and is load-bearing.
- **The Canvas terminal layout.** A third layout doing what Grid does, carrying drag
  positions, zoom and SVG connectors. Two layouts is a choice; three is a hobby. A
  `workspace.json` naming `canvas` now opens on Grid, through a real migration
  function rather than a `??` default — the old code read the key back with no
  validation at all, so a saved `canvas` matched no branch in the view and the stage
  rendered nothing.

### The path a stranger walks now has labels on it

- **All seven deck keys carry their name.** Only the active view's key had a label,
  which spent the label on the one view whose identity you already knew. Four
  independent audits arrived here by four routes; one of them counted that **14 of
  22 first-run instructions existed only to name an unlabelled control**. The
  minimum window size did not have to move: measured in the running app across all
  six surviving skins, the labelled key row is 590.45px — the same number in every
  one — and row plus tools plus bar chrome is 782.45px against the ~886px of CSS
  width a 900px window actually gives the page. What 900px does cost is the status
  region, so one measured collapse at 959px drops the verify group's labels and
  keeps the supervision three.
- **A view key that is off can now say so.** On first run all seven were `disabled`,
  and Chromium dispatches no mouse *or* focus events from a disabled button — so
  those seven glyphs could not be named by hovering, by Tab, or by a screen reader,
  at the first moment of the product, on the one screen where nothing else had taught
  you what they were. They take `aria-disabled` instead: focusable, hoverable, still
  announced as unavailable, with a permanent label and a per-key tip in both states
  ("API — open a project to use the views"). The hover brightening is withdrawn,
  because a control that lights up under the cursor is claiming it will do something.
  `Ctrl+1..N` used to bypass the disabled state entirely, moving the breadcrumb to a
  view the app was not showing; the keys and the chord now read one predicate.
- **An application menu, with `Ctrl+O`, and a menu bar you can see.** `src/main`
  never imported `Menu`, so Electron installed its own default and `Ctrl+O` — the
  first thing a Windows user tries — was a dead end. File → Open folder… /
  Switch Project… / Open Recent / Exit; Help → Keyboard Shortcuts / About DevDeck.
  The bar is **not** hidden until Alt: ~20px of chrome for an affordance every
  Windows user already knows, and a menu you have to know about defeats the point of
  adding one. Open Recent needed a command channel from main to the renderer that did
  not exist — the recency order lives in the renderer, while `projects.json` knows
  only when a project was *added*, so a submenu built in main would have been in the
  wrong order while calling itself Recent.
- **One verb for one act: `Open folder…`** Five labels shipped for the same thing —
  "Open a project folder", "+ Add folder", "Add project…", "Add or open a project"
  and the OS dialog's own title — and the deck's did neither, opening the switcher
  and putting the folder dialog three hops from the control that named it. Adding a
  project always activated it; only the interface pretended there was a distinction.
- **The folder drop that had animated for two major Electron versions now works.**
  The switcher read `File.path` on drop. Electron removed that property in 32 and
  this app is on 43, so the read was `undefined`, the guard under it was always
  false, and `webUtils` was absent from the preload entirely. The dashed accent
  outline lit up on drag and the drop did nothing — a promised feature failing
  quietly, which is worse than not having one. The target also moved to the app root
  so it works with the picker closed, which was the point: the old target was the
  switcher backdrop, so dropping a folder meant first opening the picker you were
  trying to avoid. Three outcomes, not two — a folder; a definite file ("That's a
  file, not a folder. DevDeck opens folders."); and anything else ("DevDeck couldn't
  open that.", which claims no cause). The classifier has 8 unit tests. **The drop
  gesture itself cannot be simulated by this project's harness**, so the wiring is
  tested and the gesture is not.
- **A folder that is not there is attributed to the folder.** No path validation
  existed anywhere, so a project whose folder had moved, been renamed or been
  unmounted rendered as perfectly healthy — and three separate features then blamed
  whatever you clicked next. A probe answers in three states, reusing the
  command-presence grammar 0.12.0 introduced rather than inventing a second
  vocabulary for the same idea: **ok** (nothing on screen — a healthy project does
  not grow by a pixel), **missing** (the OS answered and said not-there: the chip
  desaturates, the path takes the dashed qualified rule, and a `FOLDER MISSING` tag
  appears), and **unchecked** (the stat failed or timed out: full colour, solid pill
  — nothing about the project is qualified, only our knowledge of it). The active
  project also gets a notice bar naming the folder, with `Locate…` on the accent and
  `Remove from DevDeck` secondary — never "deleted", which DevDeck cannot know.
  Locate re-points the project keeping its id, so its tabs, remembered view and saved
  layouts survive. **A marker is not a gate:** a missing project still activates and
  still opens a terminal, because a path can come back. The poll is deliberately not
  gated on whether the window is visible — what a project *is* cannot depend on
  whether anyone was looking.
- **A pane says which process it is waiting for.** Between the click and the first
  byte a pane was an unlabelled black rectangle for a measured 4s (shell) and 12s
  (agent) — identical to a spawn that had hung. It now renders one muted line,
  "Starting Claude…", becoming "Still starting Claude…" after 5s. No spinner, so it
  reads the same under `prefers-reduced-motion` and never implies progress nothing is
  measuring. It is armed *after* the spawn is accepted, so a refused spawn never
  claims to be starting anything, and it is never armed for a pane that mounted onto
  an already-dead session.
- **A new project opens on Terminal, not Mission.** The launcher is the only screen
  that answers all three of a stranger's questions — what is this for, what do I
  press, what could go wrong — and it was three steps and a guess away. A returning
  project keeps its remembered view; this changes first contact only.
- **Mission's empty AGENTS section gets a control, not a signpost.** It was muted
  prose pointing at an icon-only plus on the deck and at "the command palette",
  neither of which a stranger can name. Three states, because there are three: a
  project with an agent command gets the act; a project with none gets the place to
  configure one, because DevDeck runs CLIs you install and "start an agent" would be
  a button that cannot keep its word; with no active project there is no directory to
  spawn into, so nothing is offered rather than a control that no-ops.
- **The ports wall a stranger landed on is collapsed.** Eighteen port pills belonging
  to Steam and SQL Server were the loudest object on the first project screen, under
  a heading that read `SYSTEM` — a name for an internal concept rather than for what
  the list is.
- **Ten modals are behind their own error boundaries.** Worktrees, Changes, Commands,
  ExtendAgent, Import, Pr, ProjectEnv, ProjectIdentity, Search and Shortcuts had
  none, so a throw in any of them blanked the whole renderer — which leaves ptys
  running in main with nothing able to see or answer them. Each card gets overlay
  placement and its own Close control, because a crashed modal takes its own Escape
  handler and close button down with it.
- **One keyboard reference instead of two that disagreed.** Settings → Shortcuts and
  the F1 overlay each kept a hand-written list. Settings had 10 of 27 bindings and
  still called `Ctrl+Shift+Enter` a "New Claude session" when the chord starts a
  preset that may be Codex or Gemini; the overlay labelled `Ctrl+Shift+J` "Agents
  inbox", a drawer deleted two releases ago. Both now read one module, and a test
  pins each documented chord to the guard that makes it real **in both directions** —
  forward catches a reference promising a keystroke that does nothing, reverse
  catches the app growing a keystroke the reference never learned about.

### Controls that did something riskier than their words admitted

- **`Claude YOLO` is now `Claude (no permission prompts)`.** It runs
  `claude --dangerously-skip-permissions` — the agent edits and runs anything in the
  project without asking — and the only marking was a 2px stripe and a hover tooltip.
  The rename reaches fresh installs and "Add recommended" only, because presets are
  persisted and overwriting a name you may have chosen would be worse. The durable
  marking is derived from the **command** at render time, so a hand-rolled preset —
  or a saved one still carrying the old name — is marked too: a `SKIPS PROMPTS` label
  on the launcher card, and a `BYPASS` badge.
- **Dispatching a task no longer creates a git worktree by default.** The checkbox
  said "worktree", lowercase and unexplained, and was checked, so every dispatch
  silently made a worktree in a sibling folder. It now reads "Give the agent its own
  worktree" and starts off.
- **A double-click no longer starts two paid agent sessions.** The launch card and
  the tab bar's `+ <agent>` are single-click controls and Windows delivers a
  double-click as two clicks, so two sessions started — for an agent that is two paid
  CLI processes, which is what makes it money rather than cosmetic. A guard at the
  click sites, keyed on the OS double-click threshold rather than a rate limit, so a
  second session a moment later is a real intent and still works. It is deliberately
  **not** in `newTab`: that seam looks tidier and is wrong, because restoring a saved
  layout creates several shells in a burst all carrying the same id, and a guard
  there would silently drop every one after the first.
- **Deny meant something different on a phone than at a desk.** At 46 terminal
  columns — about what the phone client's own fit resizes the host pty to on a 390px
  screen — Deny silently stopped sending Esc and started sending the digit of the
  "No" option. Esc rejects and returns; that digit is *"No, and tell Claude what to
  do differently"*, a different thing to do to a live agent, under the same button,
  with nothing on screen saying it had changed. The cause was not the resize: a
  terminal hard-wraps a long option, the `(esc)` marker lands on a continuation line
  matching no option, and the option reads as truncated. Each option is now re-joined
  with the lines it wrapped onto before the marker is looked for. The new test asserts
  the property that was violated — Deny resolves to the same keystroke at all eight
  tested widths, because whatever Deny means it must not depend on how wide the
  terminal happens to be.

### Fixed

- **The count that decides who needs you could not see a session blocked on a
  question.** `wantsYou` is the single predicate behind the deck's attention flag
  and Mission's header, so the two cannot disagree. Its input type omitted
  `prompt` — so it was structurally blind to the most blocking state in the app.
  Watch a session go quiet, and it is acknowledged as a hand-back, correctly;
  when the detector then finds a *question* in that same silence, the tile
  promoted and drew live Approve/Deny while both counters read zero. Two tiles
  asking to be answered while the app said nobody needed you. The predicate's own
  doc comment already stated the right rule for the neighbouring case — *looking
  at it does not answer it* — and a pending prompt is that same rule; it had
  simply never been applied, because the input could not express it. A standing
  invariant now sweeps 256 combinations to assert every tile that asks to be
  answered is counted, so this closes the class rather than the instance.

- **"N running" counted tabs, not processes.** Restoring a workspace marks every
  agent pane for resume and starts nothing, so a relaunch with five restored
  sessions said *"5 running"* while each of those panes said, honestly,
  *"Restored from your last run."* The header was the only thing on screen
  claiming they were alive. The obvious fix was the wrong one: `alive` is true
  for a pane whose process died but whose tab is still open — it means "this tab
  is an agent", not "this agent is running".

- **The activity sparkline could show a working agent as silent, and has been
  removed.** It measured committed output *volume*, so a CLI repainting its
  spinner in place with a bare carriage return produced a flat trace while
  working perfectly. The design notes carried five sentences explaining that —
  *read it for pace, not for progress* — which is a channel documenting its own
  lie rather than fixing it, and a stranger meets it in the first five minutes.
  Deleted with the machinery that fed it; stall detection is unaffected, because
  it reads wall-clock silence and never read that ring.

- **An unreadable `projects.json` no longer looks like a fresh install.** Main
  latches `unreadable` when the file exists but cannot be read, and then refuses to
  save over a store it could not read — so every project action was a silent no-op
  for the session and the list came back empty. That rendered as *"you have no
  projects"*, with no recovery and no explanation, in the first five minutes. The
  reason no renderer code read the flag is that the preload's type never declared it:
  the value crossed the bridge and the type said it did not exist, so there was
  nothing to notice. It is declared now, a notice bar names the file, and the copy
  says the projects are not lost — because they are not; DevDeck just cannot see them.
- **Mission and the review queue stop reporting a clean tree for a folder that is
  gone.** `gitStatus` already answered honestly in all four cases — a count, `0` for
  a folder that resolves but is not a repo, and `null` when the count is unknown —
  but both consumers wrote `isRepo ? changes : 0`, and a missing folder is *also*
  `isRepo: false`, so the ternary threw the `null` away. Deeper down, the git probe
  itself resolved `changes: 0` for a directory that does not exist: zero is a claim
  about a working tree, and there was no working tree to make it about.
- **The Run button stops naming a cause nobody could read.** For a folder that is
  gone it said "No runnable project type detected" — a claim about contents nobody
  could read — and because Chromium dispatches nothing from a `disabled` button, the
  sentence explaining why Run was off could not be reached by hover, Tab or a screen
  reader. It now says "This project's folder isn't there right now.", for `missing`
  only, on an `aria-disabled` control.
- **A failed spawn's notice was printed twice.** The notice is written during create
  and emitted live to every window and remote client; the create handler then replayed
  the session buffer unconditionally, so the pane showed the same two lines twice. The
  replay is now gated on a session that existed before the call.
- **Five defects on the phone approve/deny card**, found by driving the real client in
  Chrome device emulation at five phone viewports. The one that matters: in landscape
  the terminal canvas painted 114px of output over the card's question and raw excerpt
  while Approve and Deny stayed tappable — you could answer a prompt you could not
  read. Then: a tap the server never answered left both buttons disabled forever with
  nothing said, and a socket that dropped mid-tap left the reconnected card
  unanswerable; there is now a sticky "Sending" note, a 10s release reading "Response
  unconfirmed", a release on close, and a refusal rather than a dead card when the
  socket is shut. Re-enabling is safe because main's once-only rule means a second tap
  on the same decision can never reach the agent. The header's content was a fixed
  431px against a 320–390px viewport, so every portrait phone scrolled sideways and
  "disconnected — retrying" sat off the right edge — the one thing that explains a tap
  that did nothing. And the raw excerpt opened at its *oldest* line, hiding the
  `(esc)` option Deny actually sends. A new test compiles the client's HTML under
  `node:vm`: it is a template literal, so `tsc` does not parse it, the build does not
  parse it, and nothing loaded it — a syntax error in the phone client would ship
  green and surface only on a phone.
- **Resume is no longer offered where it cannot work.** It is hidden until a session
  running that same command has existed in this project, because `--continue`
  reattaches to what the CLI recorded in the directory — on a fresh project it was a
  control for a thing that does not exist, and it could only fail in the agent's own
  words. It also drops from accent-outline to plain secondary, so the launcher has one
  accent instead of two side by side, neither of which said "act here".
- **`+ Terminal` and `+ New terminal` were the same action under two labels**, visible
  within a second of each other. Both say "New terminal".
- **`Ctrl+Shift+Enter` and the button beside it start the same agent.** The chord took
  the first preset in Settings while the button took the first AI-mode preset; they
  diverged the moment a normal-mode command sat first. With nothing configured the
  chord now does nothing, matching a button that is not rendered — the old fallback
  guessed at a command that may not be installed.
- **The "not on PATH" copy names the PATH it read.** 0.12.0's mitigating sentence said
  a shell alias or function still works, but a Git Bash or WSL user's `claude` is a
  real binary on a PATH that PowerShell never sees — and PowerShell's is the one this
  app hydrates. Both surfaces now say which PATH was read and name the shells it does
  not cover.
- Nine dead CSS classes, three unused icons and a stale comment claiming to feed a
  panel deleted the same morning.

### Build, tests and the state of the signature

- **A release can be built somewhere other than one laptop.** A GitHub Actions
  workflow on a `vX.Y.Z` tag checks the tag against `package.json`, gates on typecheck
  and the suite, packages NSIS and portable on `windows-latest`, verifies `latest.yml`
  against the artifacts it just built, and attaches the installer, blockmap, portable
  exe and manifest to a **draft** release. The manifest and blockmap are not optional:
  `electron-updater` reads the manifest to find the download and the blockmap to fetch
  only what changed. This already ends the dependency on one machine's antivirus
  configuration, because CI signs nothing and therefore looks up no certificate. The
  draft's own body says the artifacts are unsigned and must not be published, and the
  CI packaging config drops the publisher name, because an unsigned build making a
  publisher claim is exactly what `electron-updater` refuses an update over.
- **The installers are still signed with a self-signed certificate**, made on the
  machine that builds them. It is trusted by no other Windows install, so
  **SmartScreen will warn on first run**. A free certificate for open-source projects
  is the plan, and the workflow carries an inert, never-executed block waiting for one
  — but the application cannot be filed yet, because the granting foundation requires
  a public repository and this one is private. Nothing about the signature changes in
  this release.
- **1,536 → 1,657 tests, 133 files. Typecheck at zero.** The count is not only
  growth: seven suites were deleted with the features they tested, and every deletion
  was verified by grep rather than by the suite, because the tests' hand-written
  `window.api` stubs are cast through `unknown` — a dangling IPC channel leaves every
  spec green. That gap is the same one 0.10.0's notes named, and it is still open.

### What this release still does not do

- **The phone approve/deny card has never rendered on real hardware.** Every fix
  above was found and checked under Chrome's device emulation, against a decision
  minted by the real app from a real pty, over loopback. Emulation is not a phone,
  and the distinction is load-bearing: three findings behind the Deny fix are
  explicitly *not* settled by it — the phone still resizes the host pty, a redraw can
  still re-mint the decision under a new id, and the desktop pane is left narrow.
  Those need a physical device.
- **No external user has ever run this app.** No install off this machine, no
  recorded first session, no sentence from anybody who is not its author.
  `PRODUCT.md` now says so in those words, and the validation claims that were
  previously ticked have been corrected to what the evidence supports.

## 0.12.0 - 2026-09-03

The release that stops the app claiming things it does not know, and starts
letting it explain itself when it breaks. Both halves came out of one question:
what happens when someone who is not the author opens this.

### The app stops offering to run what it cannot find

A preset whose command is not on your PATH used to launch anyway, silently. The
pane opened, DevDeck registered it as an agent session, opened a usage event for
it and rendered it as **waiting** — while the shell printed "not recognized" into
it and no agent ever started. The app said an agent was running when none was.

- **A three-state presence probe.** `found`, `not on PATH`, `unchecked`. The
  launcher card, the Settings → Agents row and the first-run screen all read it.
  A healthy card is unchanged — a healthy launcher does not grow by a pixel.
- **It resolves against your shell's PATH, not the app's.** `process.env.PATH` in
  a GUI-launched Electron process is not the PATH a pane gets: panes spawn
  PowerShell, which runs your profile, and a profile is exactly where an
  npm-global `claude` lands. DevDeck now asks your shell once, at startup,
  deliberately *without* `-NoProfile`. Reading its own environment instead would
  have reported `missing` for an agent your terminal runs perfectly.
- **`unchecked` is not a weaker "missing".** If that shell probe fails — and on
  this machine an antivirus can kill it outright — every card answers
  `unchecked` and keeps its accent icon. Nothing about the card is qualified;
  only our knowledge is.
- **A marker, not a gate.** A `not on PATH` card still launches, because a PATH
  walk cannot see a shell alias or a function. The copy says "not found on your
  PATH", never "not installed". The only card that refuses is one with a blank
  command, which is a fact about the preset rather than a guess about your
  machine — and it routes you to Settings to fix it.
- Resolution walks `PATHEXT`, so a global npm install (`claude.cmd`, no
  extensionless `claude`) resolves. Two of three agents on the author's own
  machine only resolve that way.

### A stranger's first five minutes

- **Zero projects now open one panel, not Mission.** Previously the first thing
  a new user saw was a `SYSTEM` row listing every listening port on their
  machine, above 60% empty space, with "Add or open a project" as low-contrast
  text in a corner. All eight views now resolve to one screen with a single
  accent action, the prerequisite named out loud, and a truthful line about which
  agent commands were found.
- **The keyboard-chord card is gone.** It taught three shortcuts to someone with
  no project to use them on and no agent installed, while `F1` already lists
  every shortcut.
- **The project switcher stops reporting zero results for an empty list.** Three
  states now: no projects yet, no match for what you typed (with your query in
  mono so a pasted path cannot widen the modal), and the list.
- **One accent per screen** in the launcher again. Three filled controls were
  competing; the agent button — the thing the product is about — is the one.

### When something breaks, you can hand someone the reason

Eleven error boundaries reported to a console that does not exist in a packaged
app. There was no log file anywhere.

- **A capped, deduped, redacted record**, and a *Copy diagnostics* button on both
  crash cards and in Settings → About. It carries your versions, your OS, your
  shell, your agent commands and their PATH result, the recent errors with their
  component stacks, and the last pty exit.
- **Nothing is sent anywhere.** No endpoint, no telemetry, no upload, no issue
  link. It goes to your clipboard and the sentence under the button says so —
  along with the fact that file paths and command lines are included, *before* the
  reassurance that secrets are removed.
- **"Show what's copied" shows the record**, not a description of it. It is the
  only fully honest answer to "what is in this blob".
- **A render loop cannot flood it.** Ten thousand identical throws collapse to one
  entry with a count. If anything was dropped, the record says so in prose and
  the screen renders that verbatim.
- **The copy control has four states, and the fourth is the point.** If DevDeck
  cannot read its own log, the button is disabled and says so. Offering to copy
  nothing and succeeding would be worse than refusing.

### Fixed

- **A crashed region no longer re-throws every time the app re-renders.** A
  boundary with no reset key was clearing itself on any re-render — and the app
  re-renders on agent status, sessions, tabs and projects. One crash could become
  sixty error reports, half of them then discarded by the log's own rate limit,
  taking any other error in that window with them.
- **Settings, the project switcher and the command palette can no longer blank
  the window.** A throw in any of them now shows that surface's own card with the
  rest of the cockpit intact — and a way out, because a crashed modal used to
  take its own close button down with it.
- **Six "Copied" confirmations that could not know whether they were true.** The
  clipboard bridge returned nothing, so every caller announced success blind.
  It now reports failure, and the callers wait for the answer. In the terminal
  that matters twice over: a refused copy used to clear your selection too,
  leaving nothing to copy by hand.
- **Two clipboard writes at once no longer report a false failure.** The write
  and its read-back are one serialized step; before, nine of ten parallel writes
  claimed to fail while succeeding.
- **A crashed top bar's card no longer renders its own heading off-screen**, and
  crash cards no longer cover each other's buttons on a small window.
- The Settings → Agents form no longer breaks its own layout for every AI agent
  preset: the API-key field had been orphaned onto a third row without its label,
  and the command field you type in had lost 56% of its width.

### Security

Every item below was found by attacking the new code, and each ships with a
regression test that was watched to fail first.

- **A UNC path in a preset command opened an outbound SMB session.** Windows
  authenticates as you to whoever answers on port 445, and the call blocked the
  main process for **26 seconds** — every window, every terminal and the remote
  server — before answering `missing` about a host it never reached. No attacker
  needed: a corporate PATH containing a UNC entry, off VPN, would have done this
  on every launcher open.
- **`PASSWORD=` was not redacted.** The rule required at least one character
  before the keyword, so `DB_PASSWORD=` was caught and the plainest form in
  existence was not. Neither was `NAME: value` in any form — headers, YAML and
  JSON all use a colon, and no rule looked for one.
- **The diagnostics record is redacted on the way out, not only on the way in.**
  It always was documented that way; it was not doing it. That also makes the fix
  retroactive: a secret already written to the log is removed when the record is
  built, rather than being permanently baked in.
- **One NUL byte from a crash report used to break the copy button permanently**,
  and would otherwise have handed you a record silently cut at that byte.
- A crafted error report could forge the record's own sections — a second
  "Incomplete" heading, or an entire fictitious error line.
- The PATH walk no longer freezes the app on a slow miss: it is asynchronous with
  a time budget, and `powershell.exe` is now resolved absolutely rather than
  through a PATH whose third entry is user-writable.

## 0.11.1 - 2026-09-02

Two honesty fixes on surfaces 0.11.0 had just touched.

### Fixed

- **The phone keyboard can no longer bury the answer.** `#app` was
  `height:100vh` - a fixed layout-viewport height - and nothing inside the
  terminal view is a scroll container, so focusing the input bar below the
  decision card opened the keyboard over the answer with no way to scroll it
  back. Neither iOS Safari nor Chrome Android shrinks the layout viewport in
  response. `100dvh` (with `100vh` left as the fallback) and a `dvh` cap on the
  tail excerpt are the whole fix. Found by a review pass, not by testing - the
  card has still never rendered on a real phone, though the buttons were always
  in normal flow at 44px, so the answer itself stayed under the thumb.
- **Resume is no longer offered to an agent that cannot resume.** `resumeCmd`
  falls back to the cold-start command whenever a preset has no `resumeArgs`, so
  for claude-yolo, gemini and any user preset without one, the cold-start card's
  "Resume" and "Start fresh" ran the identical command - under copy promising to
  restore the conversation the button was about to discard. The card now reads
  the same `canResumeAgent` predicate the dead-pane bar has always used, and asks
  "Start this agent?" with a single button when resuming is not a thing that
  agent can do.

### Also

- **Eight agent roles under `.claude/agents/`** (pm, po, designer, frontend-dev,
  backend-dev, qa, release-eng, marketing) plus a `TEAM.md`. The four that
  existed only judge work; these mostly build it, and each carries the
  constraints this repo has paid to learn.
- **The local installer stops reporting a landed copy as a failure.** It checked
  `DevDeck.exe`'s mtime, which electron-builder leaves untouched when it reuses
  the cached Electron binary, and matched the asar version against an unspaced
  `"version":"x"` the pretty-printed bundle never contains. Both are now a
  SHA-256 comparison against the build just made, which catches a partial copy
  and a stale same-version install alike.

## 0.11.0 - 2026-09-01

### Answer a permission prompt from your phone

An agent that stops to ask permission used to reach the phone as the word
"attention" and nothing else — you could see that something wanted you, open the
terminal and type the digit yourself. Now the question travels with it.

- **One classifier, in main.** `approval.ts` and the tail helpers moved to
  `src/shared/`, and `src/main/pty.ts` keeps the cleaned tail that main reads.
  The renderer used to build its own copy of the same screen, so the tile and the
  phone could describe one prompt two different ways; there is now one answer to
  what an agent asked.
- **A decision is bound to the screen that produced it.** Main mints it only for
  a session actually waiting on you, hashes the tail it was read from, and spends
  it once. Answer at the desk and every paired phone drops the card without being
  told; tap a card whose terminal has moved on and the answer is refused with
  "the terminal moved on — check it before answering again" rather than firing a
  digit into whatever the agent asked next.
- **The card shows the raw screen, not just the parsed question.** The question
  is the one string an agent controls, so the excerpt it was read from sits under
  it. Approve and Deny are 44px targets above the quick keys, and a session
  waiting on you carries a NEEDS YOU badge in the list.
- **A phone can only replay tokens main recorded.** A made-up `send` string is
  refused, as is a tap from a device that never opened that session, or one
  naming a different session than the decision belongs to. None of those write
  anything to the terminal.

### Fixed

- **A region can fail without taking the cockpit with it.** One error boundary
  wrapped the whole app, so a throw in the Database or API panel blanked the
  window while several agents kept running in main — invisibly, with nothing
  able to answer them. The topbar, the deck and each panel now fail on their
  own, and the view recovers when you switch away and back.
- **The wants-you count stops counting an agent you have already looked at.** It
  counted every session that had finished its turn, and the acknowledgement only
  fired when you *navigated* to a pane — so sitting on the pane while an agent
  finished left the light on. A session that has been seen keeps saying
  `waiting`; only the count changes, and the deck key says so by form (the
  breathe stops, the dot becomes a hollow ring) rather than by colour.
- **A project remembers the view it was last in.** The main view was global while
  the active tab and pane were per project, so switching projects landed you in
  the previous project's view pointed at the new project's data.
- **The Overview grid orders sessions like everything else does.** It ranked them
  with a private function while the rail directly above it, and Mission, used the
  shared follow order.
- **Self-signed HTTPS no longer claims to unlock mobile push.** It does not:
  clicking through the browser warning marks the origin insecure, so service
  workers and Web Push stay unavailable. What the certificate really buys —
  encryption on plain LAN, and `Secure` + `__Host-` on the session cookie — is
  what the copy now says.

## 0.10.0 - 2026-08-29

### Guards that read text now check the thing itself

Remedy item 14, five sites that shared one habit: inspect a string, then hand
the unconstrained operation to `spawn`, `fetch`, `readFileSync` or a SQL
driver. Each one is replaced by a capability the underlying API already had.

- **A link no longer walks out of your project.** The filesystem guard resolved
  `..` textually, so a directory junction inside an open project pointing at
  `C:\Users\you\.ssh` was, as far as it could tell, inside the project — and on
  Windows, creating that junction needs no elevation. Both the target and the
  project roots are now dereferenced for real. A project you reach *through* a
  junction keeps working; that was the likeliest thing to break.
- **A redirect can't take the phone somewhere it isn't allowed.** The
  local/private-host guard ran once, on the URL you typed, and then followed
  redirects automatically — so any allowed public host could answer
  `302 → http://127.0.0.1:8787/` (DevDeck's own MCP server, on the machine
  you're remoting) or the cloud metadata address. Redirects are followed one at
  a time now and re-checked at every hop, and the check is against the address
  the name actually resolves to, which is what makes `http://127.1/` and
  `http://2130706433/` stop working.
- **Read-only means the database refuses the write.** Remote and agent queries
  ran a regex over the statement's first word. `WITH x AS (DELETE …) SELECT`
  starts with "with"; on PostgreSQL, `SELECT 1; DROP TABLE t` is one call.
  Those queries now run inside a read-only transaction (PostgreSQL, MySQL) or
  on a read-only connection (SQLite), so a write fails inside the database
  rather than being spotted by a pattern.
- **Two channels that took a path now say which paths are allowed.** A pipeline
  check spawns a shell in a directory you name, and a SQLite connection *is* a
  file read — both were the way around the confinement every other channel has.

Three things this deliberately costs you:

- **Remote and agent SQL against SQL Server is refused.** T-SQL has no
  read-only transaction, so the promise could not be kept there; the honest
  move is to remove the capability rather than keep claiming it. Run those
  queries yourself in the DB panel.
- **A SQLite file must be inside an open project or picked in the file
  dialog.** Connections you already have keep working — they're carried over on
  first launch — and Browse still reaches anywhere on disk.
- **Testing a SQLite path that doesn't exist now fails**, and says so in those
  words rather than the driver's. It used to create an empty database and
  report a healthy connection to it, so a typo looked like a working connection
  with no tables in it. The flip side: DevDeck no longer *creates* a database
  for you — make the file, then point a connection at it.

### The remote login stops answering as fast as it's asked

Remedy item 15. The phone's authentication check was reachable before any
credential was proven and answered at socket speed — a guessing oracle against
the pairing token, and a way to make DevDeck busy: every miss walked every
paired device's decrypt on the same thread that relays every terminal byte.

Repeated failures from one address now stop being answered. Five misses are
free, then the refusal window doubles from a second up to a cap of thirty, and
any success clears it. What grows is the wait, not a strike count — the device
most likely to fail repeatedly is your own phone with a token you revoked, and
a limiter that locks you out of your own machine would be worse than the attack
it prevents. A valid token from anywhere else is unaffected.

### The tests are typechecked, and something other than a person runs them

Remedy item 16 (an enabler, done last rather than first). `tsconfig.json`
included only `src`, so `tsc --listFiles` reported zero files under `tests/` —
99 suites could drift from the types they exercise and stay green. There was no
`.github` directory either, so `npm test` and `npm run typecheck` ran only when
somebody remembered.

- `tests` is in the typecheck. The first run surfaced 25 real mismatches (a
  `Project` missing `addedAt`, a `StepGate` missing its retry fields, a
  `runsSentence` argument that was still a boolean after the parameter became a
  union) — all fixed here.
- A CI workflow runs `npm run typecheck` then `npm test` on every push and pull
  request, on `windows-latest`, because a green run on Linux would be testing a
  platform DevDeck does not ship.

One thing this does **not** yet do, despite being the reason it was proposed:
the suites' hand-written `window.api` stubs are still cast through `unknown`, so
they are not checked against `src/preload/index.ts`. Renaming an IPC channel
still leaves every suite green. Typing those stubs is a change across 99 files
and is not this.

### An agent's state stops depending on whether you were looking

Remedy item 13. Visibility gated the **classification**, not just the
notification: the identical byte sequence from the identical agent produced a
notification when you were in your browser and no state change at all when you
were on the pane. The state that caused the signal was destroyed by looking at
it, so no one could reproduce, confirm, or falsify an attention claim — which is
why tuning the heuristic could never have fixed it.

- **A session you are watching now records what it did.** Going quiet marks it
  `waiting`, and a bell marks it `attention`, whether or not the pane is on
  screen. Only the sound and the in-app notification are still withheld from a
  pane you are already looking at.
- **The quiet threshold moves from 1 s to 6 s**, in the same change and not a
  later one. At one second every tool call and API round trip read as a finished
  turn — survivable only while watching a pane suppressed the signal entirely.
  It is a setting; the clamp around it is unchanged.
- **The tile stops claiming a turn finished.** It says what was actually
  observed: quiet since the last output. The chip beside it already says for how
  long.

Expect the deck's attention count to read **higher** on stock settings. Sessions
you are watching now count, which is the honest number.

### A destructive operation's result gets read

Remedy item 12. `ChangesModal`'s `act(fn: () => Promise<unknown>, ok: string)`
printed its success string unconditionally — and its three callers are stage,
unstage, and the **discard** behind a dialog that says "This cannot be undone."
Fifteen lines below it, `commit` branches on the result and renders the error, so
the right shape was already in the file.

- **"Discarded." is no longer printed for a discard that failed.** Narrowing that
  parameter to `Promise<boolean>` was the whole fix — `stageFile`, `unstageFile`
  and `discardFile` all already returned one, thrown away a single hop from where
  it was produced.
- **Removing a git account waits for its token to actually be gone.** `clearPat`
  was un-awaited and returned `void`, so the row vanished while the encrypted PAT
  stayed on disk — the store deliberately refuses to save when it could not be
  read, and that refusal was invisible here.
- **A worktree that will not remove says why**, instead of the row quietly
  reappearing on the next refresh.
- **Browser comments are no longer cleared into the void** when there is no agent
  session to send them to.
- **Four "Copied" messages now copy something.** They called
  `navigator.clipboard.writeText`, which this app's own deny-all permission
  handler blocks — the house `window.api.clipboard` goes through main and works.
- Discarding an untracked directory is recursive. (After `-uall` above, git's
  porcelain lists the files rather than the directory, so this is now defence
  rather than a reachable bug — but a non-recursive delete of a directory failing
  and reporting success is how it stayed hidden.)

### A prompt waits for the shell, and a shell that never starts says so

Remedy item 11. Five places spawned an agent CLI, slept a hard-coded 2800 ms,
and typed the prompt whether or not anything was listening - and `writePty`
drops a write to a session that is not live yet **silently**, so a slow boot lost
the prompt with no trace. The card that prompt was for had already been marked
dispatched, given a cost window, and appended to an append-only ledger.

- **Readiness is observed instead of guessed.** The store already sees every
  session's first byte; `whenReady` resolves on that byte plus a short quiet
  settle, with the old 2800 ms demoted from plan to deadline. On a deadline miss
  the prompt is still sent - losing work is worse than a quiet CLI - but the
  activity feed now says it may not have landed, which is the part that did not
  exist. Six hard-coded sleeps deleted.
- **A shell that fails to start reports itself.** `nodePty.spawn` throws for a
  missing or non-executable shell, and that throw was swallowed whole: main
  stayed healthy, nothing reached stderr, and the pane simply stayed black
  forever. It now prints which shell it tried, git's - or Windows' - own error,
  and where to change it.
- **`initialCommand` rides the first byte** rather than a 500 ms timer, in the
  one process that can see that byte for free.
- **A custom shell with a blank path is refused, not substituted.** It used to
  fall through to PowerShell without a word, so a broken setting looked like a
  working one. Relatedly, selecting Git Bash no longer launches whatever is in
  the custom-path box **with bash's arguments** - the two settings shared a
  field and only one of them owned it.

### Main owns "is it safe to stop"

Remedy item 6 of the 2026-08-26 audit. The renderer knew how many agents were
live and could not veto anything; main could veto and did not know. `Ctrl+W` on
a pane the user thought was a tab took the whole window and every agent in it,
with no way back.

- **Closing the window while an agent is running now asks.** Main already
  receives `agentId` on `pty:create` (it decrypts that agent's API key from it)
  and used to throw it away; it now keeps it, so the close handler can count
  what is running and refuse. Cancel is the default button. A plain shell
  sitting at a prompt is not counted - prompting for one would train you to
  dismiss the dialog without reading it.
- **A quit now tears down from any direction.** `before-quit` runs the same
  teardown `window-all-closed` did, so a quit that never goes through the last
  window closing no longer leaves pty trees alive, sqlite handles open and the
  WS server bound. It never prompts - the close handler already asked.
- **Closing a pane kills what the pane started.** `proc.kill()` signals the
  shell alone: a `npm run dev` that backgrounded a dev server left it running
  and holding its port after the pane was gone, invisibly. Panes are now reaped
  with `taskkill /T` on Windows. **This is a behaviour change:** something your
  shell launched deliberately to outlive the pane now dies with it.
- **A recording is written before it is forgotten.** `stopRecording` used to
  detach the listener and drop the events *before* writing the file, so a
  read-only directory or a project deleted mid-recording destroyed the only copy
  and the error you saw was the sound of it going. The write now comes first,
  and a failure leaves the recording intact and retryable. The destination is
  also captured at `rec:start` rather than supplied at stop - which removes the
  renderer's ability to be wrong about where a recording goes, and lets a quit
  flush a recording in progress.
- **Closing a recording pane no longer claims it saved.** The UI cleared the
  recording indicator on the same tick it asked main to stop, without waiting
  for or catching the answer.

### Uninstalling a skill is confined to a root

Remedy item 7. `skills.remove` guarded a recursive `rmSync` with an unanchored,
root-agnostic regex: any path whose middle looked like `/.claude/skills/<leaf>`
passed it, wherever it lived. `D:/OtherProduct/.claude/agents/x` and another
user's home directory both qualified. It did not need an attacker to be
dangerous - a bug in a path string was enough.

- The location is now **rebuilt** from the scope's root with the same function
  that decided where the item was installed, and the caller's path is checked
  against it rather than acted on. Removing a global skill still works; removing
  one project's item while another project is open does not.
- `extend:list` and `extend:remove` were the only two path-taking handlers in
  the IPC surface with no containment check at all. Both have one now.

### Undo belongs to the close, not to the view

Remedy item 8. Closing a session offered an Undo in Tabs and offered nothing in
Overview or Canvas - the two cross-project surfaces the product exists for. The
split was never a decision about intent, only about which file the button
happened to live in.

- `closePane` is now the closer that offers undo, so a view gets it by doing
  nothing special. Closing a row in Overview (the hover x, middle-click, or
  Delete) and closing a card in Canvas now offer the session back.
- The close that must stay silent - the multi-pane tab close, where an undo
  restoring one pane of three would lie - says so explicitly with
  `closePaneSilent`.

### "Couldn't check" stops being spelled "nothing to review"

Remedy item 9. A failed `git status` - a held `.git/index.lock`, a repo
mid-rebase, a corrupt index, the timeout - resolved to `0`, and every surface in
DevDeck renders `0` as a sentence: *"No uncommitted changes across your
projects."*, *"Working tree clean - nothing to review."*, *"Its own checkout, so
it can't collide with an agent already working in this project."* Each of those
was a claim about a working tree the app had just failed to read.

- **The count is now `number | null` end to end**, and each surface says which
  one it has. The review queue keeps the project and says "couldn't check for
  changes"; the deck shows a muted `? changes` chip where it used to show
  nothing at all; the diff panel names git's own error instead of declaring the
  tree clean; the launch popover warns that a session it couldn't read may still
  collide; the standup names the repo rather than omitting it.
- **A failed read no longer disables acting on it.** The review panel's Start
  button used to grey out, the diff panel's Review / Explain / Commit-msg /
  PR-description buttons went with it, and a dead session's tile dropped its
  Review action - all on the strength of a `git status` that never returned.
- **A Mission tile whose file check failed says so.** It cannot read CHANGED,
  and where it would have read QUIET - which a user reads as "nothing happened
  here" - it now reads `COULDN'T CHECK` and keeps a Review button. A session
  nobody has polled yet stays silent: not asked and asked-and-failed are
  different facts and are now spelled differently.
- **Untracked files are counted individually** (`-uall`). Git's default collapses
  a wholly untracked directory into one entry, so an agent that scaffolded forty
  files contributed `1` to the number the review queue is sorted by.
- Two side channels invented to work around the old type are gone: the
  carry-forward that presented a count from eight seconds ago as current, and
  the run ledger's catch-to-empty that told someone with months of history
  "nothing recorded yet".

### No assertion passes on an observation that was never made

Remedy item 10. DevDeck already diagnosed this once, in its own test harness -
*"the only one that touched the terminal contents was NEGATIVE ... which a blank
screen satisfies perfectly"* - fixed the harness, and left the same mistake in
three engines in the shipped product.

- **An `absent` pipeline gate now fails on empty output.** `!"".includes(pattern)`
  is `true`, so a step whose shell never spawned printed "✓ gate passed" for a
  check with nothing to check. **This is a behaviour change:** a gate that was
  passing vacuously will start failing, which is the point, but it will look like
  a regression to whoever meets it first.
- **An API test whose value could not be read now fails instead of passing.**
  `actualFor` folded "could not be read" into `""`, and an empty string compares
  as a value: an unreadable body made `neq` true and `lt` true for any positive
  threshold, so every row showed a green tick and the tab said "Tests ✓". The row
  now reads `got: (nothing to read)`, which is distinct from `(empty)`.
- **A pipeline step whose agent session disappears is no longer marked done.**
  `waitForIdle` named three outcomes and the caller handled two, so "the session
  left the grid" - killed, crashed, closed - fell into the success branch and the
  whole run finished green on work that never happened. The result is now a
  discriminated `ok`, so falling through on an unhandled outcome is impossible
  rather than merely wrong.

## 0.9.1 - 2026-08-27

### The stores stop destroying themselves

Five fixes from an audit of the persistence layer. One mechanism sat under most
of them: **every JSON loader turned an unreadable file into an empty value**, and
an empty value means "you have nothing configured" - so the next save committed
that emptiness over the user's real data. No click was required. An antivirus
lock, a truncated write, or an agent writing the same file mid-read was enough.

- **A store that cannot be read is no longer overwritten.** A new `Loaded<T>`
  keeps "the file isn't there" (a legitimate first run) distinct from "it's there
  and I couldn't read it", so a writer can refuse. `projects.json` latches the
  failure and all six mutators return early; `workspace.json`, `aikeys.json` and
  `gitpats.json` do the same. A damaged `aikeys.json` used to delete every stored
  API key.
- **`.mcp.json` keeps its other servers.** `writeMcp` opened with
  `// preserve any other top-level keys` and that comment was false on exactly the
  path that mattered: a malformed or mid-write file read as `{}`, and the write
  deleted every other MCP server and every other top-level key. It now refuses,
  and pressing Save tells you so instead of reporting success.
- **The workspace survives a file that parses but is wrong.** One tab whose split
  tree was missing or written by an older schema threw during load; the throw was
  swallowed, the store kept its module-load defaults, and closing the window wrote
  those defaults out. Layout is now validated at the one door it comes through
  (the bad tab is dropped, never the project), and nothing is saved at all until
  the load has actually completed. When it can't, a bar says so for as long as it
  is true - rather than a toast that fades while the condition doesn't.
- **The editor refuses to save over a file that moved.** This app's premise is
  agents editing your files while you watch, and the editor was holding a string
  with no idea which version it came from. Saves now carry the mtime the file was
  read at; a conflicting save offers Reload or Overwrite instead of silently
  winning. Compared on mtime only, so a formatter rewriting identical bytes can't
  make the editor unusable.
- **Pasting into a terminal can't execute your clipboard.** Paste went straight to
  the pty, bypassing the bracketed-paste support the terminal already had, so a
  trailing newline in whatever you copied ran on arrival. It now goes through
  xterm, which brackets the payload when the shell asked for it. A shell that
  doesn't (cmd.exe) receives exactly the same bytes as before.
- **`atomicWrite`'s promise is now true.** A rename is atomic against a process
  crash but not a machine crash - it can reach the disk before the data it points
  at, leaving a zero-length file where your workspace was. It now flushes before
  renaming, uses a temp name no second writer can collide with, and cleans up
  after itself on failure.
- **Your own files get that same write.** The doctrine was inverted: fifteen
  bookkeeping files got the crash-safe write while your source code, exports and
  uploads got a bare one, so an interrupted editor save truncated the file being
  edited and an interrupted layout save did not. Five sites now share one path.
- **One DevDeck at a time.** Every store is read-modify-write from the main
  process, so a second launch was a second writer to all of them and the loser's
  changes vanished silently. A second launch now raises the window you already
  have. (This does mean two instances side by side is no longer possible.)

Tests went from 1013 to 1036. Four existing suites had hand-written IPC stubs
that had drifted from the real preload types and were passing against a boundary
the app no longer has; they now match. `atomic.ts` had no test at all despite
sitting under fifteen modules - it has five.

## 0.9.0 - 2026-08-25

### The agent bake-off is gone

- **Removed the race feature entirely** — the task-board Race button, the
  race modal, `store.ts`'s `races`/`startingRaceIds`/`raceCardId` state and its
  `openRace`/`closeRace`/`startRace`/`landRaceWinner`/`abandonRace` actions, the
  poll/generation-counter machinery four rounds of concurrency fixes were spent
  keeping honest, the `race` kind in the run ledger, and the git-side
  `landFrom`/`shortstat` plumbing that existed only to serve it. About 2,100
  lines net. The honest reason: **it never completed a race.** Three live
  attempts died before any agent committed, and nothing since gave it a fourth.
  A feature that costs this much to keep correct and has zero confirmed
  successful runs in the field is a liability every time `store.ts` is
  touched, not a feature waiting for its lucky run.
- `samePath` — the Windows-aware path comparison the race poll relied on — was
  rescued first, in its own commit, since cost attribution in `runRecorder.ts`
  depends on it and is very much alive. It now lives in `paths.ts` with its
  tests intact. (The two `store.ts` lookups that also called it turned out to
  be race code themselves, and went with the feature.)
- Nothing here needed a migration. Races were runtime-only and never reached
  `workspace.json`, and the run ledger keeps what it already had: a historical
  `kind: "race"` row in `runs.jsonl` still loads, still renders, and still
  counts its money in the totals — it just loses the "Races" filter chip.

### The Inbox drawer is gone

- **Removed the agent triage drawer** — `InboxPanel.tsx`, the `inboxOpen` store
  state and its toggle, the deck's inbox icon, and the palette's "Agents inbox"
  entry. It was a fifth attention-list carrying its own "N need you" count,
  divergent from the others, in an app whose worst documented problem was
  eleven surfaces answering that one question. Mission Control's tiles now
  carry Approve / Deny / Reply, which was the drawer's only capability the
  tiles didn't already have — nothing replaces it, because nothing needs to.
- `Ctrl+Shift+J` is unbound. The global handler that used it to jump to the
  oldest waiting agent is removed along with the palette entry that advertised
  it; the chord is free but deliberately not repurposed here — that's its own
  decision, not a side effect of this one.
- Nothing here needed a migration: `inboxOpen` was runtime-only and never
  reached `workspace.json`.

### A dead pane keeps its evidence

- **A dead pane keeps its evidence.** A terminal whose process exited now holds
  what it printed and offers a restart, instead of silently spawning a fresh
  shell over it the next time the pane is mounted — which, since only the active
  tab's panes stay mounted, was the normal path with several terminals open.
  Agent panes offer Resume or Start fresh; a restart is logged to the cost ledger
  like any other run. Remote and mobile clients get the dead session's output on
  attach too.

### The app is 109 MB smaller, and half the dependencies were packed twice

- **`app.asar` 178 MB -> 70 MB**, `release/win-unpacked` 544 -> 435 MB. Most of that
  is one thing: Vite bundles monaco-editor into `out/renderer`, and electron-builder
  *also* packed the entire `node_modules/monaco-editor` copy because it sat in
  `dependencies` - 1,927 files, all 83 language grammars, never resolved at runtime.
  It and `@monaco-editor/react` are devDependencies now. Monaco package files in the
  asar: 1,927 -> 0, with the bundled code and all four language workers still
  shipping as app chunks.
- **The language subset that started this** is the smaller half: `monaco-setup`
  imports `editor.api` plus the 4 rich services and 16 basic languages this app can
  actually request, rather than the package entry that pulls all 83. Main renderer
  chunk 8,089 kB -> 6,141 kB. The grammars nothing here can open (abap, elixir,
  postiats, freemarker2, solidity, powerquery) are gone from the build.
- The language data moved to `src/renderer/src/monacoLanguages.ts`, deliberately free
  of any monaco import so it can be tested in node. Nine tests guard the hazard the
  subset creates: adding an extension to `LANG` without bundling its language
  degrades that file type to plaintext with no error at all. They also fail if the
  entry ever reverts to `from "monaco-editor"`, which would silently restore all 83.
- **The same audit, run across every production dependency.** Eleven more were
  renderer-only and bundled by Vite, so they were being packed into the asar for
  nothing: `react`, `react-dom`, `allotment`, `marked`, `dompurify`, `qrcode`,
  `zustand`, both `@xterm` addons and both `@fontsource-variable` families. Another
  12 MB off the asar. Nine dependencies remain, and every one earns it: the native
  pty, the four database drivers, `ws`, `selfsigned`, `electron-updater` - all
  imported by `src/main`, which electron-vite externalizes rather than bundles.
- **`@xterm/xterm` deliberately stayed**, and finding out why is the reason this was
  done by audit rather than by pattern. `src/main/server.ts:89#xtermAsset` does
  `require.resolve("@xterm/xterm")` at runtime to serve `xterm.js` and `xterm.css` to
  the mobile web client. A grep for import statements misses that entirely; moving it
  would have shipped a broken remote terminal, silently, with every test green. Its
  two served files are confirmed present in the packaged asar.
- Editor colours confirmed by hand before merging. The automated harness could not
  reach a mounted Monaco instance - the Editor view needs a file opened through its
  tree - so that one check is a human's, and the commit says so rather than implying
  otherwise.

### Toolchain: Electron 43, Vite 7, and `npm audit` at zero

The pin was never really about Electron. It was about Node: Electron 42 and Vite 7
need `>=22.12`, the machine ran 22.11, so Electron 33 + Vite 5 were pinned in June
with "revisit after a Node LTS bump" written beside them. The machine now runs
**22.23.2**. The block had already lifted, and four separate doc claims still said
it had not - including the security triage that called the shipped Electron CVEs
"Node-blocked".

- **Electron 33.3.1 -> 43.4.1**, electron-vite 3 -> 5, Vite 5.4 -> 7.3.6, vitest
  2.1 -> 4.1, @vitejs/plugin-react 4.3 -> 5.2, electron-builder 25 -> 26.15.3, then
  plain `npm audit fix` for the in-range remainder. `npm audit`: **25 advisories
  (2 critical, 19 high) -> 0**. The ROADMAP's "do not `npm audit fix --force`" rule
  held: every major was chosen by hand first.
- **Vite stops at 7, not the 8 npm suggests**, because `electron-vite@5` peers on
  `vite ^5 || ^6 || ^7`. Vite 7 is already outside the advisory's `<=6.4.2` range, so
  the CVE clears without an unsupported combination. `@vitejs/plugin-react@5.2.0` is
  the single version whose peers span both 7 and 8, which is why plugin-react stops
  at 5.
- **The risk that mattered was the pty native module, and it took two attempts to
  actually settle.** `@lydell/node-pty`'s prebuilds are per-ABI, and a broken one
  under a new Electron would take the terminals - the whole product - with it.
  `npm run verify:terminal` reported 14/14 under Electron 43 and that was claimed
  as proof. **It was not.** Every one of those checks reads the DOM or app state,
  and the only one that touched the terminal contents was NEGATIVE ("no escape
  sequence reached the shell"), which a blank screen satisfies perfectly. Both
  terminals were in fact blank, because the app's default shell is powershell and
  this environment cannot spawn powershell.exe at all. Re-run with `cmd` seeded, a
  shell printed its banner, and the same harness passes 15/15 including a new
  **positive** assertion that a shell is running. The packaged artifact was checked
  the same way: it opens on Electron 43.4.1 and spawns a real pty from its
  asar-unpacked native module. So the conclusion held - node-pty loads fine under
  Electron 43 - but the evidence first offered for it did not, and the harness now
  fails instead of passing when the terminals are empty.
- **Packaging: both blockers found, both PowerShell, and it does complete once they
  are worked around.** `electron-builder` needs PowerShell twice on Windows, and
  this environment cannot run it at all (exit 3221226505, the same wall that made
  `worktree.ps1` unrunnable). Builder 26 routes its whole npm invocation through
  `powershell.exe` on purpose (`nodeModulesCollector.js:324`, avoiding `.cmd` shims
  after CVE-2024-27980), so the "node module collector" crash was never a builder-26
  bug - setting `"packageManager": "traversal"` selects a collector that walks
  node_modules directly and gets past it. The second is the code-signing cert
  lookup, which only `signAndEditExecutable: false` avoids - and that also skips the
  icon and version resources, so it changes the artifact. With both, `package:dir`
  completes and the result runs. **Neither workaround is committed**: traversal
  reports optional dependencies as "missing" and losing the exe resources is not
  something to ship for a headless check. **Settled later the same day:** the
  PowerShell failure was Avast 26.7 injecting `ArPotEx64.dll` and tripping Control
  Flow Guard (`0xC0000409`, fast-fail subcode `0xa`), not a property of the machine.
  With Avast updated, `npm run package:dir` succeeded on the first attempt with
  committed config - npm collection, asar integrity, and signtool signing with
  `CN=DevDeck Dev`, including the pty's bundled `OpenConsole.exe` - and
  `verify:packaged` passed 4/4 against that artifact. Neither workaround was ever
  needed for anything but the antivirus bug, and neither is committed. Packaging on
  Electron 43 + electron-builder 26 is verified end to end.

Typecheck clean, 985 tests, `npm run build` clean, `verify:terminal` 15/15.

### Terminal mechanics: switching, moving, zooming, and getting a session back

The awareness layer knew which agent wanted you; the mechanics for actually
getting around did not keep up. Five gaps, each one a missing verb rather than a
missing feature.

- **`Alt+1..9` jumps straight to a session**, counted the way the tab bar reads:
  tab order, then panes within a tab. `Alt+9` is "the last one" whatever the
  count, so the key at the end of the row is never dead; any other index past the
  end does nothing rather than clamping, because `Alt+5` quietly meaning `Alt+3`
  turns positions into guesses. Holding `Alt` reveals each tab's number, so the
  shortcut teaches itself instead of living in the F1 sheet.
- **`Ctrl+Tab` now covers every session, shells included.** It walked
  `agentSessions()`, so a shell running a dev server could not be reached by the
  one key that exists for reaching sessions. It also anchors on the pane you are
  in rather than the last agent touched, so the cycle starts where you are.
- **`Alt+arrows` move focus between split panes.** Decided by geometry, not by
  walking the layout tree: in a nested split those two disagree, and "the pane to
  the right" is a question about pixels. A candidate has to share more than a seam
  of the facing edge, so a pane touching only at a corner is not to the right of
  anything.
- **`Ctrl+Shift+Z` zooms the focused pane** to fill the stage, and back. The pane
  never leaves the layout tree, so nothing detaches from its pty and no buffer
  replays; it is lifted over the stage in CSS. The zoom is derived at render from
  what is on screen rather than cleared on every event, because there are three
  ways to orphan one (close the pane, switch tab, switch layout) and a zoom
  pointing at a pane the stage is not showing would blank the stage.
- **Closing one session offers Undo instead of asking first.** A single-pane tab
  used to die silently on a mis-clicked `x`; it now closes and leaves an Undo
  toast, which beats a dialog (nothing to read, and it survives the mis-click).
  An agent comes back resumed where its preset knows how, a shell re-runs whatever
  it was started with, and the reopened pane goes into the tab it came from. Said
  plainly: it is a reopen, not a resurrection, which is also why a multi-pane tab
  still asks - undo restores one session, and an Undo that silently brought back
  one of three would lie. Middle-click closes a tab, as it already did on the
  Overview rail.
- **The palette finds a session by what distinguishes it.** Shells included,
  ordered so the ones that want you float up, and titled with the session's own
  name, its project, and the worktree it sits in when that is not the project
  root - so typing a branch name reaches its session. Eight rows reading "claude"
  was not a way to find anything.

Alt chords are swallowed before xterm encodes them, or `Alt+Left` would write
`[1;3D` into the shell on its way to moving focus. Narrowed on purpose:
AltGr arrives as Ctrl+Alt on Windows layouts, so anything carrying Ctrl is left
alone. 44 new tests (`tests/paneNav.test.ts`, `tests/closedSessions.test.ts`,
`tests/reopenClosed.test.ts`); the ordering, the direction-picking, the zoom
validity rule and the undo ring are all pure functions.

Four signals DevDeck uses to tell you an agent needs you, and one of them was
wrong three different ways. Six tasks, several needing more than one fix round
before they held up.

- **A dispatched card now reaches "review" on evidence, not on a pause.** The
  card board used to slide a dispatched card from *doing* to *review* the
  moment its agent's terminal went quiet for `agentIdleMs` — one second by
  default — whether or not it had written anything. An agent thinking through
  a hard problem, or answering a question with no file touched at all, filed
  itself as finished. DevDeck now snapshots the session's directory when the
  card enters *doing* and only advances the card once `git status` shows a
  path that wasn't dirty at that snapshot — a real, new change, not a silence.
  Re-entering *doing* (reopening a card, or sending it back for another pass)
  takes a fresh snapshot, so a card given more work doesn't get yanked forward
  again on the very next pause — and if that snapshot fails, the baseline is
  dropped rather than kept, so a card sent back for more work can never snap
  straight to *review* on the strength of the work that got it there. A card
  also stays put while its agent is waiting on a permission prompt: quiet with
  three files written is what "blocked halfway" looks like too, and handing you
  a half-applied change as "ready for review" is the same lie in a new place.
  A snapshot that never happened (or failed) is no longer permanent either —
  the next pause re-establishes it and the pause after that decides, instead of
  the card sitting in *doing* for the rest of the session.
  **This fixes the card, not the chrome:** on a thinking pause the tile still
  flips to "waiting", the deck badge still counts it and the soft beep still
  fires. The status transition is deliberately out of scope — a thinking pause
  no longer files a card as finished, but DevDeck has not stopped saying your
  agent went quiet.
- **A terminal title is no longer read as a request for attention.** `\x07`
  (BEL) is both the terminal bell *and* the byte that terminates an OSC escape
  sequence — the same one a shell prompt or a CLI uses to set its terminal's
  title, or to emit an OSC-8 hyperlink. DevDeck's "agent rang the bell" signal
  fired on both, so an agent naming its own tab could mark itself as needing
  you. It now tracks, per session, whether it is inside an OSC sequence, so
  only a genuine bell raises attention — including when the escape sequence's
  bytes are split across two separate chunks of pty output, which happens
  routinely.
- **Fix: a stalled agent could never actually be flagged.** The stalled check
  required a session to still read as "working" after 120 seconds of silence,
  but the idle timer always clears "working" within about a second — so the
  two conditions could never both be true, and the check had never fired in
  production. It also required a last-output timestamp that was only ever
  stamped on real output, so an agent that crashed before printing a single
  line was invisible to it. Every agent-launch path now stamps a launch time up
  front, so silence is measurable from the first second. And because "quiet for
  two minutes" is also the normal resting state of an agent that finished and
  handed back to you, stalled asks one more question: is anything actually
  waiting on this session — a card in *doing*, or a pipeline step blocked on it?
  If not, its silence is not a stall, and the tile says nothing. A marker that
  is always on tells you as little as one that never fires.
- **The "quiet after" threshold is now a real bound, and still typeable.** Its
  `min`/`max` were HTML attributes only — nothing stopped a typed value (or an
  emptied field, which reads as `0`) from reaching the setting itself. Both the
  setter and the settings loader now clamp it. The clamp lands when you leave
  the field, not on every keystroke: clamping mid-typing meant the first `2` of
  `2500` became `300` and the rest was appended to that, so any value starting
  below the floor was untypeable and the field could never be cleared. The
  previous 5-second ceiling is gone on purpose: this number answers "how long
  before we call an agent quiet," not "how long before its work is done," so
  there's no reason to cap it low.
- **Fix: a failed `git status` used to read as a clean working tree.** The
  change-review helper swallowed any git failure and resolved an empty list —
  indistinguishable from "nothing changed." That's fatal for a baseline: a
  transient failure (no git on PATH, an `.git/index.lock` held by another
  operation, the read timing out) would make a card that was mid-work look
  finished. It now rejects instead, and every caller decides for itself
  whether "unknown" should read as "nothing to show" or as "no evidence yet."
- **The deck groups the supervision keys apart from the verification tools.**
  Mission, Tasks, and Terminal now sit visually apart from API, Database,
  Browser, Network, and Editor behind a hairline divider — no border box, no
  new chrome, just a gap that says "these two rows answer different
  questions." **No shortcut changed**: `Ctrl+1`–`Ctrl+8` keep meaning exactly
  what they meant before, since the views were already ordered
  supervision-first.
- **Decide from Mission.** Every agent tile now carries one state chip — NEEDS
  YOU, EXITED, ASKING, STALLED, CHANGED, WAITING, WORKING, QUIET — and only the
  action that answers it: Approve/Deny on a detected permission prompt, Reply
  on a question, a stall, or a session that finished a turn while you were
  away (WAITING), Review on files the session changed. The chip replaces the
  old `needs you` and `stalled` lines, so the two states that used to carry a
  line break even; every other tile gains the one-line chip in exchange for a
  state that used to take reading eight peeks to find, now readable as "which
  pill is the amber one." The pty exit code is now recorded per session, so a
  dead pane reads as dead instead of merely silent.

## 0.8.0 - 2026-08-18

Two unrelated pieces of hardening: who a task-board card dispatches to, and who
can reach the app remotely.

- **Dispatch picks an agent by rule, not by list position.** DevDeck used to
  hand every task-board card to `agents[0]` — whichever preset happened to sit
  first in Settings — so reordering presets silently changed who did every
  task. An ordered set of rules now chooses instead: match a card's title
  (substring), a title glob, a project, or match always, first enabled rule
  wins. **Rules choose *who*, never *whether*** — nothing dispatches without a
  click. The card itself shows the agent that would run before you click it,
  names the rule that chose it when one did, and a chevron opens a menu to
  override it for that dispatch only. The rules themselves live in a new
  Settings editor, alongside a fallback default agent for when nothing
  matches. Two behaviours worth knowing rather than discovering: a **glob is
  anchored**, so `login` as a glob matches only the exact title "login" —
  `*login*` is the idiom for "contains", and the editor's placeholder teaches
  it, but it's easy to miss the first time. And **routing only ever targets
  AI-mode presets** — a rule pointing at a shell preset (e.g. a dev-server or
  build command) is skipped, the same as a rule naming a deleted preset,
  because dispatch pastes the card title in as a prompt and a fixed-command
  preset has no use for one. The **fallback changed too, not just rule
  targets**: with no matching rule and no default agent configured, dispatch
  now falls back to the first *AI-mode* preset rather than the first preset of
  any kind — a normal-mode preset sitting above your AI agents in Startup
  commands is never silently picked.
- **Fix: dispatching with no AI-mode preset configured used to proceed
  anyway.** With nothing to route to, the confirm dialog read "Start  on
  ..." with a blank agent name, and confirming it opened a bare shell tab,
  moved the card to "doing", and — after the usual 2.8s boot wait — pasted the
  raw card title into that shell as a literal typed command. Dispatch now
  refuses before the confirm is even shown, with a message that no AI agent
  preset is configured.

Remote access is still full remote code execution for any device that gets in —
this round changes *who gets in*, not what they can do once there. Five tasks,
eleven fix rounds; several of the defects it caught were in the plan itself, not
just the code.

- **Paired devices, not one shared token.** Enabling remote used to mint a single
  token that worked forever for anyone who ever saw it. Now a device pairs once
  with that token and gets its own, and Settings lists every paired device by
  name (a readable guess from its user-agent, e.g. "iPhone · Safari", editable)
  with when it was last seen and a Revoke button. Revoking one device stops it on
  its next connection and touches nothing else — the capability the old design
  had no way to express. The pairing token itself still never expires and can
  enrol unlimited devices, and regenerating it deliberately leaves already-paired
  devices working, so the device list and per-device revoke are the real
  mitigation for a leaked pairing link, not a nicety layered on top.
- **Devices go idle, not just revoked.** A new setting — 7 days, 30 days, or
  never — drops a device's record once it has sat unused past the window,
  checked at connection time rather than by a background sweep. **Shortening the
  window acts immediately**: any device already idle past the new setting is
  dropped within seconds of the change, even while remote access itself is off,
  and re-pairing is the only way back in.
- **The network the server binds to is now a choice, not a guess.** Three options
  — Tailscale/VPN, Local network, or the legacy Auto — replace the old silent
  fallback that quietly bound every interface whenever no tailnet address was
  found. Choosing **Local network means every device on that Wi-Fi or LAN can
  reach a full terminal on this machine**; the panel says so before you pick it,
  not after. Choosing Tailscale with no tailnet address now **refuses to start
  and says why**, instead of substituting the wide-open bind — a feature that
  can't honour the safe option should stop, not fall back to the unsafe one.
  Existing installs were migrated to **Auto**, the legacy behaviour, so nothing
  that worked yesterday silently breaks — but Auto can still bind everything
  when the tailnet happens to be down, and the panel marks it as the choice to
  move off, not the safe default.
- **Tokens are encrypted at rest.** Device tokens and the pairing token now live
  in the same `safeStorage`-encrypted store already used for git PATs and agent
  API keys, instead of in plaintext in `settings.json`. The renderer never sees
  a device token, only `{ id, name, createdAt, lastSeenAt }` for display. A
  legacy install's plaintext token is migrated into the encrypted store and
  removed from settings on first run.
- **Fix: closing the window mid-boot could wipe settings.json.** Settings load
  from disk asynchronously; the quit-time flush was wired to run regardless of
  whether that load had finished. Closing the app in the gap between launch and
  load meant the flush wrote the in-memory defaults over the real file, losing
  every setting, not only the ones this feature touches. The flush now waits for
  load to actually apply before it's allowed to write.

A third, unrelated piece: a race's or a pipeline's cost used to disappear the
moment its pane closed. It now survives.

- **Every finished run is kept, in a new Runs · all time section of the usage
  panel.** A task-board card reaching done, a race landing or being abandoned, a
  pipeline run reaching a terminal status, and an ad-hoc agent pane closing each
  add one row — newest first, filterable by kind and by project, showing date,
  kind, outcome, label, project, agents, duration and cost. A race row says
  whether it **landed or was abandoned**, which is the difference between money
  that bought something and money that bought nothing. Deleting the card, race,
  or pipeline afterward doesn't touch the row; it lives on its own in a new
  `runs.jsonl`, independent of whatever spent the money, and it keeps the
  project's name as it was, so a removed project's history stays readable.
- **Totals exclude any run whose cost isn't a receipt, and say which kind of
  not-a-receipt it was.** A cost here is an attribution over a project
  directory and a time window — DevDeck prices a run by summing every agent
  transcript under the project's directory across the run's window, because
  Claude Code names transcripts by project rather than by pty, so a second
  session working in that same directory during the run lands in the same
  figure. Adding two such figures together would double-count the same money.
  So an excluded run is still shown, but is never added to a total: its own
  figure gets a `~` and a dashed underline so it can't be mistaken for a plain
  number, the total beside it counts only the summable rows, and the number
  left out is stated right next to that total rather than silently vanishing
  from it — separating a run that genuinely **shared a project** from one whose
  price simply **couldn't be read**, which are different things to be told
  about your own money.
- **Whether a run shared a project is decided over the run's own window, not by
  looking at what happens to be open when it is filed.** This is the whole
  feature working or not working: a card is usually dragged to *done* long
  after its agent finished and its pane closed, so asking "is anyone else here
  right now?" at that moment would have let two cards dispatched into the same
  project each quietly claim the other's spend — two rows, both presented as
  receipts, adding up to roughly twice the real number. DevDeck now answers it
  from its own persisted record of every agent session's start and end, so the
  answer is the same however long the card sat in *review* first. The limit
  worth knowing: DevDeck can only account for agents **it** started. Type
  `claude` straight into a plain shell pane and it writes no session record, so
  a run covering that window is still filed as a receipt over money that was
  partly that agent's.

## 0.7.13 - 2026-08-13

Two features. One is finished; the other is built, reviewed hard, and has never
successfully run — and this note says which is which.

- **Agent tiles show what each session is actually doing.** Every Mission Control
  tile now carries a two-minute sparkline of its agent's terminal activity, so a
  session that has gone quiet looks different from one that is still producing.
  It replaces the stalled ribbon and the relative-time text, which said the same
  things in words, so the tile carries no extra chrome. It measures output volume,
  not usefulness: an agent repainting a spinner with ordinary line endings reads as
  active, and one repainting in place with a bare carriage return reads as silent.
  Read it for pace, not for progress — three attempts to make it distinguish real
  work from repaint noise all failed, and pretending otherwise was the worse option.
- **Race two or three agents on one card (new, and unproven).** Give a task-board
  card to several agents at once and each gets its own git worktree. Each is told
  to commit when it finishes; the same gate command then runs **inside that agent's
  worktree**, and anything whose gate fails is eliminated on the exit code — a fact,
  not a judgement. You read the survivors' diffs and land one, which arrives in your
  working tree unstaged so you write the commit message rather than inheriting an
  agent's. Cost is attributed per entrant, which works because each worktree is its
  own directory and therefore its own transcript.

  **It has never completed a race.** Three live attempts died before any agent
  committed — almost certainly an antivirus behaviour shield killing the Electron
  process tree, with the path and the confirmation test recorded in `NOTES.md`.
  What is proven is that dispatch creates distinct worktrees on distinct branches.
  Everything after an agent commits is verified by reading the code and by unit
  tests, not by watching it happen. Note also that a gate runs in a fresh checkout
  with no dependencies installed, so `npm test` alone will fail — use
  `npm ci && npm test` or something that needs nothing.
- **Fix: a confirmation dialog could hang forever.** Opening any second confirm
  while one was showing dropped the first one's promise, so whatever was waiting on
  it waited permanently. Harmless in most of the app's ten confirm sites and not in
  all of them — a caller that took a lock before asking would never release it. All
  of them now resolve as cancelled instead.

## 0.7.12 - 2026-08-11

Two things that were a trip to the terminal, and one design rule the app wasn't
keeping.

- **Pull latest without leaving the deck.** The status bar told you the branch and
  what was uncommitted, but getting the branch current still meant a terminal. A
  pull button now sits beside the branch, and carries the behind-count itself
  rather than adding a chip: neutral when there's nothing to fetch, accented with
  a number once you're behind. It only appears when the branch has an upstream. It
  is `--ff-only` on purpose — a one-click action should never invent a merge commit
  or leave a conflicted tree, so a diverged branch fails with git's own message and
  the resolution stays a conscious call in the terminal. The behind-count comes off
  the porcelain status the deck was already polling, so watching for it costs no
  extra process.
- **Closing another session takes one click.** Tidying up used to mean pulling a
  row into focus and then closing the focused pane — two steps, and it moved the
  thing you were watching. Rail rows now take a × on hover, a middle-click, or
  Delete when focused. No confirmation, matching every other single-pane close; the
  row vanishing is the feedback. At rest no row shows a ×, so the list weighs the
  same as before.
- **Fix: emoji out of the chrome.** DESIGN.md forbids them and three had slipped
  in — the welcome card's 👋 becomes the ensō (the brand mark belongs on the one
  card that introduces the app, and it draws in currentColor so it re-themes), the
  browser panel's 💬 becomes the pencil its tooltip already promised, and the empty
  work panel loses its party popper. Left alone deliberately: the 🚀 in the
  project-icon placeholder, which is user content teaching you an emoji is allowed
  there, and typographic marks like ✓ ✗ ❯ ⚑, which are text carrying meaning rather
  than pictographs.
- **Fix: rail rows stopped wrapping.** Reserving width for that hidden × is what
  keeps a row from shifting under the cursor, but it narrowed the row enough that a
  long project name pushed the session name onto a second line. The session name is
  what you scan for, so it never wraps now and the project name ellipsizes instead.

## 0.7.11 - 2026-08-07

Three things from the backlog, and one bug that only turned up by opening the
window rather than running the tests.

- **The starter commands are offered where you'd ask for them.** "How do I see the
  template start commands?" had an answer — Settings → Startup commands → *Add
  recommended* — but nothing at the launch screen said so. The empty-terminal
  launcher now offers the ones you're missing directly. It only appears when some
  are actually missing, so a complete config never sees it.
- **The worktree option tells you who is already in the tree.** It used to say only
  that a worktree "can't collide with an agent already working in this project" —
  advice, where it could give you the facts. It now names the sessions running
  there and what the tree has uncommitted, so ticking the box is a decision instead
  of a precaution. Still not a dialog: the plain click stays one keystroke.
- **Task cards and pipeline runs show what they cost.** DevDeck already read real
  token spend from Claude Code's transcripts, but only ever sliced it by model,
  project and day — never "what did *this* cost". A dispatched card now carries its
  estimated spend, and a running pipeline shows the total so far. Read it as an
  attribution rather than a receipt: everything that project's agents did while the
  card was open counts, because transcripts are keyed by project, not by terminal.
  Sub-cent work shows as `<$0.01`, never `$0.00`.
- **Fix: that same warning was naming agents that hadn't touched anything.** It
  claimed "claude 1, claude 2, claude 3, claude 5, claude 6 are already editing
  this project (one-file.md)" while the status bar said *1 change* — because git can
  say what changed in a directory but never which session changed it, so every
  session sharing a tree was credited with all of it. It now names who is working
  there, says what the tree has uncommitted, and claims nothing about who did it.
- **Enter adds a task again.** The board's box is multi-line so a pasted checklist
  keeps its rows, but it only committed on Ctrl+Enter, and almost every card is one
  line. Enter adds, Shift+Enter makes a newline, Ctrl+Enter still works, and pasting
  a checklist is unchanged.

## 0.7.10 - 2026-08-07

The MCP surface gets the two tools it was missing, plus a design pass that started
as a competitor teardown and ended up auditing DevDeck's own UI against its own
written rules — where the rules lost, twice.

- **An agent can replay your saved API requests.** `devdeck_http_requests` lists
  what you've saved in the API panel and `devdeck_http_send` replays one, returning
  the real status, timing and body — so an agent checks what an endpoint actually
  returns instead of guessing from the code. It can only send a request **you
  already saved**: it picks one by id and cannot supply a URL of its own, so there
  is no way to aim it at a host you didn't choose. Params, headers and auth
  (bearer/basic/api-key) are applied as the panel would; bodies are capped at
  20,000 characters. It's the one MCP tool that isn't read-only, because an HTTP
  request is whatever the endpoint makes of it — the tool description tells the
  agent not to replay anything that mutates state unasked.
- **An agent can read the browser panel's console and network log.**
  `devdeck_console_logs` returns console messages, uncaught exceptions, CSP and
  deprecation warnings, and recent requests with their status codes — so "the page
  is broken, here's the console" no longer needs you to copy anything out of
  DevTools. With one page open you don't even pass an id. Console capture is new:
  the panel only ever recorded network activity before this.
- Console messages are rendered the way DevTools renders them, so `%c`-styled logs
  (Electron's own security warnings, most logging libraries) no longer arrive with
  their CSS spliced into the message text, and `%s`/`%d` placeholders are filled in.
  One caveat worth knowing: capture starts when the Browser panel attaches, so
  anything a page logged before that isn't in the buffer.

- **Active tabs are marked, not just tinted.** A terminal or editor tab showed it
  was active by shifting its background, which reads as *hover*, not *selected* —
  and DESIGN.md had been claiming for months that tabs carried an accent stripe
  they didn't have. They now carry a 2px accent underline. Three of the twelve
  design styles were already doing this; the default just never got it.
- **Segmented controls mark the active segment with weight, not only colour.**
  Edit/Split/Preview, the AI toggle, and the .NET panel modes tint the active
  segment *and* set it bold. The tint alone can't do the job: on Washi, 18% of the
  accent over its own ground measures 1.2:1, and even a solid accent fill only
  reaches 2.9:1 — under the 3:1 floor for a UI element. On a light theme a tint can
  never be the marker, so the weight is what actually carries it.
- **Quotes in the markdown preview no longer italicise the whole block.** Italic
  made `*emphasis*` inside a quote render exactly like the quote around it, so the
  emphasis vanished. The quote is now marked by its bar and muted text only.
- **Washi's dividers hold up where they're load-bearing.** The "strong border"
  value is derived by mixing the border toward the text colour, which gains far
  less contrast on a light ground than a dark one — 2.51:1 on Washi against ~3.7:1
  everywhere else. Washi now states its own value, at 3.05:1.
- **Two accent-filled buttons had labels you couldn't read on Washi** — the
  overview segments and the usage window picker used the page background as their
  text colour instead of the on-accent token, giving cream-on-amber at 3.2:1. Now
  5.13:1.
- **Fix: the Kinetic style's tab animation works again.** Kinetic springs its own
  underline in, and the new base underline painted instantly at full width behind
  it — so the animation was invisible and at rest you saw a doubled line. Kinetic
  drops the base rule.

Also, for anyone (or anything) doing UI work here: `DESIGN.md` now documents the
active-state grammar and badge tiers, **including a list of the places the code
doesn't follow them** rather than asserting a compliance it doesn't have. There's a
new `devdeck-design` skill carrying the token-first workflow and a review checklist
— including the two `themes.ts` traps that make theme changes look like no-ops.

## 0.7.9 - 2026-07-28

Everything here came out of real use, not the roadmap.

- **Agent output has colour again.** Claude Code, Codex and Gemini were rendering
  flat monochrome, which makes a long agent session genuinely hard to follow. The
  cause was `NO_COLOR`: chalk checks it *before* `TERM`, `COLORTERM` or the TTY
  test, so a single inherited `NO_COLOR=1` silences colour in every ink/chalk CLI.
  DevDeck passed its whole parent environment to the terminal, so whatever launched
  the app decided whether your agents got colour. It's now stripped for terminal
  children — it's a convention for pipes and CI, not for a terminal you're reading.
  `TERM` is pinned too: conpty ignores node-pty's terminal name, so on Windows the
  child previously inherited `xterm-256color` from Git Bash or *nothing* from the
  Start Menu. Colour no longer depends on how you started DevDeck.
- **Launch options on the agent button.** `+ <agent>` gains a caret; the button
  itself still launches instantly (one keystroke to a new session, unchanged). The
  caret opens options for that one launch — currently **a git worktree with a
  branch name**, so you can act on the "another agent is already editing this
  project" warning at the moment it matters instead of going to a separate modal.
- **The deck's per-project `+` asks which agent** instead of firing your first
  configured one. It names no agent, so launching a paid CLI off it was a guess.
- **The prompt composer no longer says "for Claude".** It always fanned out to
  whichever agent sessions you picked; the label just named your first preset,
  implying a lock that was never there. It now names the live session, or the count
  ("Write a prompt · 3 agent sessions…").
- **Remote panel tells you whether the phone will work off your Wi-Fi.** It now
  reports the interface actually bound — "Tailscale only (reachable anywhere on
  your tailnet)" vs "this Wi-Fi only (same network required)" — rather than what
  addresses merely exist. That difference was previously left for you to infer, and
  bringing Tailscale up *after* starting the server would show a private `100.x`
  address while the server was still listening on every interface, including the
  LAN. That case is now flagged with a **Restart remote** button.
- **Auto-update would have rejected every installer.** `package:signed` signed the
  exes *after* electron-builder had hashed them, so `latest.yml` described the
  unsigned bytes — ~7 KB and a different sha512 from what shipped. electron-builder
  now signs during the build, artifact names lost their spaces (GitHub rewrites
  those, 404ing the updater), stale artifacts are cleared first, and the script
  fails loudly if the manifest and the installer disagree. **If you published
  0.7.7 or 0.7.8, re-publish from this build.**

## 0.7.8 - 2026-07-27

- **Fix: the MCP bearer token is no longer written into `.mcp.json`** (security).
  0.7.7 inlined it as `"Authorization": "Bearer <token>"` — but `.mcp.json` is the
  file Claude Code expects you to commit ("designed to be checked into version
  control"), so the first commit after registering would have put a live token in
  git history. The entry now references `${DEVDECK_MCP_TOKEN}`, which Claude Code
  expands from the environment, and DevDeck sets that var in the agent sessions it
  starts. `.mcp.json` is safe to commit and share — a teammate supplies their own
  token. Re-running **Add to this project** rewrites an inlined token from 0.7.7.
  **If you registered on 0.7.7 and committed, treat that token as leaked:** rotate
  it in Settings → MCP.

## 0.7.7 - 2026-07-27

- **DevDeck is an MCP server** - agent CLIs can now *pull* context instead of you
  pasting it in. Turn it on in **Settings → MCP** and "Add to this project", and
  Claude Code gets `devdeck_projects`, `devdeck_db_connections`,
  `devdeck_db_tables` and `devdeck_db_query` - so an agent reads your project's
  live database itself, mid-task, rather than reasoning over a table you copied
  ten minutes ago. Registered in `.mcp.json` over HTTP (hosted by DevDeck, so the
  tools run in the process that already holds the connection pools).
  **Read-only and local:** writes are refused, credentials are never sent to the
  agent, results are row-capped, it binds to `127.0.0.1` only behind a bearer
  token, and it's off by default.
- **Pipeline gates can check ground truth** - two new gate modes, **Command
  succeeds (exit 0)** and **Command fails (non-zero exit)**, decide from the
  machine instead of from the agent's prose. "All tests pass now" satisfies a
  text gate whether or not it's true; `npm test` cannot be talked into passing.
  The second mode is how you assert a negative - `git diff --quiet` exits
  non-zero exactly when the tree is dirty, i.e. when the agent really did change
  something. Commands run in the project directory, are killed at their timeout,
  and a check that never launched fails rather than passing.
- **Hand a diff to a different agent** - the AI actions in Review changes gain a
  **with \<agent\>** picker, so "have Codex review what Claude just wrote" is one
  click. When the reviewer isn't the agent that last worked in the project, the
  prompt says so and tells it not to assume the changes are correct - an agent
  re-reading its own diff tends to defend it.
- **Conflict warning at dispatch, not after** - dispatching a task without a
  worktree now names any agent already editing that project ("claude 1 is
  already editing this project (store.ts, gate.ts)") and points at the worktree
  toggle. The in-flight conflict map only tells you once both agents have
  written; this is the same question asked while it's still avoidable.
- **`npm run typecheck`** - added, and now at zero errors. `electron-vite` builds
  without typechecking, so nothing had been running `tsc`; a stale error in the
  editor panel had been sitting there long enough that any new error was just
  more noise. Fixed by typing the editor ref from Monaco's own signature.

## 0.7.6 - 2026-07-27

- **One-click Resume** - the primary agent's launch button gains a quieter paired
  **↻ Resume**, so continuing your last session (`claude --continue`) is a peer of
  starting a fresh one instead of being buried in the agent dropdown. Only shown
  for agents that define resume args.
- **Terminal pane no longer sticks to the previous project** - after switching
  projects the pane kept rendering, and typing into, the *previous* project's
  shell, so anything typed after a switch went to the wrong session. Its
  xterm/pty attach effect is mount-once and the pane wasn't keyed on its terminal
  id, so React reused the instance without re-binding.
- **Commit honours staging** - the review modal offers per-file stage/unstage, but
  committing ran `git add -A` first, so a file you deliberately *unstaged* was
  re-staged and committed anyway. Staging anything now scopes the commit
  ("Commit staged (N)"); with nothing staged, commit-everything is unchanged.
- **Multi-statement SQL no longer silently truncated** - a pasted SQLite script
  (`CREATE …; INSERT …;`) ran only its first statement and dropped the rest with
  no error.
- **Pre-flight on the two clicks that spend money** - dispatching a board task
  fired instantly without naming which agent it used, created a worktree, and
  pasted the card title into the CLI; running a pipeline starts an agent session
  per step in whatever project is active. Both now confirm first. File triggers
  are already opted into, so they bypass it.
- **Permission-bypassing agents are marked** - `--dangerously-skip-permissions`
  (and `--yolo` / `--full-auto` / `--auto-approve`) were one-click cards styled as
  peers of a normal launch; they now carry a danger stripe and say what they skip.
  Matched on the command line, so custom agents are flagged too.
- **Ctrl+K no longer leaks into the shell** - app-reserved chords (Ctrl+K,
  Ctrl+1..9, Ctrl+Tab, Ctrl+Shift+P/F/B/R/J/K) were still encoded by xterm, so
  opening the switcher left a stray `^K` on the command line.
- **Ctrl+Shift+I works everywhere** - the prompt-composer chord was dead outside
  Terminal view while the launcher, shortcuts overlay and palette all advertised
  it; it now switches view first.
- **Palette finds the buried panels** - AI usage, the agents inbox and the
  pipeline builder had no palette entries (they existed only as unlabelled deck
  icons); rows now also show their shortcut.
- **Smaller legibility fixes** - the deck's "N changes" chip opens the diff;
  Mission's SYSTEM row folds ephemeral ports into "+N more" instead of ~24 chips;
  the usage dashboard's unexplained "other" bucket is now "outside DevDeck
  projects"; Run explains itself when `package.json` won't parse instead of
  claiming no runnable project type; HTTP errors surface the real
  `ECONNREFUSED`/`ENOTFOUND` instead of a bare "fetch failed"; agent-menu rows are
  keyboard-reachable buttons; a saved request no longer repeats its method chip;
  a newly added DB connection is selected.

## 0.7.5 - 2026-07-26

- **Inline Approve / Deny for agent permission prompts** - answer an agent that's
  waiting on a permission question straight from its Overview tile, without
  jumping into the session.
- **Curated recommended startup commands** - an "Add recommended" action that
  merges any of the bundled agent/command presets your config is missing.

## 0.7.3 - 2026-07-26

Consolidated entry: this release accumulated ~60 commits over two weeks and was
tagged without a changelog pass, so it is grouped by theme rather than split into
the untagged 0.7.1/0.7.2 that never shipped.

- **Extend Agent hub** - browse, preview, install and remove agent **skills and
  subagents** from a catalog (or a URL), scoped per project or per user, with
  full read-before-install and path-traversal guards.
- **Per-project visual identity** - a colored monogram tile per project (with
  optional emoji/color overrides), shown in the switcher and topbar.
- **Console deck declutter + cross-project Overview** - icon-first views and a
  leaner status bar; a new Overview terminal layout (focus+rail / grouped grid)
  spanning projects, with session rename and collapsible, persisted groups.
- **Agent supervision** - an explicit **"waiting for you"** state when an agent
  finishes a turn, a jump-to-waiting hotkey (Ctrl+Shift+J), per-tier notification
  sounds, and **one-click resume of agent sessions after a restart**.
- **Pipelines: branching, delays and manual checkpoints** - conditional routing
  between steps, delay nodes, and checkpoints that pause for you.
- **One-click Run** - a topbar Run for Node/.NET/Go projects, plus **Watch** in
  the .NET panel (build/test/watch now complete).
- **Startup commands** - per-agent and per-terminal startup commands.
- **Corporate proxy support** - proxy configuration applied to terminals and
  child processes.
- **Mobile client gains coding + AI** - not just terminals.
- **Session recordings export** - save a session as an asciinema `.cast`.
- **Composer image input** - drop or paste an image into the prompt.
- **Switcher** - MRU ordering, preselect-previous, Ctrl+Shift+K to flip to the
  previous project, and responsive columns with arrow-key navigation.
- **Accessibility pass** - a shared `<Modal>` (Escape, focus trap, roles) adopted
  across every modal, `IconButton` with aria-labels, deck keys / terminal tabs /
  accent swatches as real buttons, keyboard-and-focus tooltips, and full
  arrow/Enter/Escape navigation in context menus.
- **Design polish** - bundled mono font, scrim/radius token sweep, `--faint`
  retuned to clear AA contrast, unified section-label typography, and unified
  overlay entrance easing.
- **Hardening** - IPC upload directory confined to a project, write payloads
  capped, and traversal guards on skill install/remove.
- **Terminal** - explains *why* a shell died, including an Avast/fast-fail hint.

## 0.7.0 - 2026-07-10

- **Agent context files** - the tool cluster gains a **Context** popover listing the
  active project's agent memory files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`): open a
  present one in the editor, or create a missing one from a seeded starter template.
  Root-only; a lens over the real files the CLI agents already load.
- **MCP server catalog** - the MCP settings section gains an **Add from catalog**
  list of common servers (filesystem, github, memory, sequential-thinking,
  puppeteer, brave-search, postgres, sqlite, fetch, slack). One click drops an
  editable `npx`-based server template (command/args/env) into the project's
  `.mcp.json`; already-added servers show **Added** and disable.
- **File-ownership / conflict map** - Mission Control gains an "In-flight changes"
  section showing which agent is changing which files (across their worktrees), and
  flags a file two agents in the same project both touched as a **conflict** (a
  coming merge collision). Click an owner to jump to that session.
- **Task board** - a per-project kanban (**Todo · Doing · Review · Done**) as a new
  **Tasks** view (Ctrl+2). Create task cards (or paste a checklist), **dispatch** one
  to an agent in its own git worktree (toggle), and the card auto-moves to **Review**
  when that agent finishes a turn; jump to the session, open its diff, or move it on.
- **Token & cost dashboard** - the AI usage panel now shows real token counts and
  **estimated USD cost** (total, by model, by project, by day), parsed from Claude
  Code's local transcripts (`~/.claude/projects/**.jsonl`) - no provider API needed.
- **Mission Control refinements** - tiles sort **attention-first**, show
  **time-since-last-output**, **expand** to read an agent's recent output inline,
  and flag **stalled** agents (working but silent past a threshold).
- **Notifications hub** - a Settings section to get a **desktop notification** and/or
  **sound** when an agent needs attention (click the notification to jump to it).
- **Editor snippets** - insert a saved snippet at the editor cursor (previously
  snippets were composer-only).

## 0.6.0 - 2026-07-08

- **Mission Control - a supervision-first home.** The new **default view**
  reflects how work has changed: you spend your day *following* AI agents, not
  hand-editing code. It shows every live agent across *all* your projects as a
  tile (status + a live peek of its latest output), a cross-project **review
  queue** of repos with uncommitted AI changes (open the diff or fire the
  role-panel lenses), and a **SYSTEM** strip (Docker containers + listening dev
  ports). The **Editor is demoted** from a co-equal view to a tool you drop into,
  and deck agent-keys gained the same live output peek.
- **Console Deck shell** - the biggest layout change since launch. The left icon
  rail and resizable sidebar are gone; navigation moves to a slim **topbar**
  (brand · active-project switcher · view breadcrumb · command pill) and a bottom
  **Console Deck** - a live control surface where your agent sessions are "keys"
  grouped by project (status dot, rename, drag-to-agent, attention), alongside a
  view switcher, a tool cluster, and the git/branch/identity status folded in. The
  main panel is now full-width. Project management (add, group, reorder, presets,
  new-group) moved into the upgraded **Ctrl+K** switcher. Reskins across all
  themes & styles; keyboard: **Ctrl+1…6** switch view, **Ctrl+Tab** cycle sessions.
- **Fire one prompt at many agents** - the prompt composer gains a target selector
  (agent sessions grouped by project, with All / This-project / Idle presets) so a
  single prompt fans out to every chosen session at once; a confirm guards larger
  broadcasts.
- **Cross-project search** (**Ctrl+Shift+F**) - search file contents across *all*
  your projects at once (`git grep`, fixed-string, case-insensitive); results are
  grouped by project and clicking one opens the file at its line in the editor.
- **.NET build / test with clickable errors** (**Ctrl+Shift+B**) - run
  `dotnet build`/`test` for the active project and get MSBuild diagnostics as a
  clickable list that jumps to `file:line`; handles no-project and missing-SDK.
- **Role-panel review** (**Ctrl+Shift+R**) - fan the current changes out to a panel
  of agent reviewers, one per lens (correctness / security / .NET / performance /
  tests), laid out in the grid so each review is read side by side.

## 0.5.11 - 2026-07-07

- **Refined visual craft (every theme & style)** - a global design-token pass that
  makes the whole app feel more premium while staying calm and legible: a bundled
  **Inter + Geist Mono** type pair (shipped offline, no download), a refined type
  scale, a layered **elevation** system (soft shadows on cards, menus and modals,
  tuned per light/dark), unified motion timing with a subtle button-press response,
  and **tabular numerals** so counts, durations and status digits line up. It
  re-binds every theme and style with no layout changes; your terminal font is
  untouched.
- **UI polish** - the primary **+ Claude** action is now a filled accent button; a
  keyboard **focus ring** works in every style and the Settings theme/style pickers
  are keyboard-reachable; a single terminal now fills the cockpit instead of a small
  card; the command-palette hint shows the correct **Ctrl+Shift+P**; Settings shows
  all seven themes (Aurora/Neo were cut off); and inline `...`/edit glyphs are now
  crisp icons.
- **Performance** - the status bar throttles its git polling and pauses while the
  window is hidden; mobile session sync only runs when the remote server is enabled.

## 0.5.10 - 2026-07-01

- **Fix** - eliminated a cursor hand/arrow flicker caused by hover-lift transforms
  in the newer styles.

## 0.5.9 - 2026-07-01

- **Modern look & motion** - an animated icon rail and a **global motion layer**
  (floating surfaces ease/scale in, interactions give press feedback; all disabled
  under `prefers-reduced-motion`), plus three new opt-in skins: **Aurora Glass**,
  **Neo Holographic**, and **Kinetic Minimal**. DESIGN.md synced.

## 0.5.8 - 2026-07-01

- **Image-preview editor tabs** - open images in the editor as preview tabs.
- **Expandable icon rail** - the rail expands to show icon + label.
- **Per-project saved commands** - a saved command runner scoped to each project.

## 0.5.7 - 2026-06-30

- **Agent pipeline live UI** - a per-step run timeline (status, gate notes,
  jump-to-session) plus a launcher in the new-terminal menu.

## 0.5.6 - 2026-06-30

- **Export to file** - export Database grids and API responses to **CSV / JSON**.

## 0.5.5 - 2026-06-30

- **API request chaining** - extract response values into session variables
  (`{{name}}`) for use in later requests.

## 0.5.4 - 2026-06-30

- **Per-project environment variables** - injected into terminals and agent
  sessions, encrypted at rest.

## 0.5.3 - 2026-06-30

- **Per-terminal shell override** - choose the shell per terminal.
- **Auto-update** - via electron-updater + GitHub releases (dormant until releases
  are public).

## 0.5.2 - 2026-06-30

- **Encrypted Git PATs** - stored encrypted, for HTTPS push.
- **API response tests/assertions** - assert on captured responses.
- **Opt-in remote TLS** - self-signed HTTPS/WSS for the remote server.

## 0.5.1 - 2026-06-29

- **Remote security hardening** - constant-time token auth, mobile-client
  quote-escaping, and a task-runner allowlist.
- **Workflow** - push-on-attention notifications, pipe a result into an agent,
  Database query history, and renameable sessions.

## 0.5.0 - 2026-06-29

- **Task runner** - run saved project commands/tasks.
- **Agent triage inbox** - every session, attention-first, with quick reply.
- **Workspace presets** - saved workspace layouts.
- **AI usage dashboard** - session activity by agent & project.

## 0.4.8 - 2026-06-29

- **Network → API** - the Network inspector has a **→ API** button that loads the
  selected captured request (method, URL, headers, body) into the API client to
  replay or edit. Disabled for tunneled HTTPS captures.
- **DESIGN.md** rewritten in Google's DESIGN.md token+rationale format (front-matter
  design tokens + canonical sections), and a repo **CLAUDE.md** added that points
  agents at it for UI work. (Docs only.)

## 0.4.7 - 2026-06-29

- **Right-click context menus** - on projects (Open / Move to group / Remove),
  terminal tabs (Rename / Split right / Split down / Close), and API requests &
  collections (Open / Duplicate / Move to / Delete). Cursor-positioned, dismissed
  by clicking away.
- **Undo toasts** - deleting an API request or collection now removes it instantly
  and shows a "Deleted X · Undo" toast (restoring it at its original spot) instead
  of a blocking confirm dialog.

## 0.4.6 - 2026-06-29

- **Cross-panel drag** - drag an editor file, or a database table, onto a running
  agent session in the sidebar to feed it to that agent: a file inserts its
  `@path`, a table inserts `SELECT * FROM <table>`, and the view jumps to that
  terminal. Generalizes the old "send @path to the last agent" button into a
  gesture that can target any specific session.

## 0.4.5 - 2026-06-29

- **Modern look (opt-in)** - a new **Graphite** theme (cool near-black neutrals
  with a vivid indigo accent) and **Modern+** style (crisp radii, hairline borders
  with soft elevation, vivid filled accent buttons, focus rings, snappy
  micro-interactions). Settings → Appearance; the warm wabi-sabi default is
  unchanged.
- **Drag & drop** - reorder projects (drag onto another project, or onto a group
  header to move it); drop an OS folder onto the project list to add it as a
  project; reorder API requests and collections; and **drag terminal tabs to
  reorder, or drop one onto a pane to split** (VS Code-style 4-way drop zones).
  Terminal sessions persist across a tab move - no restarts.

## 0.4.4 - 2026-06-29

- **SQL Server support** - a fourth database engine (Database panel → New
  connection → **SQL Server**) via the pure-JS `mssql`/`tedious` driver (no
  native build, like `pg`/`mysql2`). Connect / test / list tables / run SQL
  like the others; the **SSL** toggle maps to `encrypt` with
  trust-server-certificate so local/dev instances work. Default port 1433.
  Also usable from the mobile/remote DB client.

## 0.4.3 - 2026-06-29

- **AI settings** - new Settings → AI section: per-agent **default model** (injected
  at launch via the agent's model env var, e.g. `ANTHROPIC_MODEL`) and **API key**.
  Keys are encrypted at rest (DPAPI/`safeStorage`) and injected into the agent's
  terminal env at spawn - never written to `settings.json` or sent back to the UI.
  A stored key flips that agent to pay-as-you-go API billing. (Usage/quota display
  is deferred - it needs per-provider APIs.)

## 0.4.2 - 2026-06-29

- **Lacquer style** - a new opt-in design style (Settings → Appearance → Style):
  frosted-glass surfaces, gilded gradient accent buttons, a soft accent glow on
  active tabs / rail / the ensō, and deep layered shadows. Animated - a periodic
  light-sheen sweep across accent buttons and a slow breathing glow on the ensō
  (both honor `prefers-reduced-motion`). Purely additive; existing styles and the
  default are unchanged.
- **Local signed builds** - `npm run cert:make` then `npm run package:signed`
  produce an Authenticode-signed build using a self-signed cert trusted on your
  machine, to avoid unsigned-binary antivirus / SmartScreen false positives.
  (Personal-use only; distribution needs a purchased OV/EV cert.)

## 0.4.1 - 2026-06-29

- **Wabi-sabi design pass** - a real ensō brand mark (rail logo + sidebar)
  replacing the placeholder; a faint ensō watermark behind empty states so they
  read as intentional space; lifted muted/faint text contrast across all themes
  (the faint tier was failing WCAG AA); the Settings modal now dims + blurs its
  backdrop for focus.
- **Terminal toolbar declutter** - regrouped into create / layout / pane clusters,
  with the secondary tools (record, recordings, worktrees, review changes) moved
  into a `⋯` overflow menu and the redundant composer button dropped. 13 → 10.

## 0.4.0 - 2026-06-28

- **Network debugging panel (Milestone 4)** - a local loopback HTTP forward proxy
  (off by default) that captures traffic for inspection: full HTTP with
  gzip/deflate/br body decoding; HTTPS tunneled via CONNECT (metadata only - no
  MITM). New **Network** view with a live request list, a headers/body inspector
  (JSON pretty-printed), and host / method / status / project filters. Point a
  client's `HTTP_PROXY` / `HTTPS_PROXY` at the proxy address to capture it.

## 0.3.4 - 2026-06-28

- **Tooltips everywhere** - swept the rest of the icon/affordance buttons across
  all modals and panels onto the custom `data-tip` tooltip (status-bar items show
  theirs upward so they don't clip).
- **Plain hyphens** - replaced em-dashes ("—") with regular hyphens ("-") in all
  UI text and labels, per preference.

## 0.3.3 — 2026-06-28

- **Tooltips** — hover any icon button (the rail, terminal toolbar, sidebar,
  status bar) and a styled tooltip explains what it does after a brief pause.
  Hidden by default; rendered as a fixed-position chip so it never clips against
  the rail or panes. Opt-in via `data-tip` — richer and more legible than the
  old native title tooltips.

## 0.3.2 — 2026-06-28

- **AI on the diff** — Review changes now has AI actions: **Review / Explain /
  Commit msg / PR description** feed the working diff to an agent (in the right
  repo or worktree) and ask for exactly that. Turns the review surface active.
- **Open PR** — from Review changes, push the branch and open a pull request.
  On **Azure DevOps** it creates the PR via the API (using your Work PAT) and
  opens it; on GitHub/other it pushes and opens the host's create-PR page.
  Detects the remote automatically, with a target-branch + title + description
  composer (draft the description with the AI button).
- Completes the loop: **Jira/Azure ticket → worktree → agent → review → PR →
  release board**, all in one window.

## 0.3.1 — 2026-06-28

- **Slim icon-rail layout** — primary navigation moved to a 58px icon rail on the
  far left: the five views (terminal / editor / API / database / browser) switch
  from the rail with an active accent indicator, and the cross-cutting tools
  (work, activity, standup, release, shortcuts, settings) sit at its foot. The
  sidebar slimmed to projects + sessions, and the top bar is now a breadcrumb +
  a **⌘K command pill**. Completes the modernization.

## 0.3.0 — 2026-06-28

Modernization pass — DevDeck looks like a contemporary product now.

- **Line-icon system** — a new inline-SVG icon set (Lucide-derived) replaces the
  Unicode glyphs across the sidebar, terminal toolbar, and status bar. One weight,
  one grid, currentColor; no icon font / dependency (proxy-safe). This is the
  single biggest "modern" upgrade.
- **Slate theme** — a cool slate-blue color theme that keeps the warm amber accent
  (warm-on-cool reads modern). Joins Sumi / Washi / Zen.
- **Modern Pro style** — a clean contemporary design style: 8px radii, subtle
  elevation, snappy transitions, a focus ring, tight type. Pairs with Slate.
- **New default look** — fresh installs open in **Slate + Modern Pro**. Existing
  setups can switch in Settings → Appearance (your six other styles + three other
  themes remain). 7 styles × 4 themes now available.
- Next: a slim icon-rail layout + top command bar (structural; coming separately).

## 0.2.6 — 2026-06-28

- **Phosphor CRT style** — the sixth and final design style: monospace chrome,
  a scanline wash with gentle flicker, and phosphor glow on accents. Set a green
  accent on a dark theme for the classic green-screen look. The design-style set
  is now complete: **Wabi-sabi, Modern Minimal, Neon, Flat Vector, Bauhaus,
  Phosphor CRT** — 6 styles × 3 color themes = 18 combinations.

## 0.2.5 — 2026-06-28

- **Bauhaus style** — a fifth design style: hard square corners (0 radius), heavy
  2px frames, filled uppercase accent blocks, square dots/pills, and a signature
  **hard offset shadow** (solid accent block, no blur) behind floating surfaces.
  Bold, structural, poster-like. Five styles now ship: Wabi-sabi, Modern Minimal,
  Neon, Flat Vector, Bauhaus — each combinable with any color theme.

## 0.2.4 — 2026-06-28

- **Flat Vector style** — a fourth design style: big rounded corners, **filled
  accent buttons**, fully-rounded pill badges, and soft card elevation that lifts
  surfaces off the background. Friendly and product-y; reads brightest on the
  Washi (light) theme. Four styles now ship: Wabi-sabi, Modern Minimal, Neon,
  Flat Vector — each combinable with any of the three color themes.

## 0.2.3 — 2026-06-28

- **Neon style** — a third design style: glassy blurred panels, glowing accents
  (active tab, accent buttons, focused inputs/pane), glowing status dots, and a
  subtle scanline wash. The glow is driven by your **accent color**, so it works
  with any theme — set a cyan accent on a dark theme for the classic neon look.
- **Modern Minimal, sharpened** — pushed further so it reads as a distinct style:
  tighter radii (modal 12→6px, controls →4px), denser padding, near-flat depth
  (crisp 1px edge instead of a soft glow), and tighter UI type.

## 0.2.2 — 2026-06-28

- **Design styles** — a new **Style** picker in Settings → Appearance, independent
  of the color theme. Ships **Wabi-sabi** (default — warm, soft, generous) and
  **Modern Minimal** (crisp small radii, flat surfaces, tighter spacing & snappier
  interactions — Linear/Vercel-style). Style × color theme combine freely (e.g.
  "Modern Minimal + Zen dark"); the choice persists. See `DESIGN.md`.

## 0.2.1 — 2026-06-28

- **Standup / worklog generator** — the ▤ sidebar button (or command palette)
  collects the commits you authored across every project in a time window
  (Today / 24h / 3 days / 7 days), plus uncommitted work and the session's agent
  activity, and renders an editable markdown standup: **Done / In progress /
  Next**. Tweak it and **Copy markdown** to paste into Jira or your standup.
  Commits are filtered to your git email per repo.

## 0.2.0 — 2026-06-28

- **Release / promotion board** — model a project's deploy stages (Dev → UAT →
  PROD), each mapped to a git ref, and see at a glance what commit sits in each
  and **how many commits are waiting to be promoted** to the next. Click a gap
  to see the exact commits, tick a **pre-flight checklist**, then either **send
  the promote commands to a terminal**, copy them, or **tag the release**.
  DevDeck never pushes for you — promotion stays explicit. Open via the
  ⬆ release button in the status bar or the command palette; stages + checklist
  are editable and stored per project in `.devdeck/release.json`.
- **Proxy support** — work-item calls now route through a corporate proxy
  (HTTPS via CONNECT tunnel, HTTP via absolute-form), configured in the Work
  drawer or auto-detected from `HTTPS_PROXY`/`HTTP_PROXY` env vars. Pairs with
  the existing "ignore TLS errors" toggle for locked-down corporate networks.

## 0.1.9 — 2026-06-28

- **Work panel (Jira + Azure DevOps)** — the ◷ sidebar button (or command
  palette) opens a drawer listing your assigned work items. **Start work** on a
  ticket launches an agent session (optionally in a fresh worktree) pre-seeded
  with the ticket brief — title, type, status, link, description — and asks it to
  investigate and propose a plan before changing code. Your day starts from the
  ticket, not a blank terminal. **Open ↗** jumps to the item in your browser.
  - Connect via the drawer's ⚙: Jira (base URL + email + API token + JQL) and/or
    Azure DevOps (org URL + project + PAT + WIQL). Tokens are encrypted on-device
    (safeStorage) and never read back into the UI. All calls happen in main (no
    CORS), with an **"ignore TLS errors"** option for corporate MITM proxies.

## 0.1.8 — 2026-06-28

- **Worktree-per-agent** — spin up an agent (or shell) in its own git worktree
  so parallel sessions on one repo don't collide. Settings via the ⑂ toolbar
  button / command palette: name a branch, pick an agent, and it creates a
  worktree in a sibling `<project>.worktrees/` folder and launches the session
  pinned to it. List and remove worktrees from the same place.
- **Unified change review** — the ✓ toolbar button (or "Review changes" in the
  palette, or a worktree's "review") opens a diff viewer for any project or
  worktree: per-file colorized diffs, **stage / unstage / discard**, and a
  **commit-all** with a message. Review what the agents wrote before it lands.
- Per-terminal working directory is now persisted (so worktree sessions survive
  restarts).

## 0.1.7 — 2026-06-28

- **Pipeline file-triggers** — auto-run a pipeline when files matching a glob
  change in a project. Configure in Settings → Pipelines → File triggers
  (project, glob like `src/**/*.cs`, target pipeline, debounce). Triggers are
  **off by default**; a fired trigger switches to the project and runs the
  pipeline, and won't start while another run is in progress. Watching ignores
  `node_modules`, `.git`, build output, etc. Fires are logged to the activity feed.
- Also lands in-progress API **request collections** (Postman-style saved
  requests sidebar) alongside the existing environments work.

## 0.1.6 — 2026-06-28

- **Per-step success gates** — a pipeline step can now require its agent's output
  to pass a check before advancing: "output contains", "does NOT contain", or
  "matches /regex/". On failure it retries up to N times, then either stops the
  run or continues. The runner bar shows gate status live (✓ passed / retrying /
  ✗ failed). The starter pipeline's Verify step ships with a gate that re-runs
  until the test output shows no failures.
- **API environments** — define named environments (dev / UAT / PROD) of
  `{{variable}}` values and switch the active one from the API client. URL,
  headers, and body interpolate `{{tokens}}`; unresolved tokens are flagged.

## 0.1.5 — 2026-06-28

- **Agent pipelines** — define an ordered sequence of prompts (each routed to an
  agent) that runs hands-free: each step is sent, waits for the agent to settle,
  then the next fires. Same-agent steps reuse one session so context carries
  across them; tick "fresh" to force a new session. Edit pipelines in
  Settings → Pipelines (title, agent, prompt, reorder); run from there or the
  command palette. A floating runner bar shows step/progress with a Stop control;
  closing a pane mid-run is handled, and runs are logged to the activity feed.
  Ships with a starter "Investigate → Fix → Verify" pipeline.

## 0.1.4 — 2026-06-28

- **Terminal record & replay** — hit ⏺ in the terminal toolbar to record a
  session's output (with timing); ▷ opens the Recordings player to replay it
  with play/pause, restart, and 1×–8× speed. Recordings are saved per project
  under `.devdeck/recordings/` and survive restarts. A recording is auto-saved
  if you close the pane mid-record. (Also reachable from the command palette;
  recorded events show in the activity feed.)

## 0.1.3 — 2026-06-28

- **Browser network capture** — Comment Mode's "Send to AI" now includes captured
  network requests (summary + failed/4xx/5xx) alongside comments, console, and screenshot.
- **API smart-paste** — paste a cURL command into the URL bar and it auto-parses.
- **Activity feed** (⧗) — agent events (started / needs-attention / closed) across all
  projects; click to jump.
- **Canvas connectors** — link terminal cards with ⚯; lines follow pan/zoom; persisted.

## 0.1.2 — 2026-06-28

- **Command palette** (`Ctrl+Shift+P`): fuzzy-run any action — views, layouts, themes,
  new agent/SSH sessions, jump-to-session, settings. (Composer moved to `Ctrl+Shift+I`.)
- **Canvas zoom** (`Ctrl+scroll`, 40–200%; double-click to reset).
- **MCP settings** — manage the active project's `.mcp.json` (command/args/env).
- **Hardening (audit batch 2):** filesystem access confined to open project roots,
  editor refuses binary files, terminal fit() zero-dimension guard.
- Tests up to 34 (added fs-confinement + MCP round-trip).

## 0.1.1 — 2026-06-27 (hardened)

Security & robustness pass from a multi-agent audit (17 confirmed findings):

- **Security:** sanitize markdown preview (renderer XSS); SSRF guard on remote HTTP
  relay; remote DB access is read-only; WebSocket payload cap; remote server binds
  to the Tailscale interface when present instead of all-interfaces.
- **Robustness:** flush pending writes on quit (no more lost drafts/settings);
  atomic config writes (no corruption on crash); PTY replay no longer breaks
  mid-escape; canvas positions cleaned up; sqlite probe handle closed.
- **Tests:** first Vitest suite (26 tests) — layout engine, cURL parser, theme
  math, SSH builder, security guards.

## 0.1.0 — 2026-06-27 (first installable build)

First packaged release. Terminal-first dev cockpit:

- Multi-agent terminals (Claude/Codex/Gemini/custom) with Tabs / Grid / Canvas
  layouts, splits, persistence, session registry, resume, send-to-agent.
- Monaco editor (+ markdown Edit/Split/Preview), API client (+ cURL import),
  database (PostgreSQL/MySQL/SQLite), embedded browser with comment-to-AI.
- Prompt composer (@file + /snippet), project groups + Ctrl+K switcher, three
  wabi-sabi themes, status bar with git identity, Git accounts, SSH hosts.
- Mobile remote (terminals + DB + HTTP + file attach) over a token-guarded server.
- Installable via electron-builder (NSIS + portable).
