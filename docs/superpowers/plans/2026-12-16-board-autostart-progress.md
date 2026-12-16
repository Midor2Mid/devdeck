# Task Board Auto-Start and Live Activity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-project switch that starts a card's agent when it is dropped into Doing,
and a live activity strip (phase, last action, counts, last test result, elapsed) on
every dispatched card, derived from the agent's Claude Code transcript.

**Architecture:** A pure summarizer in `src/shared/boardActivity.ts` turns transcript
JSONL lines into an `ActivitySummary`. A single main-process watcher
(`src/main/boardActivity.ts`) tails the transcripts of watched cards. It resolves each
card to exactly one transcript or to none, and pushes changed summaries over IPC.
The renderer store persists per-project board prefs and each card's last summary,
routes drops through `moveOrStart`, and keeps the watch list in sync. `TaskBoard.tsx`
renders the control row, the "Starting…" state, and the strip, following a designer
spec.

**Tech Stack:** Electron + electron-vite, React, zustand, TypeScript, vitest (node env).

**Spec:** `docs/superpowers/specs/2026-12-16-board-autostart-progress-design.md`
(§7 holds the binding decisions made after the builder check).

## Global Constraints

- Switch label: **"Start agents when moved to Doing"**. Off by default, per project.
- Only a card with no `dispatchedAt` may auto-start. A card that already ran never
  starts a second agent.
- With the switch on, a drop does **not** move the card. It shows "Starting…" in Todo,
  and `dispatchBoardTask` moves it to Doing on success. Refusal or cancel leaves it in
  Todo.
- `dispatchBoardTask` returns `Promise<boolean>`. Every early return is `false`.
- `phase` is one of `"reading" | "editing" | "testing" | "running" | "thinking"`.
- `lastAction`: a verb plus a basename, or a verb plus the command's first one or two
  words. At most 60 chars, cleaned with `cleanLine` from `src/shared/safeText.ts`.
  Never a full path, never command arguments beyond the first two words, never agent
  prose.
- `lastCheck` is `"passed" | "failed" | null`, taken only from test or build commands.
- Counted entries have `timestamp >= dispatchedAt`.
- Push at most every 2000 ms, and only on change.
- Rebuild after a restart streams up to 64 MB (67_108_864 bytes). Past that, the
  summary carries `partial: true` and the UI says "at least".
- Main reads only files under `~/.claude/projects/` whose session id matches
  `SESSION_ID_RE` (`src/shared/paths.ts`). A cwd sent by the renderer selects a folder
  by encoding; it is never opened as a path itself.
- UI: DESIGN.md tokens only, one accent, state shown in form as well as color. No
  `.test.tsx`. Zustand selectors return stable slices. `npm run typecheck` at 0.

## Review Focus

1. **Two cards in the same folder dispatched seconds apart.** Each card must resolve
   to its own transcript or to `null`, never both to the same one.
   (Task 2: `"two cards same cwd: second card gets null until hook match"`.)
2. **The transcript ends mid-line while the agent is writing.** A partial last line
   must be held back until it is complete, not dropped or mis-parsed.
   (Task 1: `"partial trailing line is carried, not counted"`.)
3. **A drop while a dispatch confirm is already open for the same card, or a double
   drop.** Only one dispatch may run.
   (Task 3: `"second drop while starting is ignored"`.)
4. **A card removed, or its pane closed, mid-watch.** Tailing for it stops, and no
   summary is applied to a card that no longer exists.
   (Task 2 reconcile test; Task 3: `"activity for unknown card id is ignored"`.)
5. **A command line containing a secret or a long path**, e.g.
   `curl -H "Authorization: Bearer …"` or `cat C:\Users\x\clients\Acme\notes.txt`. Only
   the verb and the first two words, or a basename, may appear.
   (Task 1: `"lastAction never carries args past two words or a directory"`.)

---

### Task 1: Activity summarizer (shared, pure)

**Files:**
- Create: `src/shared/boardActivity.ts`
- Test: `tests/boardActivity.test.ts`

