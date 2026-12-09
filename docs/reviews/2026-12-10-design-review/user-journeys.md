# User journeys: end-to-end audit

2026-12-10 · branch `main` (71473fa), clean tree · read-only code trace, plus
the reviewer's screenshots in `shots/` (01–06, Slate + Modern Pro). The app was
not run for this lane, so every claim below cites the code path behind it.
Severity is judged against the user's job: Blocker means the job fails or work
is lost, Major means a stranger stalls or is told something wrong, Minor means
friction that only costs time.

## Verdict

The **first five minutes are good**. Going from nothing to a running agent takes
two clicks. The empty state is one object with one accent, and the PATH probe
warns before a card does nothing. That is S2 of
`docs/beta/05-validation-criteria.md` with room to spare.

**The product weakens after the first five minutes**, in the parts PRODUCT.md
says are the point:

- **Supervising while away.** A finished turn never reaches you once you have
  left the window.
- **Coming back after something broke.** Several failure states answer with a
  generic `Restart` or `Reload` that repeats the failure. One state reports the
  wrong thing (the unreadable-`workspace.json` bar).
- **Shipping work.** Worktree removal is a one-click `--force` that discards
  uncommitted edits.

The phone journey works once paired. It cannot tell "you are no longer paired"
from "your Wi-Fi blinked", so a stranger whose device expired retries forever.

Two of the findings trip the beta's stop-the-line rules before any user has
seen them:

- **L3 (data loss):** the worktree `remove` button.
- **L2 (wrong information acted on):** the unreadable-`workspace.json` bar.

None of the top ten needs a new token. Most are copy, a guard, or a
`.catch`.

---

## 1. First launch → first project → first running terminal

| # | Step | What the user sees | Code |
|---|---|---|---|
| 1 | Launch with no projects | Every view is routed to the first-run panel: "DevDeck", a one-line lede, an accent `Open folder…`, the agent-CLI sentence and the probe line (shot 01). The deck shows a second, dashed `Open folder…` | `NoProjects.tsx:28-44`, `App.tsx:541-549`, `Deck.tsx:33-38` |
| 2 | The probe finishes | One of: "Found on your PATH: `claude`, `codex`, `gemini`." / "None were found in PowerShell's PATH…" / "DevDeck couldn't read your shell's PATH…" / nothing yet | `NoProjects.tsx:50-75` |
| 3 | Click `Open folder…` (or Ctrl+O) | Native dialog titled "Open folder" | `projects.ts:168-175` |
| 4 | Choose a folder | The project becomes active and the view lands on **Terminal**: "Launch a command" plus cards grouped by category (shot 03) | `store.ts:2268-2275`, `store.ts:882-902`, `TerminalView.tsx:749-750` |
| 5 | Click the Claude card | A new agent tab is created. A double-click is swallowed (`launchGuard`). | `CommandLauncher.tsx:35-40, 154-156`, `launchGuard.ts:31` |
| 6 | The shell spawns | The terminal runs. On failure, see journey 6. | `TerminalPane.tsx`, `pty.ts:346-363` |

**Friction**

- **Major: the most dangerous card is placed like an equal.** "Claude (no
  permission prompts)" sits third in the first row at the same size as the
  others. A danger stripe and `SKIPS PROMPTS` mark it, but a stranger choosing
  "which Claude?" meets it before Codex. The first click a stranger makes can
  hand an agent unattended write access to their repository. Seed order is set
  at `settings.ts:203`; the grid renders in that order
  (`CommandLauncher.tsx:44-53, 132-196`; shot 03).
- **Minor: the hint describes a list that isn't there.** "Ctrl+K reopens this
  list later." is the last line of the first-run panel, which has no list. With
  zero projects, Ctrl+K opens the palette's "No projects yet. Open a folder to
  start." (`NoProjects.tsx:43`, `CommandPalette.tsx:461`). The line is stale
  from when Ctrl+K was the project switcher.
- **Minor: `Open folder…` can do nothing, and say nothing.** If `projects.json`
  is unreadable, `addProject` returns the store unchanged after the dialog closes
  (`projects.ts:177`). The persist bar explains it only if the user notices the
  bar.
- **Minor: errors from adding a folder have no handler.** `addProject` has no
  `try/catch`, so a rejected IPC becomes an unhandled promise and no feedback
  (`store.ts:2268-2275`).
- **Minor: the empty screen shows two identical primary actions.** The centre
  `Open folder…` and the deck's dashed `Open folder…` sit together on one screen
  (shot 01). The breadcrumb also reads "No project / Mission" while the stage
  is not Mission.
