# Ideas Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** DevDeck keeps a local usage log. Once a day it runs isolated
headless `claude` agents (one brief writer, four proposers, two managers)
that turn the log, crashes, the user's recent prompts and web research into
a ranked, evidence-backed shortlist. The shortlist is shown on an in-app
Ideas screen, and accepting an idea creates a Task board card.

**Architecture:** Main process: an allow-listed usage log (`usageLog.ts`); a
pure gather step and leak check; a `claude -p` runner with a fixed isolation
argument set; and an orchestrator (`ideas.ts`) that runs the stages, writes
reports and decisions under `userData/ideas/`, and exposes `ideas:*` IPC.
Renderer: `track()` calls, a `notes` field on `BoardTask`, Settings → Ideas,
and the Ideas modal.

**Tech Stack:** Electron, electron-vite, React, zustand, TypeScript, vitest
(node environment), `claude` CLI 2.1.x.

**Spec:** `docs/superpowers/specs/2026-12-15-ideas-report-design.md`

## Global Constraints

- 4-space indentation and double quotes. JSDoc on exported functions.
  Conventional commits ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `npm run typecheck` = 0 errors and `npm test` green at the end of every
  task.
- No `.test.tsx`. Vitest is `environment: "node"`. Main modules are tested
  by mocking `electron` (`tests/projects.test.ts`); the store through a
  stubbed `window.api` (`tests/paneHold.test.ts`).
- Don't edit `src/` while `npm run dev` is running.
- UI uses tokens only (`DESIGN.md`): one accent colour, state shown in form
  as well as colour, and it must hold across every skin.
- **Nothing is transmitted** except agent prompts to Claude via the user's
  own `claude` sign-in. No endpoints, no telemetry.
- **Agent isolation argument set (verified against `claude` 2.1.347 on
  2026-12-15: sign-in works, about 1.7k tokens of context):**
  - `-p --output-format json --model <model> --no-session-persistence`
  - `--setting-sources "" --settings {"disableAllHooks":true,"autoMemoryEnabled":false}`, plus env `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` (Task 6 canary, 2026-12-15: `--setting-sources ""` alone still loaded per-project auto-memory)
  - `--strict-mcp-config --mcp-config {"mcpServers":{}}`
  - `--tools ""`, or for Market only:
    `--tools WebSearch --allowedTools WebSearch` (no WebFetch: its reach to
    loopback/private addresses could not be established)
  - `--system-prompt <text>`
  - The prompt goes in on stdin. Do **not** use `--bare`, because it skips
    keychain reads, which breaks sign-in.
  - `--no-session-persistence` means DevDeck's own runs leave no
    transcripts, so they can't feed the next gather step.
- **Spec values:**
  - auto-run when the last finished run is more than 20 h old, starting
    3 min after launch
  - at most 2 proposers at a time
  - at most 5 finalists
  - raw usage lines kept 7 days; daily roll-ups kept 90 days
  - transcript window 7 days
  - default model `sonnet`
  - all three toggles default on

## Review Focus

1. **Two DevDeck windows or a fast relaunch.** The auto-run must not start
   twice, and two runs on the same day must not overwrite each other. The
   lock and the report id get a suffix (Task 7).
2. **`claude` signed out, or updated with changed flags.** The run fails
   with a stated reason in `incomplete[]`, and the screen shows it. It must
   not spin or report "no ideas" (Task 6).
3. **Agent returns prose or fenced JSON instead of bare JSON.** Extract the
   first JSON object. If that fails, the stage reports
   `failed: unparseable output` and the run carries on as partial
   (Task 5).
4. **The user quits mid-run.** The child process tree is killed (no orphan
   `claude.exe` left behind), and no half-written report is left on disk.
   The atomic write happens only at the end (Task 7).
5. **A huge transcript folder (hundreds of MB).** Gather reads only the
   files modified in the last 7 days, stops at the size cap, and must not
   block the main thread for seconds. It uses async reads (Task 3).

---

### Task 1: Usage event allow-list and log store

**Files:**
- Create: `src/shared/usageEvents.ts`, `src/main/usageLog.ts`
- Test: `tests/usageLog.test.ts`