**Interfaces:**
- Produces:
  - `type ActivityPhase = "reading" | "editing" | "testing" | "running" | "thinking"`
  - `interface ActivitySummary { phase: ActivityPhase; lastAction: string; edits: number; commands: number; reads: number; files: number; lastCheck: "passed" | "failed" | null; partial: boolean; updatedAt: number }`
  - `interface ActivityState { summary: ActivitySummary; files: Set<string>; pending: Map<string, { check: boolean }>; carry: string }` (the internal accumulator; `pending` maps tool_use_id to whether that call was a test/build)
  - `function emptyActivity(): ActivityState`
  - `function feedActivity(state: ActivityState, chunk: string, sinceMs: number, now: number): ActivityState`: appends text, parses complete lines, and carries the partial tail.
  - `function isCheckCommand(cmd: string): boolean`
  - `function isActivitySummary(v: unknown): v is ActivitySummary` (a validator for persisted data)

- [ ] **Step 1: Write failing tests** in `tests/boardActivity.test.ts`, using
  hand-built JSONL lines shaped like a real transcript. An assistant line is
  `{"type":"assistant","timestamp":ISO,"message":{"content":[{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"C:\\x\\src\\board.ts"}}]}}`.
  A user line is `{"type":"user","timestamp":ISO,"message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":false}]}}`.
  - `"Edit then Write counts edits and distinct files"` → `edits 2`, `files 1` when both
    touch the same path, and `lastAction === "Editing board.ts"`, `phase "editing"`.
  - `"Bash npm test with is_error false → lastCheck passed, phase testing"`. Also
    `"…is_error true → failed"`.
  - `"non-check Bash leaves lastCheck unchanged"`, e.g. `git status` →
    `phase "running"`, `lastAction "Running git status"`.
  - `"Read/Grep/Glob → reads, phase reading"`.
  - `"entries before sinceMs are ignored"`.
  - `"partial trailing line is carried, not counted"`: feed half a line, assert counts
    unchanged, then feed the rest and assert it is counted.
  - `"malformed and non-tool lines are skipped"`.
  - `"lastAction never carries args past two words or a directory"`:
    `curl -H "Authorization: Bearer abc"` → `"Running curl -H"`, and a Read of
    `C:\Users\x\clients\Acme\notes.txt` → `"Reading notes.txt"`. Also: length ≤ 60,
    and no control characters.
  - `"PowerShell is treated like Bash"`.
  - `isCheckCommand`: true for `npm test`, `npm run test`, `npx vitest run x`,
    `pytest -q`, `go test ./...`, `cargo test`, `dotnet test`, `npm run build`,
    `npx tsc --noEmit`, `npm run typecheck`. False for `git status`, `npm install`,
    and `echo test`.
  - `isActivitySummary` rejects wrong types, unknown phases, and negative counts.
- [ ] **Step 2:** Run `npx vitest run tests/boardActivity.test.ts`. Expect FAIL
  (module missing).
- [ ] **Step 3: Implement** in `src/shared/boardActivity.ts`.
  - Map tool names: `Edit`/`Write`/`MultiEdit`/`NotebookEdit` → edits (verb
    "Editing"); `Bash`/`PowerShell` → commands ("Running"); `Read`/`Grep`/`Glob` →
    reads ("Reading"/"Searching").
  - Any other tool updates `lastAction` to `"Using <name>"` and does not change counts.
  - `phase` follows the last tool call. A check command gives `testing`.
  - A test or build command becomes `testing`, and its result sets `lastCheck`.
  - `thinking` is not computed here; the UI derives it when `updatedAt` is older than
    20 s while the card is working.
  - Basename: split on both slashes.
- [ ] **Step 4:** Run the test. Expect PASS.
- [ ] **Step 5: Commit:** `feat(board): pure transcript activity summarizer`.

### Task 2: Main-process watcher and IPC

**Files:**
- Create: `src/main/boardActivity.ts`
- Modify: `src/main/index.ts` (register IPC, stop on quit), `src/preload/index.ts`
  (an `boardActivity` namespace)
- Test: `tests/boardActivityWatch.test.ts` (mock `electron` as in
  `tests/projects.test.ts`; use a temp dir as the projects root)

