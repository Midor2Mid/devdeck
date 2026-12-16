# Task board: start on move to Doing, and live progress on cards

Status: approved by the user 2026-12-16 (switch = option C; progress = activity only).

## 1. Intent

The user runs several agents from a project's Task board. Today a card only starts
work when you press **Dispatch**. Moving it between lanes is just a label, and a
running card shows a status dot, quiet time and cost. It shows whether the agent is
busy, never what it is doing. The user wants to:

1. move a card into **Doing** and have the work start, and
2. see each running task's progress live on the board, without opening its terminal.

Success: with the switch on, a drag into Doing starts the agent. Every Doing card
shows what its agent is doing now and how much it has done, refreshed within a few
seconds. A card that reaches Review keeps a final tally.

## 2. Goals, non-goals, anti-goals

Goals
- A per-project board switch: **"Start agents when moved to Doing"**, off by default.
- With it on, dropping a **never-dispatched** card into Doing runs the existing
  dispatch, with the same agent resolution, the same worktree choice and the same
  guards and confirmations it has today.
- A live **activity strip** on every dispatched card while it is in Doing, plus a
  frozen final tally once it is in Review or Done.

Non-goals
- A step bar of the form "3 of 7". Claude Code 2.1.348 writes no task checklist to
  its transcript; a search of every transcript on the user's machine found no
  `TodoWrite`/`Task*` calls. The user chose activity only. An agent-reported step
  tool is a possible later addition and is not in scope here.
- Auto-commit, pull request or merge when a card reaches Done. That is the separate
  "shipping" idea.
- Progress for non-Claude CLIs beyond what exists today (status dot and file-change
  count).

Anti-goals (failure even if it "works")
- Starting a **second** agent for a card that already ran (Review→Doing, Done→Doing).
- A drag starting an agent while the switch is off.
- Showing the agent's prose, prompts or file contents on the board. The strip shows
  only short derived labels: a tool verb plus a file basename or a command's first
  word.
- A React render loop or a pty-rate store churn. Summaries arrive on an interval, and
  selectors return stable slices (memory: zustand-getSnapshot-trap).

## 3. Constraints

- Electron main/renderer split. Transcripts are read in **main** only; the renderer
  gets a small summary over IPC.
- Transcripts live under `~/.claude/projects/<encoded cwd>/<session>.jsonl`. A worktree
  card's transcript is under the **worktree's** path.
- The link from session to transcript already exists: `agentSessions.ts` (the exact
  hook match) and `transcripts.ts listSessions(cwd, startedAt)`. Reuse them, and resolve
  to exactly one transcript or to none. Never guess between two.
- Read only the tail, and only new bytes since the last read. Never re-read a whole
  transcript per tick (`transcripts.ts` already caps a tail at 256 KB).
- Tests: vitest, node env, no `.test.tsx`. `npm run typecheck` stays at 0. UI follows
  DESIGN.md (tokens only, one accent, state shown in form and not only in color).

## 4. Approaches considered

- **Transcript tailing (chosen).** Claude Code already writes every tool call and its
  result as structured JSON. There is nothing for the user to set up, and DevDeck
  already reads these files.
- Claude Code hooks reporting each action. More immediate, but it means writing hook
  scripts into the user's Claude settings and adds another channel to keep correct.
- Parsing terminal output. Works for any CLI, but it is brittle: it scrapes text that
  was written for a person.

## 5. Design

### 5.1 The switch
- Lives in the board header for the active project. It is persisted per project (in
  the same persisted board state as cards), and defaults to off.
- With it on, a drop into Doing of a card with no `dispatchedAt` calls
  `dispatchBoardTask(id, { worktree })`, using the board's current worktree checkbox.
  The existing dispatch confirm, the "another agent is in this folder" warning, and
  the "no agent preset" refusal all still apply. If dispatch is refused or cancelled,
  the card goes **back to Todo**: a card in Doing must have an agent.
- With the switch off, or for a card that has already been dispatched, a drop only
  moves the card, exactly as today.
- Keyboard or menu moves follow the same rule as drag.