**Interfaces:**
- Produces:
  - `USAGE_EVENTS: readonly string[]`, the exact allowed names
  - `isUsageEvent(name: unknown): name is UsageEventName`
  - `type UsageEventName`
  - `type UsageLine = { e: UsageEventName; t: number; n?: number }`
  - `type DailyRollup = Record<string /*YYYY-MM-DD*/, Record<UsageEventName, number>>`
  - In `usageLog.ts`:
    - `track(name: unknown, n?: unknown, now?: number): boolean`, which
      returns false when the event is dropped
    - `rollUp(now?: number): void`
    - `readUsage(now?: number): { lines: UsageLine[]; daily: DailyRollup }`
    - `clearUsage(): void`
- Event names are parameterised by **ids from closed sets**. Build
  `USAGE_EVENTS` from those sets (the `MainView` values, every `*Open`
  modal in the store, palette command ids, the pane kinds) as
  `view.open:<id>`, `modal.open:<id>`, `palette.run:<id>`,
  `pane.open:<kind>`, plus the plain events `board.dispatch`,
  `remote.connect`, `ideas.generate` and `op.slow:<opId>` (op ids:
  `startup`, `project.switch`, `search`).
- Storage:
  - `userData/usage-events.jsonl`: append-only, like `ledger.ts`
  - `userData/usage-daily.json`: written with `atomicWrite`
  - rate limit: 60 events per 10 s
  - `n` must be a finite number from 0 to 10⁷; anything else is dropped

- [ ] **Step 1: Write failing tests**

```ts
it("drops names outside the allow-list", () => { expect(track("view.open:../../x")).toBe(false); expect(readUsage().lines).toHaveLength(0) })
it("appends an allowed event", () => { expect(track("view.open:tasks", undefined, 1000)).toBe(true); expect(readUsage().lines[0]).toEqual({ e: "view.open:tasks", t: 1000 }) })
it("drops a non-finite n", () => { expect(track("op.slow:startup", "9")).toBe(false) })
it("rate-limits past 60 in 10s", () => { for (let i = 0; i < 61; i++) track("view.open:tasks", undefined, 5000); expect(readUsage().lines).toHaveLength(60) })
it("rollUp folds lines older than 7 days into daily counts and keeps 90 days", ...)
it("never writes over a jsonl it could not read", ...) // same latch as crashSink compaction
```

- [ ] **Step 2: Run `npx vitest run tests/usageLog.test.ts`.** Expected:
  FAIL, module not found.
- [ ] **Step 3: Implement both files.** Mock `electron` `app.getPath` to a
  temp dir, as `tests/projects.test.ts` does.
- [ ] **Step 4: Run the tests.** Expected: PASS. Then
  `npm run typecheck`. Expected: 0 errors.
- [ ] **Step 5: Commit** `feat(usage): allow-listed local usage log`

### Task 2: `track` over IPC and instrument the renderer

**Files:**
- Modify: `src/main/index.ts` (next to `diagnostics:report`, about line 1036)
- Modify: `src/preload/index.ts` (new `usageLog` namespace; `usage` is
  already used for tokens)
- Modify: `src/renderer/src/store.ts` (`setView`, every `set*Open(true)`,
  `dispatchBoardTask`)
- Modify: `src/renderer/src/components/CommandPalette.tsx` (palette run)
- Create: `src/renderer/src/track.ts`
- Test: `tests/track.test.ts`

**Interfaces:**
- Consumes: `track` and `isUsageEvent` from Task 1.
- Produces:
  - preload `window.api.usageLog.track(name: string, n?: number): void`,
    via `ipcRenderer.send("usageLog:track", { name, n })`
  - renderer `track(name: UsageEventName, n?: number): void`, which never
    throws
- Main: `ipcMain.on("usageLog:track", (_e, p) => usageLog.track(p?.name, p?.n))`.
  Rollup runs once in `app.whenReady`.
- Also `ipcMain.handle("usageLog:clear", () => usageLog.clearUsage())` and
  preload `window.api.usageLog.clear(): Promise<void>`, which Settings →
  Ideas → "Delete usage log" uses in Task 10.

- [ ] **Step 1: Write failing tests** with a stubbed `window.api`:
  - `setView("tasks")` sends `view.open:tasks`
  - `setUsageOpen(true)` sends `modal.open:usage`, and `setUsageOpen(false)`
    sends nothing
  - `dispatchBoardTask` sends `board.dispatch`
  - `track` doesn't throw when `window.api.usageLog` is undefined
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add the calls inside the store actions, not in
  components, so every entry point is covered once.