**Interfaces:**
- Consumes: Task 1's `emptyActivity`, `feedActivity`, `ActivitySummary`;
  `agentSessions.get(termId)` (`src/main/agentSessions.ts`);
  `transcripts.listSessions(cwd, startedAt)` (`src/main/transcripts.ts`);
  `SESSION_ID_RE`.
- Produces:
  - `interface WatchEntry { cardId: string; termId: string; cwd: string; dispatchedAt: number }`
  - `function setWatchList(entries: WatchEntry[], opts?: { root?: string; now?: () => number }): void`
  - `function tick(): Promise<void>` (exported for tests; the 2000 ms interval calls it)
  - `function stopAll(): void`
  - `function onActivity(cb: (cardId: string, s: ActivitySummary) => void): void`
  - IPC: `ipcMain.on("boardActivity:watch", (e, entries))`, validated (array ≤ 200;
    strings ≤ 4096; finite numbers), then `setWatchList`. The push goes out as
    `webContents.send("boardActivity:changed", cardId, summary)`.
  - Preload: `boardActivity.watch(entries: WatchEntry[]): void` and
    `boardActivity.onChanged(cb): () => void`.

- [ ] **Step 1: Write failing tests:**
  - `"resolves via agentSessions entry and pushes a summary on first tick"`.
  - `"falls back to the single transcript started after dispatchedAt"`.
  - `"two cards same cwd: second card gets null until hook match"`: no push for an
    ambiguous card.
  - `"reads only new bytes on later ticks"`: spy on the read sizes.
  - `"pushes only on change"`: two ticks with no new bytes give one push.
  - `"reconcile: removed card stops tailing, interval stops when list empty"`.
  - `"rebuild caps at 64 MB and marks partial"`: write a file larger than the
    cap (inject a small cap through opts for speed; the default stays 67_108_864).
  - `"rejects a session id not matching SESSION_ID_RE and never opens a path outside
    root"`, e.g. a cwd containing `..` or an absolute path elsewhere.
  - `"follows a new cliSessionId for the same termId (/clear)"`.
- [ ] **Step 2:** Run it. Expect FAIL.
- [ ] **Step 3: Implement.**
  - Keep one record per card: `{ file, offset, state: ActivityState, lastPushed }`.
  - Read new bytes with `fs.open`/`read` from the offset.
  - A full read is a stream from 0 up to the cap. Past the cap, start from
    `size - cap` and set `partial`.
  - One `setInterval(tick, 2000)` while the list is non-empty. Clear it in `stopAll`,
    and call `stopAll` from the quit path in `index.ts`.
- [ ] **Step 4:** Run the focused test, then `npm run typecheck`. Expect PASS and 0.
- [ ] **Step 5: Commit:** `feat(board): main-process transcript watcher for card activity`.

### Task 3: Store: prefs, auto-start, activity, watch sync

**Files:**
- Modify: `src/renderer/src/board.ts` (add `activity?: ActivitySummary` to `BoardTask`;
  `restoreBoardTasks` keeps it only if `isActivitySummary`)
- Modify: `src/renderer/src/store.ts`
- Test: `tests/boardAutostart.test.ts` (drive `store.ts` through a stubbed
  `window.api`, as in `tests/paneHold.test.ts`)

**Interfaces:**
- Consumes: Task 2's preload `boardActivity.watch`/`onChanged`, and Task 1's types.
- Produces (store):
  - `boardPrefs: Record<string, { autoStart: boolean; worktree: boolean }>`, persisted
    in the workspace alongside `boardTasks`, and restored with validation (unknown
    keys dropped, non-booleans → false).
  - `setBoardPref(projectId: string, key: "autoStart" | "worktree", value: boolean): void`
  - `startingCards: Record<string, true>` (not persisted)
  - `dispatchBoardTask(id, opts): Promise<boolean>`: the existing behaviour, but every
    early return now resolves `false` and success resolves `true`.
  - `moveOrStart(id: string, column: BoardColumn): Promise<void>`. If
    `column === "doing"`, the project's `autoStart` is on, the card has no
    `dispatchedAt`, and the card is not already starting: mark it starting, then
    `await dispatchBoardTask(id, { worktree: prefs.worktree })`, then clear starting.
    The card is **not** moved by this function. Otherwise it calls
    `moveBoardTask(id, column)`.
  - `applyActivity(cardId: string, s: ActivitySummary): void`: sets `activity` on that
    card and persists it. An unknown id is a no-op.
  - Watch sync: a module-level `useStore.subscribe` computes the watch list. It holds
    the cards with `termId` and `dispatchedAt` that are in Doing, or whose term is
    still live. `cwd` is `worktree` or else the project path. It calls
    `window.api.boardActivity.watch` only when the list's key string changes.