### 5.2 Activity summary (main)
- For each dispatched card whose session is live, or that is in Doing, main tails that
  session's transcript and keeps a running summary:
  - `phase`: `"reading" | "editing" | "testing" | "running" | "thinking"`, from the
    last few tool calls (Edit/Write → editing; a Bash/PowerShell command that looks
    like a test or build → testing; other commands → running; Read/Grep/Glob →
    reading; no tool call recently → thinking).
  - `lastAction`: a short label made of a verb plus a target, e.g. "Editing board.ts",
    "Running npm test", "Reading store.ts". It keeps the basename only (never a full
    path) and the command's first word or two (never its arguments past those). It is
    clipped to 60 characters and cleaned of control characters.
  - `counts`: `{ edits, commands, reads }` since dispatch, and the files touched by
    Edit/Write (a count, not names).
  - `lastCheck`: the result of the most recent test or build command,
    `"passed" | "failed" | null`, taken from the tool result's exit status or error flag.
  - `updatedAt`.
- It is pushed to the renderer at most every 2 s, and only when something changed.
  Tailing stops when the card leaves Doing and its session ends.
- If the transcript is unresolved (no match, or two candidates), the summary is
  `null`. The card then shows today's information, and nothing is guessed.

### 5.3 The card (renderer)
- A Doing card shows a compact activity strip: the phase as a word plus a small form
  mark, the last action, then `N files · M commands · last test passed/failed ·
  elapsed`. It sits alongside the existing dot, quiet time and cost, which do not move.
- A card in Review or Done shows the final tally only: `N files · M commands · 18m`.
- Exact layout, tokens and copy come from a designer spec (§6) before code is written.

## 6. Left to the builder and designer
- The visual design of the strip at the board's card width, across themes and styles,
  and how it degrades when the summary is null. The designer writes this spec.
- Exact rules for deciding that a command is a "test or build" (an allow-list of
  first words such as `npm test`, `npx vitest`, `pytest`, `go test`, `cargo test`,
  `dotnet test`, `npm run build`, `tsc`).
- IPC channel names and the summary type's file location (`src/shared/`).

## 7. Decisions after the builder check (controller's calls)

1. **The tally persists on the card.** `BoardTask` gains an optional `activity`
   summary (phase, lastAction, counts, lastCheck, updatedAt), saved with the card.
   Main counts only transcript entries timestamped at or after the card's
   `dispatchedAt`. It keeps a byte offset per watched session in memory. After a
   restart, it rebuilds once by streaming the whole transcript line by line, with a
   64 MB cap; past the cap it counts from the tail and marks the tally `partial`, and
   the card shows "at least".
2. **A drop with the switch on does not move the card itself.** The card stays in Todo
   and shows a "Starting…" state, and `dispatchBoardTask` moves it to Doing on success,
   as it does today. On refusal or cancel it simply stays in Todo, so nothing has to be
   reverted. `dispatchBoardTask` returns `Promise<boolean>`, and today's silent early
   returns (failed worktree, missing term) return `false`. `moveBoardTask` is not
   called on this path, so the baseline is captured once, by dispatch.
3. **Per-project board preferences.** A new persisted store map
   `boardPrefs: Record<projectId, { autoStart: boolean; worktree: boolean }>` is saved in
   the workspace with the cards. The worktree checkbox moves from component state into
   it, so it is now remembered per project, which is a small intended change. Both
   controls sit in a slim control row at the top of the board. Keyboard and menu moves
   go through the same store helper as a drop (`moveOrStart(id, column)`).
4. **Transcript resolution.** The first choice is the newest `agentSessions` entry for
   the card's `termId`; it follows `/clear` and resume. Failing that,
   `listSessions(cwd, dispatchedAt)` is used, where cwd is `task.worktree` or the
   project path, but only when exactly one transcript started after dispatch and no
   other watched card has claimed it. Otherwise the summary is `null` until a hook
   match arrives, and the card shows today's information. Non-Claude agents always get
   `null`.
5. **One poller in main.** The renderer sends the watch list (termId, cwd,
   dispatchedAt, card id) whenever the set of Doing or live cards changes. Main
   reconciles: it starts tailing new entries, drops removed ones, and runs a single
   2 s interval only while the list is non-empty. A summary is pushed only on change.