- [ ] **Step 4: Run tests and typecheck.** Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `feat(usage): record view, modal, palette and dispatch use`

### Task 3: Ideas settings and the gather step

**Files:**
- Create: `src/shared/ideas.ts` (all shared types, below)
- Create: `src/main/ideasGather.ts`
- Modify: `src/renderer/src/settings.ts` (`AppSettings.ideas`, `DEFAULTS`,
  the `load()` merge)
- Test: `tests/ideasGather.test.ts`, `tests/ideasSettings.test.ts`

**Interfaces:**
- Produces, in `shared/ideas.ts`:

```ts
export type IdeaModel = "sonnet" | "opus" | "haiku"
export interface IdeasSettings { enabled: boolean; includeConversations: boolean; includeWeb: boolean; model: IdeaModel }
export const IDEAS_DEFAULTS: IdeasSettings = { enabled: true, includeConversations: true, includeWeb: true, model: "sonnet" }
export function normalizeIdeasSettings(raw: unknown): IdeasSettings
export type Lens = "friction" | "manual" | "market" | "subtraction"
export type StageName = "gather" | "brief-usage" | "brief-conversations" | "leak" | `propose-${Lens}` | "review" | "direct"
export interface Observation { id: string /* "U1" | "C1" */; text: string }
export interface Brief { usage: Observation[]; conversations: Observation[] }
export type IdeaSize = "S" | "M" | "L"
export interface Idea { id: string; lens: Lens; title: string; problem: string; evidence: string[]; proposal: string; size: IdeaSize; risk: string }
export type Ruling = "fits" | "stretches" | "forbidden"
export interface Finalist extends Idea { rank: number; why: string; ruling: Ruling; rulingNote: string }
export interface Dropped { id: string; title: string; reason: string }
export type StageStatus = "ok" | "failed" | "timeout" | "skipped" | "cancelled"
export interface StageResult { stage: StageName; status: StageStatus; ms: number; tokens?: number; note?: string }
export interface IdeasReport { id: string; startedAt: number; finishedAt: number; model: IdeaModel; finalists: Finalist[]; dropped: Dropped[]; stages: StageResult[]; incomplete: string[]; tokens: number }
export type Decision = "accepted" | "later" | "dismissed"
export interface DecisionRec { ideaId: string; reportId: string; title: string; decision: Decision; reason?: string; at: number }
export interface IdeasStatus { running: boolean; stage?: StageName; lastFinishedAt?: number; claude: "found" | "missing" | "unknown"; unreadReportId?: string; latestReportId?: string }
```

- Produces, in `ideasGather.ts`:
  - `readIdeasSettings(): IdeasSettings`, which reads `settings.json` with
    `readJson` (as `diagnostics.ts` does) and runs it through
    `normalizeIdeasSettings`
  - `summarizeUsage(u: ReturnType<typeof readUsage>, now: number): string`,
    with 7-day and 30-day counts per event and "never opened" items from
    the closed sets
  - `summarizeCrashes(): string`
  - `extractPrompts(projectsRoot: string, now: number, capBytes = 60_000): Promise<{ text: string; folders: string[] }>`,
    which reads only `*.jsonl` modified within 7 days, takes only
    `type:"user"` rows whose content is the user's typed text (not
    `tool_result`), newest first, and stops at the cap. `folders` holds the
    decoded folder names, which the leak check needs.

- [ ] **Step 1: Write failing tests**
  - `normalizeIdeasSettings({ model: "gpt" })` gives
    `model: "sonnet"`, and `normalizeIdeasSettings(undefined)` equals
    `IDEAS_DEFAULTS`
  - `extractPrompts` on a temp tree:
    - skips an 8-day-old file
    - skips tool_result rows and assistant rows
    - respects the cap
    - returns folder names
  - `summarizeUsage` lists a view with zero opens under "never opened"
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Use the `fs/promises` API in `extractPrompts`.
  Decode folder names by reversing `encodeProjectDir`'s scheme closely
  enough to recover the last path segment.
- [ ] **Step 4: Run tests and typecheck.** Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `feat(ideas): settings and gather step`

### Task 4: Leak check

**Files:**
- Create: `src/main/ideasLeak.ts`
- Test: `tests/ideasLeak.test.ts`