- **Minor: the probe's failure sentence is too long.** It runs three sentences
  ("They still run from a shell that has them — Git Bash or WSL — or through an
  alias. But if a launch does nothing, this is why.") and gives no action. The
  launcher's version of the same fact has an `Agent settings` button
  (`NoProjects.tsx:53-59` vs `CommandLauncher.tsx:61-84`).

---

## 2. Start an agent, leave, get alerted, come back and act

| # | Step | What the user sees | Code |
|---|---|---|---|
| 1 | Start an agent | From a launcher card, the tab bar's `+ Claude`, a deck strip `+` (asks which agent) or Mission's `Start a Claude session` (shot 02) | `ProjectStrip.tsx:52-66`, `MissionControl.tsx:333-370` |
| 2 | Leave (another app, or another pane) | Nothing yet | — |
| 3a | The agent asks a question (attention: bell or hook) | **When not visible:** a Windows toast "DevDeck · <sentence>", an in-app notification and an activity entry. The taskbar overlay shows the count and the deck shows `⚑ n want you`. | `store.ts:1214-1262`, `main/notify.ts`, `main/badge.ts`, `DeckWants.tsx` |
| 3b | The agent finishes a turn (waiting) | **No desktop toast.** An optional beep, which is off by default (`waitingSound: false`). The taskbar badge and the deck count do update. | `store.ts:1235-1239, 1612, 3277`, `settings.ts:607-611` |
| 4 | Click the toast | The window is raised and `jumpToTerm(termId)` runs | `notify.ts` `onNotifyActivate`, `store.ts:2163, 3285-3301` |
| 5 | Or click `⚑ n want you` (Ctrl+Shift+J) | Jumps to the session that has waited longest: attention, then stalls, then hand-backs. If none: toast "Nothing to jump to — the session that wanted you no longer does." | `DeckWants.tsx`, `store.ts:3304-3321` |
| 6 | Act | In the pane, or on Mission: `✓ Approve` / `✕ Deny` on the tile, which becomes the "sent" label, never "approved" | `MissionControl.tsx:534-570` |

**Friction**

- **Major: a finished turn never reaches someone who has left.** PRODUCT.md
  promises an answer to "which agent is waiting on me". The commonest wait — the
  agent finished and wants the next instruction — sends no desktop notification
  by design, and its beep is off by default. The taskbar overlay is the only
  signal, and it is a 16px digit. Someone in a browser for twenty minutes finds
  out only by looking (`store.ts:1235-1239`).
- **Major: a toast click on a closed session lands nowhere.** If the pane closed
  between the toast and the click, `jumpToTerm` walks the tabs, finds nothing
  and returns silently (`store.ts:3285-3301`). The window comes to the front
  showing whatever was last open. `DeckWants` already handles this case with a
  toast; the notification path does not.
- **Minor: jumping skips the recent-projects list.** `jumpToTerm` sets
  `activeId` without `recordMru` (compare `setActiveProject`,
  `store.ts:2307-2311`). After a jump from a toast or the wants control,
  Ctrl+Shift+K ("back to where I was") goes to the project before the one you
  were in, which breaks the round trip this journey depends on.
- **Minor: one count, two words.** Mission's header says "· n need attention"
  (`MissionControl.tsx:381`). The deck bar says "n want you". Both come from the
  same `wantsYou` predicate, and DESIGN.md (*The deck bar*) explains why the
  aggregate must say "want you". Mission is the one place that contradicts it.
- **Minor: a toast that can't show is only reported in Settings.** Windows
  attributes a toast only through the installed Start Menu shortcut
  (`APP_USER_MODEL_ID`). An unpacked or copied install (see the
  reinstall-via-file-copy practice) can fail silently, and `notifyState.error`
  surfaces only in Settings. That is honest, but nobody looks there while
  waiting on an agent.

---

## 3. Juggle several projects

| # | Step | What the user sees | Code |
|---|---|---|---|
| 1 | See your projects | The deck shows a strip **only** for projects with agent sessions, plus the active one. Cold projects are reachable only through Ctrl+K or Ctrl+Shift+K. | `deck.ts:187-216`, `Deck.tsx:31-48` |
| 2 | Switch | Click a strip label; Ctrl+K palette (previous project preselected); Ctrl+Shift+K, alt-tab style (hold Ctrl+Shift and tap K to walk) | `ProjectStrip.tsx:30-37`, `CommandPalette.tsx:356`, `store.ts:2336-2358`, `App.tsx:352-358` |
| 3 | Know which project needs you | Per-key status dot and `!` on the agent keys inside each strip. The strip label carries nothing. | `AgentKey.tsx`, `ProjectStrip.tsx:28-46` |
| 4 | Land | The project restores its own view; a project never opened before lands on Terminal | `store.ts:2302-2318`, `resolveViewFor` |
| 5 | Close a pane | It closes at once with the toast "Closed <name> · Undo" (6s). Closing a multi-pane tab asks first. | `store.ts:3582-3591`, `TerminalView.tsx:243-258`, `Toasts.tsx:8` |
| 6 | Undo or reopen | `reopenLastClosed`: back into its own tab if that tab still exists, otherwise a new tab. Agents relaunch with `resumeArgs`. | `store.ts:3600-3655`, `closedSessions.ts:51-58` |
| 7 | Quit with agents running | Main's close veto dialog | `main/index.ts:325-352` |

**Friction**

- **Major: Undo can resume the wrong conversation.** `reopenCommand` builds
  `claude --continue` from the preset's `resumeArgs` (`closedSessions.ts:51-58`)
  and ignores the conversation the pane was bound to. With two Claude panes in
  one project, undoing a close resumes whichever transcript is newest, which can
  be **the other live pane's conversation**. `resumePlan.ts` exists precisely to
  refuse that guess on relaunch, and the undo path bypasses it.
- **Major: Undo promises more than it does for some agents.** For Gemini (empty
  `resumeArgs`) and for the "no permission prompts" preset, Undo starts a cold
  session, but the toast offers the same `Undo` as for a resumable one
  (`store.ts:3590`, `settings.ts:203-205`). The user believes the conversation
  came back.
- **Minor: Ctrl+Shift+K cycles blind.** Holding and tapping swaps the whole
  stage each tap with no overlay of the order, so with five or more projects
  you cannot see where you will land (`store.ts:2336-2349`). With fewer than two
  projects it does nothing silently.
- **Minor: a strip does not say its project needs you.** A project whose four
  or more keys are compressed (`COMPRESS_THRESHOLD`) can hide which key holds
  the `!` (`deck.ts:184-185`). Cold projects can't need you, which is correct.
- **Minor: the topbar tip is the only place the chords are taught.** "Ctrl+K
  find · Ctrl+Shift+K recent (hold to cycle)" appears only in the hover tip of
  the project chip (`Topbar.tsx:66`).

---

## 4. Review and ship work

| # | Step | What the user sees | Code |
|---|---|---|---|
| 1 | Notice changes | The deck bar shows `● n changes`, or `? changes` when the count couldn't be read | `DeckStatus.tsx:212-240` |
| 2 | Open the diff | "Review changes · <label>". The file list reads "Reading the working tree…", "Couldn't read the working tree - <git>" or "Working tree clean - nothing to review." | `ChangesModal.tsx:168-187` |
| 3 | Stage, unstage or discard a file | Discard asks through a **native** `confirm()` | `ChangesModal.tsx:204-227` |
| 4 | AI actions (Review, Explain, Commit msg, PR description) | Closes the modal and spawns an agent terminal with the diff | `ChangesModal.tsx:240-245`, `store.ts:2713-2731` |
| 5 | Commit | "Commit all" or "Commit staged (n)", then "Committed." | `ChangesModal.tsx:150-164, 266-284` |
| 6 | Open PR | The PR modal stacks over Changes: branch → `main` (hard-coded), host, push, then the create page | `PrModal.tsx:37-100` |
| 7 | Worktrees | "+ Agent in worktree", "Shell only", and a list with `review` and `remove` | `WorktreesModal.tsx` |
| 8 | Lens review (Ctrl+Shift+R) | **Also** titled "Review changes". Spawns one agent per lens, in grid layout. | `ReviewPanel.tsx:67`, `store.ts:2736-2758` |

**Friction**

- **Blocker: `remove` destroys uncommitted work in one click.**
  `WorktreesModal.tsx:174` calls `git worktree remove --force`
  (`main/worktrees.ts:124`) with no confirmation. The hint "its branch is kept"
  implies nothing is lost, but every uncommitted edit in that folder is gone,
  and a live agent session in it is not checked for. This is stop-the-line L3.
- **Major: the PR modal can hang with no explanation.** `remoteInfo().then(...)`
  has no `catch` (`PrModal.tsx:45-52`). On failure, host and branch stay "…" and
  the primary button stays disabled forever.
- **Major: "Draft with AI" writes where you can't see it.** `aiOnDiff` clears
  `changesTarget` but not `prTarget` (`store.ts:2727`). The agent writes the PR
  description in a terminal hidden behind the still-open PR modal. Getting it
  back means closing the modal, which loses its state.
- **Major: Azure without a PAT is a dead end.** The branch is pushed and then
  the user gets a paragraph about a missing PAT, with no link to the
  create-PR page that the copy tells them to open (`azurepr.ts:236-241`,
  `PrModal.tsx:149-155`). The permanent hint is version history ("0.14.0", "Work
  panel"), and every user reads it on every PR.
- **Major: "review" names four different things.** ChangesModal and ReviewPanel
  are both titled "Review changes". ChangesModal's AI button is "Review".
  Worktrees' `review` opens the diff. A stranger cannot predict which surface
  they will get.
- **Major: the worktree error is guessed.** `newAgentInWorktree` discards git's
  error (`store.ts:2701-2704`), and the UI shows "(does the branch already have
  one?)" (`WorktreesModal.tsx:66`). The Shell-only route shows git's real
  sentence for the same failure.
- **Minor:**
  - The lens review changes the layout to grid and never restores it
    (`store.ts:2743`).
  - The PR target is hard-coded to `main` (`PrModal.tsx:37`).
  - Discard uses the native `confirm()` rather than `confirm.ts`.
  - The changes chip is a `<span onClick>`, so the keyboard can't reach it
    (`DeckStatus.tsx:212-240`).
  - Enter in the commit field skips the `nothingToActOn` guard
    (`ChangesModal.tsx:278`).

---

## 5. Pair a phone and use a terminal from it

Surfaces: the **desktop** Settings → Remote, and the **phone** client
(`CLIENT_HTML` / `remoteClient.ts`, `pairPage.ts`), which has its own palette.

| # | Step | What the user sees | Code |
|---|---|---|---|
| 1 | Find it | Settings → "Remote (Mobile)", heading "Remote access (mobile)" | `SettingsModal.tsx:80, 2141` |
| 2 | Enable | A checkbox. Bind defaults to Tailscale, so with no tailnet the user gets a refusal under the Network cards. | `settings.ts:586-595`, `SettingsModal.tsx:2177-2181` |
| 3 | Configure | Network, expiry, port, token and TLS, all **above** the QR. The token is in plain text, even while remote is off. | `SettingsModal.tsx:2154-2228` |
| 4 | Scan or copy | "Server: running · …", QR, URL, `Copy link`, iPhone note, LAN warning | `SettingsModal.tsx:2230-2316` |
| 5 | Paired | The device appears on the next 5s poll | `SettingsModal.tsx:2082-2093` |
| 6 | Unpaired home-screen app | "Pair this device", three steps, a paste field | `pairPage.ts:136-152` |
| 7 | Connection drops | "disconnected - retrying" every 1.5s, forever. An in-flight answer shows "Connection dropped - the answer may not have arrived. Check the terminal." | `remoteClient.ts:307-316` |
| 8 | Device revoked or expired | The WS upgrade gets a 401 and the cookie is cleared, but the phone keeps showing "disconnected - retrying" | `server.ts:552-567` |
| 9 | Desktop afterwards | A broadcast icon, "Remote access enabled", whether or not a device is connected | `DeckStatus.tsx:273-277` |

**Friction**

- **Major: the phone can't tell why it is disconnected.** Revoked, expired,
  remote off, DevDeck closed, PC asleep and a Wi-Fi blip all render the same
  words. A revoked device never reaches the pair page that already exists for
  it. The only way out is a manual reload that nothing suggests
  (`remoteClient.ts:308-316`).
- **Major: the first-time path is buried under configuration.** Four
  configuration blocks precede the QR. On a fresh install without Tailscale,
  Enable is refused, and the fix ("Local network") is framed as a threat with
  stacked warnings (`SettingsModal.tsx:1941, 2154-2228`).
- **Minor: the token is always visible**, even while remote is off
  (`:2216`). That contradicts the panel's own "keep it private".
- **Minor: the desktop cannot show a live connection.** It can't answer "did it
  pair, is someone attached?" beyond "last seen".
- **Minor: three phrasings for one offline state**: "disconnected - retrying",
  "offline - try again when connected" and "not sent - reconnecting…"
  (`remoteClient.ts:311, 425, 612`).

---

## 6. Error and recovery

| Failure | What the user sees | Recovers without restart? | Code |
|---|---|---|---|
| Render error, global | "Something broke in the UI … Your terminals and sessions are still running in the background." + Copy diagnostics, `Try again`, `Reload` | Yes | `ErrorBoundary.tsx:35-59` |
| Render error, one region | "The Mission view hit an error … Switch away and back to retry this one." + `Try again` (modals add `Close`) | Yes | `RegionBoundary.tsx:167-189`, `App.tsx:518-660` |
| Deck crashes | "…Reload when you get a chance." **No Reload button.** `⚑ n want you` and the view keys disappear with it. | Partly | `App.tsx:606-611` |
| Renderer process dies | Logged to crashSink. No reload, no dialog: a blank or frozen window | **No.** Quitting kills every agent. | `main/index.ts:1385-1389` |
| Uncaught error in main | Native dialog: "DevDeck hit an error it could not recover from." + `Close DevDeck` | Honest exit | `main/index.ts:121-178` |
| Shell can't spawn | Grey text in the pane: "DevDeck could not start this terminal. shell: … Pick a different shell in Settings -> Terminal…", then the dead bar: "This process exited. Its output is above." + `Restart` | `Restart` repeats the failure | `pty.ts:346-363`, `TerminalPane.tsx:975-995` |
| Avast kills the shell (0xC0000409) | Exit code and four lines of antivirus advice, then the same dead bar | Same | `shared/termExit.ts:40-53` |
| Custom shell with a blank path | Text only, and **no dead bar** | Nothing to retry from | `TerminalPane.tsx:605-611` |
| Missing project folder | Notice bar with `Locate…` / `Remove from DevDeck` ("Nothing on disk is touched") | Yes, once located | `FolderNotice.tsx:62-79` |
| `workspace.json` unreadable | Bar: "…your tabs and layout are not being saved this session." + `Reload` | **It says the wrong thing:** loading stops before `projects` is set, so the user sees the **empty first-run screen** with projects intact on disk | `store.ts:2175-2187` vs `:2243`, `PersistBlockedBar.tsx:211-224` |
| `projects.json` unreadable | "…Your existing projects are not lost…" + `Reload` | `Reload` can't help, and no path is given | `store.ts:2193-2200` |
| Copy diagnostics | Says what it copies and that nothing is sent, with a manual-select fallback | Exemplary | `CopyDiagnostics.tsx:57-143` |

**Friction**

- **Major: the unreadable-`workspace.json` bar is wrong (L2).** A user with
  intact projects is shown the first-run screen and told only that tabs and
  layout are not being saved. They may "re-add" folders, or conclude their
  projects are gone.
- **Major: nothing recovers a dead renderer.** Agents keep running with nothing
  able to see or answer them, which is the case the region boundaries were
  built to prevent.
- **Major: the dead bar says the same thing whatever happened.** A terminal
  that never started and one that ran and exited both read "This process
  exited" with `Restart`. The store already knows which happened
  (`neverStarted`, `store.ts:913`; exit codes in `termExit.ts`).
- **Minor:**
  - The persist bars offer only `Reload`, with no path, "Show file" or "start
    fresh".
  - The deck crash card tells you to reload but has no button.
  - Settings is named in terminal text instead of a button, and spelled
    inconsistently (`->` vs `→`).

---

## Fix list: top 10, ranked by harm to the user's job

| # | Fix | Journey | Sev. | Effort |
|---|---|---|---|---|
| 1 | **Make worktree removal safe.** See below. | 4 | Blocker | S |
| 2 | **Load projects even when `workspace.json` is unreadable.** See below. | 6 | Major (L2) | S |
| 3 | **Tell a finished turn to someone who left.** See below. | 2 | Major | S |
| 4 | **Make the dead bar say what happened.** See below. | 6, 1 | Major | M |
| 5 | **Undo resumes the conversation it closed, or says it can't.** See below. | 3 | Major | S–M |
| 6 | **Give the phone a final state.** See below. | 5 | Major | M |
| 7 | **Fix PR modal failure and visibility.** See below. | 4 | Major | S |
| 8 | **Recover from a dead renderer.** See below. | 6 | Major | M |
| 9 | **Turn Settings → Remote into a pairing path.** See below. | 5 | Major | M |
| 10 | **Make jumps round-trip, and fix the first-contact copy.** See below. | 2, 3, 1 | Minor ×4 | S |

**1. Make worktree removal safe.**

- Before `remove`, read the worktree's dirty count and any live session whose
  cwd is inside it.
- Confirm through `confirm.ts` with `danger`, naming what will be lost: "Remove
  fix/x? 3 uncommitted changes in this folder will be deleted. The branch
  `fix/x` is kept." If a session is open there, add: "The Claude session
  running there will be closed."
- Drop `--force` when the tree is clean.

**2. Load projects even when `workspace.json` is unreadable.**

- In `init()`, set `projects` and `activeId` before the early return, and block
  only saving.
- Bar copy: "`workspace.json` could not be read, so tabs and layout from last
  time are not restored, and changes this session will not be saved. Your
  projects are listed as normal." Actions: `Show file` (accent) and `Reload`
  (secondary).
- Add a test: an unreadable workspace plus a good `projects.json` still loads
  the project list.

**3. Tell a finished turn to someone who left.**

- Raise the desktop toast for `waiting` only when the window is unfocused
  (`!document.hasFocus()`, already checked in `isVisible`).
- Add a separate toggle, "Notify when an agent finishes a turn", default on.
- Toast body: "<session> in <project> finished and is waiting for you."
  `attention` keeps its own wording.

**4. Make the dead bar say what happened.** Branch on `neverStarted` and the
exit code:

| Case | Copy | Actions |
|---|---|---|
| Never started | "This terminal didn't start. The reason is above." | `Open terminal settings` (accent), `Try again` (secondary) |
| Antivirus kill (0xC0000409) | "Your antivirus stopped the shell." | `Switch shell` (accent), `Try again` |
| Folder missing | Defer to the folder bar's `Locate…` | — |
| Clean exit | Keep "This process exited. Its output is above." | `Restart` |

Give the blank-Custom-path case the same bar.

**5. Undo resumes the conversation it closed, or says it can't.**

- Store the pane's bound session id in `ClosedSession`.
- Reopen with `resumeIdArgs` (`--resume {id}`) when an id is known, fall back to
  `resumePlan`'s refusal rules rather than `--continue`, and never guess between
  two panes in one folder.
- Toast copy depends on what Undo will do:
  - Resumable: "Closed <name> · Undo".
  - Not resumable: "Closed <name>. Its conversation can't be resumed · Reopen
    fresh".

**6. Give the phone a final state.**

- After three failed reconnects, probe `GET /`.
- On a 401, navigate to the pair page with "This phone isn't paired any more.
  In DevDeck, open Settings → Remote and scan the new code." Stop retrying.
- When the host is unreachable, show "Can't reach your PC. Is DevDeck open, and
  is this phone on the same network?" with `Retry now`. Back off from 1.5s to
  30s.
- Merge the three offline phrasings into one.

**7. Fix PR modal failure and visibility.**

- Add a `.catch` on `remoteInfo`: "Couldn't read this repository's remote -
  <git>" with `Retry`.
- "Draft with AI" closes the PR modal and toasts "Drafting in <terminal>.
  Reopen Open PR to paste it."
- On Azure without a PAT, open the web create-PR URL instead of the paragraph.
- Delete the version-history hint.
- Read the default branch from the remote instead of hard-coding `main`.

**8. Recover from a dead renderer.**

- On `render-process-gone` with any reason other than `clean-exit`, reload the
  window, at most once per 30s.
- Ptys survive in main, and the reattach path replays their output.
- If the reload itself fails, show a native dialog naming how many agents are
  still running.

**9. Turn Settings → Remote into a pairing path.**

- Order: Enable → status → QR and `Copy link` at the top. Network, expiry,
  port and TLS go under "Connection options".
- Hide the token behind `Show token`.
- On a Tailscale refusal, offer one action: `Use local network instead`.
- Show live connections: "1 device connected" in the panel and on the deck
  icon's tip.

**10. Make jumps round-trip, and fix the first-contact copy.**

- `jumpToTerm` records MRU and returns a boolean. The toast-click path reports a
  miss: "That session has closed."
- Mission's header says "n want you", matching the deck.
- `NoProjects` replaces "Ctrl+K reopens this list later." with "Ctrl+O opens
  another folder later. Ctrl+K finds anything."
- Move the "no permission prompts" preset to the end of the AI Agents group.
- Catch `addProject` rejections into a toast.

## Not covered in this lane

- Visual tokens and IA, which other reviewers have. In passing: the launcher
  cards' glyph icons render in accent (shot 03) against `CommandLauncher.tsx`'s
  own "no accent" note. That is for the tokens reviewer.
- The Tasks/board view, which is not on the four view keys.
- Pipelines.
- Behaviour on real phone hardware. PRODUCT.md notes it has never been rendered
  there, so journey 5 is traced from code only.