- [ ] **Step 1: Write failing tests:**
  - `"autoStart off: drop into doing only moves"`: no dispatch call.
  - `"autoStart on: never-dispatched card dispatches with the project's worktree pref
    and stays in todo until dispatch moves it"`.
  - `"dispatch refused leaves card in todo and clears starting"`.
  - `"already-dispatched card dropped into doing never re-dispatches"`.
  - `"second drop while starting is ignored"`: one dispatch.
  - `"activity for unknown card id is ignored"`.
  - `"boardPrefs and card activity persist and restore; corrupt values are dropped"`.
  - `"watch list sent once per change, includes worktree cwd"`.
  - `"dispatchBoardTask resolves false on worktree failure and missing preset"`.
- [ ] **Step 2:** Run it. Expect FAIL.
- [ ] **Step 3: Implement** in the store as specified. Wire
  `boardActivity.onChanged(applyActivity)` once, where the other main→renderer events
  are wired in `App.tsx`.
- [ ] **Step 4:** Run the focused tests, then `npm test` and `npm run typecheck`.
  Expect all green and 0.
- [ ] **Step 5: Commit:** `feat(board): per-project auto-start on Doing and persisted card activity`.

### Task 4: Card design spec (designer)

**Files:**
- Create: `docs/superpowers/specs/2026-12-16-board-activity-ui.md`

- [ ] **Step 1:** The designer reads DESIGN.md, `TaskBoard.tsx`, the board CSS in
  `styles.css`, the spec, and Task 1's `ActivitySummary`. It writes the UI spec:
  - the control row (the switch, and the relocated worktree checkbox) with its copy
  - the "Starting…" card state
  - the Doing activity strip: the layout at the minimum card width, a form mark per
    phase, the `thinking` rule (summary older than 20 s while working), and how
    `lastCheck` passed/failed is shown by word and form
  - the Review/Done final tally, including the "at least" wording when `partial`
  - the `null` summary fallback
  - the exact tokens, and the exact copy strings
- [ ] **Step 2: Commit:** `docs(spec): board activity UI`.

### Task 5: TaskBoard UI

**Files:**
- Modify: `src/renderer/src/components/TaskBoard.tsx`, `src/renderer/src/styles.css`
- Create: `src/renderer/src/boardActivityView.ts` (the pure view helpers: labels,
  elapsed, the thinking rule, tally text)
- Test: `tests/boardActivityView.test.ts`

**Interfaces:**
- Consumes: the Task 3 store API (`boardPrefs`, `setBoardPref`, `startingCards`,
  `moveOrStart`, `BoardTask.activity`), Task 1's types, and Task 4's UI spec (the
  authority for copy and tokens).

- [ ] **Step 1: Write failing tests** for `boardActivityView.ts`, using the exact
  strings from the Task 4 spec: tally text, the partial "at least", the thinking
  threshold at 20 s, elapsed formatting, and the null fallback.
- [ ] **Step 2:** Run it. Expect FAIL.
- [ ] **Step 3: Implement.** The drop handler and any keyboard/menu move call
  `moveOrStart`. The worktree checkbox reads and writes `boardPrefs`. Selectors
  return stable slices.
- [ ] **Step 4:** Run `npm test`, `npm run typecheck` and `npx electron-vite build`.
  Then do a run-app pass with a scratch userDataDir: toggle the switch, check the
  persisted prefs, check that a card with a seeded `activity` renders the strip and
  the tally in two themes, and take screenshots. A drag can't be simulated over CDP:
  call `moveOrStart` through the store, and note in the report that the drag was not
  exercised.
- [ ] **Step 5: Commit:** `feat(board): control row, starting state and live activity strip`.