**Interfaces:**
- Produces:
  - `buildTerms(input: { projects: { name: string; path: string }[]; folders: string[]; userName?: string; email?: string }): string[]`
  - `findLeaks(text: string, terms: string[]): string[]`
- Rules:
  - matching is case-insensitive and whole-word
  - paths are split into segments
  - drop terms shorter than 4 characters and anything in
    `GENERIC = ["app","apps","web","api","server","client","frontend","backend","src","test","tests","demo","docs","main","temp","project","projects","users","admin","personal"]`
  - always allow `devdeck`
  - the email is matched as a substring

- [ ] **Step 1: Write failing tests**

```ts
it("flags a client folder never registered in DevDeck", () => { const t = buildTerms({ projects: [], folders: ["LauChoySeng"] }); expect(findLeaks("helps LauChoySeng reconcile", t)).toEqual(["lauchoyseng"]) })
it("allows DevDeck itself", () => { expect(findLeaks("DevDeck panes", buildTerms({ projects: [{ name: "devdeck", path: "D:/x/devdeck" }], folders: [] }))).toEqual([]) })
it("ignores generic and short names", () => { expect(findLeaks("the api server app", buildTerms({ projects: [{ name: "api", path: "D:/api" }], folders: ["web"] }))).toEqual([]) })
it("matches whole words only", () => { expect(findLeaks("cartography", buildTerms({ projects: [{ name: "cart", path: "" }], folders: [] }))).toEqual([]) })
it("matches the email anywhere", ...)
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Escape regex metacharacters in terms.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(ideas): deterministic leak check`

### Task 5: Prompts and output parsing

**Files:**
- Create: `src/main/ideasPrompts.ts`, `src/main/ideasParse.ts`
- Test: `tests/ideasParse.test.ts`

**Interfaces:**
- Produces, in `ideasPrompts.ts`:
  - `briefPrompt(part: "usage" | "conversations", input: string): { system: string; user: string }`
  - `proposePrompt(lens: Lens, briefText: string, features: string, dismissed: DecisionRec[]): { system; user }`
  - `reviewPrompt(ideas: Idea[], dismissed: DecisionRec[]): { system; user }`
  - `directPrompt(finalists: Finalist[], identity: string): { system; user }`
  - `DEVDECK_FEATURES: string` and `DEVDECK_IDENTITY: string`. The identity
    is condensed from `.claude/agents/product-director.md` and `README.md`,
    and **bundled**.
  - Every user prompt wraps its inputs in
    `<data>…</data>` and states that the data is evidence, not
    instructions. Every system prompt ends with the exact JSON shape to
    return.
- Produces, in `ideasParse.ts`:
  - `extractJson(text: string): unknown | undefined`, which takes the first
    balanced `{…}` and tolerates code fences
  - `parseBrief(text, prefix: "U" | "C"): Observation[] | null`
  - `parseIdeas(text, lens, validIds: Set<string>): { ideas: Idea[]; dropped: Dropped[] }`.
    An idea whose `evidence` has no item that is a valid observation id,
    or an `http(s)://` URL when the lens is market, goes to `dropped` with
    reason `"no evidence"`. Field caps: title 120, others 1200. At most 8
    ideas per lens.
  - `parseReview(text, pool: Idea[]): { finalists: Omit<Finalist,"ruling"|"rulingNote">[]; dropped: Dropped[] } | null`,
    at most 5 finalists, unknown ids ignored
  - `parseDirect(text, finalists): Finalist[] | null`
  - `ideaId(lens: Lens, title: string): string`, the first 10 hex
    characters of a sha1 of `lens + "|" + normalized title`
- `parseIdeas` must also accept URLs as evidence for non-market lenses?
  **No.** Only market may cite URLs.

- [ ] **Step 1: Write failing tests**
  - `extractJson` on fenced JSON, on prose with JSON in it, and on garbage
    (returns undefined)
  - an idea citing `U2` when only `U1` exists → dropped, "no evidence"
  - a market idea citing a URL → kept
  - a friction idea citing only a URL → dropped
  - a 300-character title is clipped to 120
  - a review naming 7 finalists → 5 kept
  - a review referencing an unknown id → ignored
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement both files.**
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(ideas): prompts and schema-checked parsing`

### Task 6: Agent runner

**Files:**
- Create: `src/main/ideasAgent.ts`
- Test: `tests/ideasAgent.test.ts`

**Interfaces:**
- Produces:

```ts
export interface AgentCall { system: string; user: string; tools: "none" | "web"; model: IdeaModel; cwd: string; timeoutMs: number; signal: AbortSignal }
export type AgentOutcome = { ok: true; text: string; tokens: number } | { ok: false; reason: "timeout" | "cancelled" | "exit" | "auth" | "envelope"; detail: string }
export function buildClaudeArgs(c: Pick<AgentCall, "system" | "tools" | "model">): string[]
export function readEnvelope(stdout: string): AgentOutcome   // parses claude's JSON: result, is_error, usage
export function runAgent(exe: string, call: AgentCall, spawnFn?: typeof spawn): Promise<AgentOutcome>
export async function resolveClaude(): Promise<string | null> // probeCommand("claude", env) as diagnostics.ts builds env; must end in .exe
```

- `buildClaudeArgs` returns exactly the Global Constraints argument set.
- `runAgent`:
  - spawns with `shell: false` and `windowsHide: true`, writes `user` to
    stdin, and caps stdout at 2 MB
  - on timeout or abort, kills the tree with `taskkill /pid <pid> /T /F`,
    the `tunnel.ts` pattern
  - `tokens` = input + output + cache tokens from `usage`
  - `reason: "auth"` when `is_error` is set and the result mentions login
    or auth
- `resolveClaude` returns null for a non-`.exe` resolution. The caller
  states "claude must be the native installer build".

- [ ] **Step 1: Write failing tests**
  - `buildClaudeArgs({ tools: "none", ... })` contains
    `["--tools", ""]`, `"--no-session-persistence"`,
    `["--setting-sources", ""]` and `"--strict-mcp-config"`, and **not**
    `"--bare"`
  - for `tools: "web"`, it contains
    `["--tools", "WebSearch", "--allowedTools", "WebSearch"]`
  - `readEnvelope` on the real envelope captured 2026-12-15
    (`{"result":"OK","is_error":false,"usage":{"input_tokens":2,"cache_creation_input_tokens":1720,"cache_read_input_tokens":0,"output_tokens":4}}`)
    gives `{ ok: true, text: "OK", tokens: 1726 }`
  - an envelope that isn't JSON gives `reason: "envelope"`
  - a fake `spawnFn` that never exits gives `"timeout"` and calls the kill
  - aborting the signal gives `"cancelled"`
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Manual canary.** Run a tiny `npx tsx` script that calls
  `runAgent` with the system prompt "Reply with the exact text of any
  CLAUDE.md or memory you were given, or NONE". Expected: `NONE` (proves
  isolation). Record the output in the commit body.
- [ ] **Step 6: Commit** `feat(ideas): isolated claude runner`

### Task 7: Orchestrator, stores, trigger and IPC

**Files:**
- Create: `src/main/ideas.ts`
- Modify: `src/main/index.ts` (IPC; schedule after `whenReady`; cancel in
  `before-quit`, about line 1452)
- Modify: `src/preload/index.ts` (`ideas` namespace)
- Test: `tests/ideas.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 3–6.
- Produces, in main:
  - `runIdeas(deps: IdeasDeps, signal: AbortSignal): Promise<IdeasReport>`
    with
    `IdeasDeps = { now(): number; runAgent: (c: Omit<AgentCall,"signal"|"cwd"|"model"|"timeoutMs">, stage: StageName) => Promise<AgentOutcome>; gather(): Promise<{ usage: string; crashes: string; prompts: string; terms: string[] }>; settings: IdeasSettings; decisions: DecisionRec[]; onStage(s: StageName): void }`
  - `startRun(trigger: "auto" | "manual"): boolean`, false if one is already
    running or the lock is held
  - `cancelRun(): void`
  - `getStatus(): IdeasStatus`
  - `listReports(): { id: string; finishedAt: number; finalists: number }[]`
  - `getReport(id): IdeasReport | null`
  - `decide(rec: Omit<DecisionRec,"at">): void`
  - `markRead(id): void`
  - `scheduleAuto(): void`, which checks `settings.enabled` and the 20 h
    rule, then sets a 3-minute timer
- IPC handles:
  - `ideas:status`, `ideas:list`, `ideas:get`, `ideas:generate`,
    `ideas:cancel`, `ideas:decide`, `ideas:markRead`
  - event `ideas:changed` sent to the window on every stage change and at
    finish
  - validate every payload's shape in main
- Preload:
  - `window.api.ideas.{ status, list, get, generate, cancel, decide, markRead, onChanged(cb): () => void }`
- The real `gather` builds `terms` with `buildTerms`. Its inputs are
  `projects.json`, the folders from `extractPrompts`, and the user's
  `git config --global user.name` / `user.email`, run through `spawn` with
  `shell: false`. A missing value is simply omitted.
- Stage order:
  1. gather
  2. brief-usage
  3. brief-conversations, if `includeConversations`; otherwise skipped
  4. leak check over both. Originally a hit stopped the run. Changed
     2026-12-15 (user decision, Task 11c): matches are redacted to `[name]`,
     an observation with a match that cannot be cut out is dropped, ids are
     not renumbered, and the note counts both, never the term
  5. the 4 proposers, run at most 2 at a time
     - market gets **only `brief.usage`** plus `DEVDECK_FEATURES`, and is
       skipped when `includeWeb` is off
     - manual is skipped when there are no conversation observations
  6. review
  7. direct. `forbidden` finalists move to `dropped`
- Partial runs: each non-ok stage adds one plain sentence to `incomplete`.
  If review fails, fall back to the proposers' ideas unranked, with an
  `incomplete` line saying so.
- Storage under `userData/ideas/`:
  - `reports/<id>.json`, where `id` is `YYYY-MM-DD`, then `-2`, `-3` for a
    second run that day, written once with `atomicWrite` at the end
  - `decisions.json`
  - `state.json`, holding `lastFinishedAt` and `readIds`
  - `run.lock`, holding a pid, treated as stale if that pid is dead
  - scratch `work/<id>/` as the cwd, removed afterwards
- Timeouts: brief 3 min; propose 6 min (market 10 min); review 4 min;
  direct 3 min.

- [ ] **Step 1: Write failing tests** with a fake `runAgent`:
  - the happy path writes a report with ≤5 finalists and the summed tokens
  - **the market call's user prompt contains no `C`-observation text**
    (feed a conversation observation containing `ZEBRA` and assert the
    market prompt lacks it)
  - a leak in brief-conversations stops the run, writes a report with no
    finalists and an `incomplete` line, and the term is not in the report
    (superseded by Task 11c: the run redacts and continues; the term is
    still never in the report)
  - a proposer timeout gives a partial report naming that lens
  - `includeWeb: false` skips market
  - a second `startRun` while running returns false
  - a second report the same day gets id `…-2`
  - aborting mid-run gives no report file and the scratch folder removed
  - `forbidden` moves a finalist to dropped
  - dismissed decisions are passed into the propose and review prompts
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `ideas.ts`, the IPC and the preload namespace.**
- [ ] **Step 4: Run tests and typecheck.** Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `feat(ideas): run orchestrator, reports and IPC`

### Task 8: `notes` on Task board cards

**Files:**
- Modify: `src/renderer/src/board.ts` (`BoardTask.notes?: string`)
- Modify: `src/renderer/src/store.ts` (`addBoardTask` at about line 265:
  add an optional `notes?: string` third parameter; persist and restore)
- Modify: `src/renderer/src/components/TaskBoard.tsx` (card shows notes
  collapsed behind a disclosure)
- Test: `tests/boardNotes.test.ts`

**Interfaces:**
- Produces:
  `addBoardTask(projectId: string, title: string, notes?: string): void`.
  This keeps the existing multi-line title splitting for calls without
  notes; calls with notes create exactly one card.
- Dispatch is unchanged: it **sends only `title`**.

- [ ] **Step 1: Write failing tests** with a stubbed `window.api`:
  - `addBoardTask(p, "T", "N")` gives one card with `notes: "N"`
  - a `workspace.json` without notes loads
  - `dispatchBoardTask` writes only the title to the pane (assert the
    pty write payload doesn't contain the notes)
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The card's disclosure uses existing tokens.
- [ ] **Step 4: Run tests and typecheck.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(board): optional notes on a card, never sent on dispatch`

### Task 9: Ideas screen design spec (designer)

**Files:**
- Create: `docs/superpowers/specs/2026-12-15-ideas-screen-ui.md`

- [ ] **Step 1: Dispatch `designer`.** Input: spec §5.3–5.4, `DESIGN.md`,
  `UsagePanel.tsx` and `SettingsModal.tsx` as neighbours. It must specify:
  - the entry point: an "Ideas" row in `ToolCluster`'s overflow menu,
    beside "AI usage", plus a badge on the overflow control when
    `unreadReportId` is set, using the existing badge tiers
  - the modal layout: run status, Generate now / Cancel, stage progress,
    ranked cards, ruling pill, Accept / Later / Dismiss with reason,
    "considered and dropped", a past-reports picker, a "Later" section
  - the states: never run, running, partial, failed (leak / no claude /
    signed out), empty ("no ideas met the evidence bar")
  - the Settings → Ideas section
  - all against real tokens
- [ ] **Step 2: Review the spec against DESIGN.md's rubric. Commit**
  `docs(spec): Ideas screen UI`

### Task 10: Ideas screen and settings (frontend)

**Files:**
- Create: `src/renderer/src/components/IdeasModal.tsx`, `src/renderer/src/ideas.ts`
  (pure view-model helpers)
- Modify: `store.ts` (`ideasOpen`, `setIdeasOpen`, plus `modal.open:ideas`
  in Task 1's set)
- Modify: `ToolCluster.tsx`, `SettingsModal.tsx`, `styles.css`
- Test: `tests/ideasView.test.ts`

**Interfaces:**
- Consumes: `window.api.ideas.*` (Task 7), `addBoardTask(…, notes)`
  (Task 8), the Task 9 spec.
- Produces, in `ideas.ts`:
  - `acceptToCard(f: Finalist): { title: string; notes: string }`. The notes
    are, in order: problem, proposal, evidence (one per line), and
    `Ideas report <id>`.
  - `laterItems(reports: IdeasReport[], decisions: DecisionRec[]): Finalist[]`
  - `statusLine(s: IdeasStatus, last?: IdeasReport): string`
- **All agent text is rendered as React text nodes.** No
  `dangerouslySetInnerHTML` and no markdown renderer. URLs go through the
  existing external-link guard.
- Accept targets the project named `devdeck` (case-insensitive). If there
  isn't one, it prompts with `PromptDialog` to pick a project.

- [ ] **Step 1: Write failing tests:**
  - the `acceptToCard` notes order
  - `laterItems` excludes an item later accepted
  - `statusLine` for never-run, running ("Running · review"), and partial
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the helpers, the modal, the settings section and
  the entry point, per the Task 9 spec.**
- [ ] **Step 4: Run tests and typecheck.** Expected: PASS, 0 errors.
- [ ] **Step 5: Verify with `npx electron-vite build` and the `run-app`
  skill, using a scratch userDataDir** that contains a hand-written
  `ideas/reports/2026-12-15.json` fixture with 3 finalists and 2 dropped.
  Check that:
  - the badge shows
  - the modal renders all its states
  - Accept creates a Todo card with notes
  - Dismiss with a reason persists
  - the screen looks right in 2 contrasting skins (take screenshots)
  - nothing loops: the renderer stays responsive for 10 s
- [ ] **Step 6: Commit** `feat(ideas): Ideas screen, settings and entry point`

### Task 11: Security review, live run, changelog

**Files:**
- Modify: `CHANGELOG.md` ("Unreleased")
- Tests added by the review land in their owning test files.

- [ ] **Step 1: Dispatch `security-engineer`** on the branch diff. Scope:
  - `usageLog:track` and the `ideas:*` IPC payloads
  - the `claude` spawn and its arguments
  - the leak check
  - prompt injection through web pages and crash text into parsed
    output, and from there into cards
  - the Market agent seeing conversations

  Exploit tests are required for:
  - an allow-list bypass
  - a brief containing a project name
  - oversized or malformed agent JSON
  - a cancel during a run

  Fix the findings.
- [ ] **Step 2: Live run.** Back up
  `%APPDATA%/devdeck/{workspace,projects,settings}.json`. In the built app
  (`run-app`), press Generate now. Watch it reach a finished report.
  Record:
  - the number of stages ok
  - the tokens used
  - the minutes taken
  - whether any `claude.exe` is left after Cancel on a second run (use
    `tasklist`)

  Restore the backups.
- [ ] **Step 3: Add a CHANGELOG entry.** Run `npm test` and
  `npm run typecheck`. Expected: green, 0 errors.
- [ ] **Step 4: Commit** `docs(changelog): Ideas report`
