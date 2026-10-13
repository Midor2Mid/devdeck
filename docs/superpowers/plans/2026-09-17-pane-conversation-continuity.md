# Pane Conversation Continuity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A restored agent pane relaunches into *its own* Claude conversation, automatically where DevDeck can prove which one that is, and asks when it cannot.

**Architecture:** Main already learns each pane's CLI session id from the `SessionStart` hook and throws it away when the pane dies. Persist it (`agentSessions.ts`), add a read-only transcript reader (`transcripts.ts`), and put a pure decision function (`resumePlan.ts`) in front of the renderer's existing spawn path. Three rules, strongest first, refusing when ambiguous — the same shape as `attribute()` in `main/attention.ts`.

**Tech Stack:** Electron + electron-vite, React 18, TypeScript, zustand, xterm.js, vitest.

**Spec:** `docs/superpowers/specs/2026-09-17-pane-conversation-continuity-design.md`, **including its 2026-10-13 Amendment** (A1 open-elsewhere rows jump instead of spawning, A2 written-since-launch blocks auto-resume, A3 title and branch in rows). Tasks 2, 7, 8, 9 and 11 below already carry the amendment, so build what they say.

## Global Constraints

- 4-space indent, double quotes, no semicolon-free style — match the file you are in.
- `npm run typecheck` must end at **zero** errors. The build does not typecheck.
- `npm test` (vitest) must stay green. Run the **whole** suite, not just your new file: `tests/agentPresetSafety.test.ts`, `tests/architectureBoundaries.test.ts` and `tests/signalSites.test.ts` are guard tests that fail on changes elsewhere.
- **Do not edit files under `src/` while `npm run dev` is running.** Live HMR on a mid-edit state crashes the dev process.
- IPC payload types are declared in `src/preload/index.ts` and imported by both main and renderer (`main/usage.ts:5` is the precedent). Do not create a `src/shared/*` type module for them.
- `main/attention.ts` must stay free of `electron` imports — it reaches the outside world only through its injected `deps` (`attention.ts:55`). Tests depend on this.
- Conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`), with the scope in parens where one is obvious.
- Every commit message ends with:
  `Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>`
- Copy rule, from the spec: an **inferred** conversation is marked with a leading `~` and a 1px **dashed** rule, set in `--muted`, never accent. A conversation DevDeck resolved exactly is marked with nothing at all.

---

## File Structure

**New**

| File | Responsibility |
|---|---|
| `src/main/agentSessions.ts` | Owns `<userData>/agent-sessions.json`: termId → the CLI session id that pane was last having. Write, read, prune. Nothing else. |
| `src/main/transcripts.ts` | Read-only view of `~/.claude/projects/<dir>`: which sessions exist, and a one-exchange preview from the tail of one. Knows nothing about panes. |
| `src/renderer/src/resumePlan.ts` | Pure: given the panes in a cwd and the transcripts in it, which of the three rules applies. No IPC, no React. |
| `tests/agentSessions.test.ts`, `tests/transcripts.test.ts`, `tests/resumePlan.test.ts` | One per module above. |

**Modified**

| File | Change |
|---|---|
| `src/shared/paths.ts` | Gains `encodeProjectDir` — one spelling of Claude's transcript folder name, currently private in `usage.ts`. |
| `src/main/usage.ts:201` | Deletes its private `encodePath`, imports the shared one. |
| `src/main/attention.ts:55,143` | One new optional `deps` member, called from the `session-env` branch only. |
| `src/main/index.ts` | Four IPC handlers. |
| `src/preload/index.ts` | Two payload interfaces, two api blocks. |
| `src/renderer/src/settings.ts` | `resumeIdArgs` on `AgentPreset`, the shipped template, the command builder, the migration, `terminal.autoResumeAgents`. |
| `src/renderer/src/components/TerminalPane.tsx` | Auto-resume at the existing spawn site, the inferred notice, the card variants, the lost-session dead bar. |
| `src/renderer/src/components/SettingsModal.tsx` | The `resumeIdArgs` field and the auto-resume toggle. |
| `src/renderer/src/styles.css` | The candidate list inside `.resume-card`. |

---

### Task 1: One spelling for Claude's transcript folder

`usage.ts` holds a private `encodePath` that turns a working directory into the folder name Claude Code stores its transcripts under. Task 2 needs the same function. `src/shared/paths.ts` exists precisely because this identity was once spelled three times in three files and they drifted — read its header comment before you add to it.

**Files:**
- Modify: `src/shared/paths.ts`
- Modify: `src/main/usage.ts:201-203` (delete), `src/main/usage.ts:1-5` (import)
- Test: `tests/paths.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `encodeProjectDir(p: string): string` from `src/shared/paths.ts`.

- [ ] **Step 1: Write the failing test**

Append to `tests/paths.test.ts` (keep its existing imports, add `encodeProjectDir` to the import list):

```ts
describe("encodeProjectDir", () => {
    it("spells a Windows path the way Claude Code names its transcript folder", () => {
        expect(encodeProjectDir("D:\\Personal\\Products\\devdeck")).toBe(
            "d--personal-products-devdeck"
        )
    })

    it("folds separators, colons and spaces to a single dash each", () => {
        expect(encodeProjectDir("C:/My Repos/app")).toBe("c--my-repos-app")
    })

    it("is case-insensitive, like the filesystem it ships on", () => {
        expect(encodeProjectDir("C:/Repos/App")).toBe(encodeProjectDir("c:/repos/app"))
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run tests/paths.test.ts
```

Expected: FAIL — `encodeProjectDir is not a function` / no exported member.

- [ ] **Step 3: Add the function**

In `src/shared/paths.ts`, append:

```ts
/**
 * The folder name Claude Code stores a directory's transcripts under, inside
 * `~/.claude/projects`.
 *
 * Lives here for the reason the header above gives: `main/usage.ts` held the
 * only copy, and `main/transcripts.ts` needs the identical spelling. Two copies
 * that drift by one character means the cost panel and the resume decision read
 * two different folders for one directory, and neither one fails.
 *
 * This is Claude Code's naming scheme, not ours — do not "improve" it.
 */
export function encodeProjectDir(p: string): string {
    return p.replace(/[\\/: ]/g, "-").toLowerCase()
}
```

- [ ] **Step 4: Point `usage.ts` at it**

Delete `function encodePath` (`src/main/usage.ts:201-203`) and add to the imports at the top of the file:

```ts
import { encodeProjectDir } from "../shared/paths"
```

Then replace both call sites (`usage.ts:267` and `usage.ts:299`) — `encodePath(` becomes `encodeProjectDir(`. There are exactly two; grep to confirm none remain:

```bash
grep -n "encodePath" src/main/usage.ts
```

Expected: no output.

- [ ] **Step 5: Run the tests**

```bash
npx vitest run tests/paths.test.ts tests/costInWindow.test.ts tests/signalSites.test.ts
npm run typecheck
```

Expected: all PASS, typecheck zero.

- [ ] **Step 6: Commit**

```bash
git add src/shared/paths.ts src/main/usage.ts tests/paths.test.ts
git commit -m "refactor(paths): one spelling for Claude's transcript folder

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Read the transcripts

A read-only view of `~/.claude/projects/<encoded cwd>`. Deliberately not added to `usage.ts`, which is about cost and reads whole files with `readFileSync` — this runs on the launch path and must only read the tail.

A Claude transcript is JSON Lines. The rows this cares about look like:

```json
{"type":"user","timestamp":"2026-09-16T02:11:04.512Z","sessionId":"6f1…","message":{"role":"user","content":"fix the failing test"}}
{"type":"assistant","timestamp":"2026-09-16T02:11:09.001Z","message":{"role":"assistant","content":[{"type":"text","text":"…"}]}}
```

`content` is a string **or** an array of parts. A user row can also be a tool result rather than something a human typed, and rows can carry `isMeta`. Neither is a prompt.

Two more record shapes matter (spec A3, verified against this machine's transcripts on 2026-10-13). Claude Code appends `{"type":"ai-title","aiTitle":"Resume conversation on devdeck open","sessionId":"…"}` and re-appends it near the end as the conversation grows, so the tail holds it. Ordinary rows carry `"gitBranch":"main"`. Neither is documented: a transcript without them must produce exactly the preview it would have produced before.

**Files:**
- Create: `src/main/transcripts.ts`
- Modify: `src/preload/index.ts` (the two payload interfaces)
- Test: `tests/transcripts.test.ts`

**Interfaces:**
- Consumes: `encodeProjectDir` (Task 1).
- Produces:
  - `TranscriptInfo { sessionId: string; mtimeMs: number; bytes: number; writtenSinceLaunch: boolean }` — exported from `src/preload/index.ts`
  - `ExchangePreview { sessionId: string; when: number; messageCount: number; lastPrompt: string; title: string; branch: string }` — exported from `src/preload/index.ts`
  - `listSessions(cwd: string, startedAt?: number): TranscriptInfo[]` — newest first; `startedAt` defaults to `STARTED_AT`
  - `STARTED_AT` — epoch ms captured when the module loads (main startup)
  - `lastExchange(cwd: string, sessionId: string): ExchangePreview | null`
  - `parseTail(sessionId: string, text: string): ExchangePreview` — exported for tests
  - `TAIL_BYTES = 65536`, `PROMPT_MAX = 120`

- [ ] **Step 1: Declare the payload types**

In `src/preload/index.ts`, next to the existing `UsageBucket` / `UsageSummary` declarations (around line 144), add:

```ts
/** One Claude Code transcript in a directory, as far as resuming cares. */
export interface TranscriptInfo {
    /** The CLI's own session id — the file's basename, and what `--resume` takes. */
    sessionId: string
    mtimeMs: number
    bytes: number
    /**
     * Modified after this DevDeck process started. At the moment a restored pane
     * decides, none of DevDeck's restored panes has written anything, so an
     * unclaimed transcript with this set is being written by something DevDeck
     * did not start. An inference, never proof — it may only BLOCK an automatic
     * resume, never cause one (spec A2).
     */
    writtenSinceLaunch: boolean
}

/** Enough of a conversation to tell it apart from another one. */
export interface ExchangePreview {
    sessionId: string
    /** Epoch ms of the newest record found in the tail; 0 if none had a timestamp. */
    when: number
    /** User prompts seen IN THE TAIL — a floor, not a total. Rendered as "N+". */
    messageCount: number
    /** The last thing a human typed, truncated to PROMPT_MAX. "" if the tail held none. */
    lastPrompt: string
    /** Claude's own title for the conversation (last `ai-title` in the tail). "" if none — label with lastPrompt instead. */
    title: string
    /** The last non-empty `gitBranch` in the tail. "" if none — omit it from the row. */
    branch: string
}
```

- [ ] **Step 2: Write the failing test**

Create `tests/transcripts.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest"
import { mkdirSync, writeFileSync, utimesSync } from "fs"
import { join } from "path"
import { encodeProjectDir } from "../src/shared/paths"

// listSessions reads ~/.claude; point it at a scratch home, never the real one.
// vi.hoisted runs before imports, so it loads its own modules.
const fakeHome = await vi.hoisted(async () => {
    const fs = await import("fs")
    const os = await import("os")
    const path = await import("path")
    return fs.mkdtempSync(path.join(os.tmpdir(), "devdeck-transcripts-"))
})
vi.mock("os", async (orig) => ({ ...(await orig<typeof import("os")>()), homedir: () => fakeHome }))

import { parseTail, listSessions, PROMPT_MAX } from "../src/main/transcripts"

const row = (o: Record<string, unknown>): string => JSON.stringify(o)

describe("parseTail", () => {
    it("takes the last human prompt and counts the prompts it saw", () => {
        const text = [
            row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "first" } }),
            row({ type: "assistant", timestamp: "2026-09-16T02:00:05.000Z", message: { role: "assistant", content: [{ type: "text", text: "ok" }] } }),
            row({ type: "user", timestamp: "2026-09-16T02:01:00.000Z", message: { role: "user", content: "second" } })
        ].join("\n")

        const p = parseTail("abc", text)

        expect(p.lastPrompt).toBe("second")
        expect(p.messageCount).toBe(2)
        expect(p.when).toBe(Date.parse("2026-09-16T02:01:00.000Z"))
        expect(p.sessionId).toBe("abc")
    })

    it("discards a leading partial line — the tail cuts mid-record", () => {
        const text =
            '{"type":"user","message":{"role":"user","content":"TRUNCA' +
            "\n" +
            row({ type: "user", timestamp: "2026-09-16T02:01:00.000Z", message: { role: "user", content: "whole" } })

        const p = parseTail("abc", text)

        expect(p.lastPrompt).toBe("whole")
        expect(p.messageCount).toBe(1)
    })

    it("reads content that arrives as an array of parts", () => {
        const text = row({
            type: "user",
            timestamp: "2026-09-16T02:00:00.000Z",
            message: { role: "user", content: [{ type: "text", text: "from an array" }] }
        })

        expect(parseTail("abc", text).lastPrompt).toBe("from an array")
    })

    it("does not treat a tool result or a meta row as something a human typed", () => {
        const text = [
            row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "real prompt" } }),
            row({ type: "user", timestamp: "2026-09-16T02:00:01.000Z", isMeta: true, message: { role: "user", content: "<system-reminder>" } }),
            row({
                type: "user",
                timestamp: "2026-09-16T02:00:02.000Z",
                message: { role: "user", content: [{ type: "tool_result", content: "exit 0" }] }
            })
        ].join("\n")

        const p = parseTail("abc", text)

        expect(p.lastPrompt).toBe("real prompt")
        expect(p.messageCount).toBe(1)
    })

    it("truncates a long prompt and collapses its newlines", () => {
        const long = "x".repeat(400)
        const text = row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: `a\nb\n${long}` } })

        const got = parseTail("abc", text).lastPrompt

        expect(got.length).toBeLessThanOrEqual(PROMPT_MAX + 1) // +1 for the ellipsis
        expect(got).not.toContain("\n")
        expect(got.endsWith("…")).toBe(true)
    })

    it("survives a file of garbage without throwing", () => {
        const p = parseTail("abc", "not json\nalso not json\n")
        expect(p).toEqual({ sessionId: "abc", when: 0, messageCount: 0, lastPrompt: "", title: "", branch: "" })
    })

    it("returns an empty preview for an empty file", () => {
        expect(parseTail("abc", "")).toEqual({ sessionId: "abc", when: 0, messageCount: 0, lastPrompt: "", title: "", branch: "" })
    })

    it("takes Claude's own title and the branch, newest of each", () => {
        const text = [
            "fragment",
            row({ type: "ai-title", aiTitle: "Old title", sessionId: "abc" }),
            row({ type: "user", gitBranch: "main", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "p" } }),
            row({ type: "ai-title", aiTitle: "Fix PTY replay", sessionId: "abc" }),
            row({ type: "assistant", gitBranch: "feat/resume", timestamp: "2026-09-16T02:00:05.000Z", message: { role: "assistant", content: [] } }),
            row({ type: "system", gitBranch: "" })
        ].join("\n")

        const p = parseTail("abc", text)

        expect(p.title).toBe("Fix PTY replay")
        expect(p.branch).toBe("feat/resume") // an empty gitBranch does not erase a known one
    })

    it("degrades to today's preview when the undocumented records are absent", () => {
        // ai-title is not a documented format. Losing it must cost the label,
        // not the row.
        const text = row({ type: "user", timestamp: "2026-09-16T02:00:00.000Z", message: { role: "user", content: "only a prompt" } })

        const p = parseTail("abc", text)

        expect(p.title).toBe("")
        expect(p.branch).toBe("")
        expect(p.lastPrompt).toBe("only a prompt")
    })

    it("does not count an ai-title record as a prompt", () => {
        const text = row({ type: "ai-title", aiTitle: "T", sessionId: "abc" })
        expect(parseTail("abc", text).messageCount).toBe(0)
    })
})

describe("listSessions", () => {
    it("marks a transcript modified after DevDeck started as written since launch", () => {
        const cwd = "C:/scratch/repo"
        const dir = join(fakeHome, ".claude", "projects", encodeProjectDir(cwd))
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, "old.jsonl"), "{}\n")
        writeFileSync(join(dir, "new.jsonl"), "{}\n")
        utimesSync(join(dir, "old.jsonl"), new Date(1_000_000), new Date(1_000_000))
        utimesSync(join(dir, "new.jsonl"), new Date(3_000_000), new Date(3_000_000))

        const got = listSessions(cwd, 2_000_000)

        expect(got.map((t) => [t.sessionId, t.writtenSinceLaunch])).toEqual([
            ["new", true],
            ["old", false]
        ])
    })
})
```

- [ ] **Step 3: Run it and watch it fail**

```bash
npx vitest run tests/transcripts.test.ts
```

Expected: FAIL — cannot resolve `../src/main/transcripts`.

- [ ] **Step 4: Write the module**

Create `src/main/transcripts.ts`:

```ts
import { readdirSync, statSync, openSync, readSync, closeSync } from "fs"
import { homedir } from "os"
import { join } from "path"
import { encodeProjectDir } from "../shared/paths"
import type { TranscriptInfo, ExchangePreview } from "../preload/index"

/**
 * A read-only view of Claude Code's own transcripts, for deciding which
 * conversation a restored pane belongs to.
 *
 * Separate from `usage.ts`, which reads the same files for cost: that runs on a
 * panel the user opened and reads whole files; this runs on the launch path,
 * where a long conversation's transcript can be tens of megabytes and the pane
 * is waiting. Everything here reads the TAIL.
 */

/** How much of the end of a transcript is read for a preview. */
export const TAIL_BYTES = 65_536
/** How much of a prompt is shown in the card. */
export const PROMPT_MAX = 120
/**
 * When this main process started. A transcript modified after this was written
 * by something other than a restored DevDeck pane (spec A2). Captured at module
 * load, which is main startup — index.ts imports this module eagerly.
 */
export const STARTED_AT = Date.now()

function dirFor(cwd: string): string {
    return join(homedir(), ".claude", "projects", encodeProjectDir(cwd))
}

/**
 * The transcripts in a directory, newest first.
 *
 * The file's basename IS the CLI session id — that is what makes `--resume`
 * possible without parsing anything.
 */
export function listSessions(cwd: string, startedAt: number = STARTED_AT): TranscriptInfo[] {
    if (!cwd) return []
    let names: string[]
    try {
        names = readdirSync(dirFor(cwd)).filter((f) => f.endsWith(".jsonl"))
    } catch {
        return [] // no transcripts for this directory yet, or no ~/.claude at all
    }
    const out: TranscriptInfo[] = []
    for (const name of names) {
        try {
            const st = statSync(join(dirFor(cwd), name))
            out.push({
                sessionId: name.slice(0, -".jsonl".length),
                mtimeMs: st.mtimeMs,
                bytes: st.size,
                writtenSinceLaunch: st.mtimeMs > startedAt
            })
        } catch {
            continue // vanished between readdir and stat
        }
    }
    return out.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

/** Read the last TAIL_BYTES of a file as utf8. "" on any failure. */
function readTail(file: string): string {
    let fd: number | null = null
    try {
        const size = statSync(file).size
        const start = Math.max(0, size - TAIL_BYTES)
        const len = size - start
        if (len <= 0) return ""
        const buf = Buffer.allocUnsafe(len)
        fd = openSync(file, "r")
        readSync(fd, buf, 0, len, start)
        return buf.toString("utf8")
    } catch {
        return ""
    } finally {
        if (fd !== null) {
            try {
                closeSync(fd)
            } catch {
                /* ignore */
            }
        }
    }
}

/** The text a human actually typed in one row, or "" if the row is not that. */
function promptText(rec: Record<string, unknown>): string {
    if (rec.type !== "user" || rec.isMeta === true) return ""
    const msg = rec.message as { content?: unknown } | undefined
    const content = msg?.content
    if (typeof content === "string") return content
    if (!Array.isArray(content)) return ""
    // An array can hold tool_result parts, which are the machine talking back
    // through the user role. Only text parts are something a person typed.
    return content
        .filter((p): p is { type: string; text: string } => {
            const part = p as { type?: unknown; text?: unknown }
            return part?.type === "text" && typeof part.text === "string"
        })
        .map((p) => p.text)
        .join(" ")
}

/**
 * Turn the tail of a transcript into one preview.
 *
 * Exported for tests, and pure — every filesystem failure is already handled by
 * the time text arrives here, including "the file was unreadable", which
 * arrives as "".
 */
export function parseTail(sessionId: string, text: string): ExchangePreview {
    const empty: ExchangePreview = { sessionId, when: 0, messageCount: 0, lastPrompt: "", title: "", branch: "" }
    if (!text) return empty

    const lines = text.split("\n")
    // The first line is almost certainly a fragment: TAIL_BYTES lands mid-record.
    // Dropping it unconditionally costs at most one message out of a 64KB window
    // and is the only way to avoid counting a half-parsed row.
    if (lines.length > 1) lines.shift()

    let when = 0
    let messageCount = 0
    let lastPrompt = ""
    // Undocumented records (spec A3). Last one wins: Claude re-appends the title
    // as the conversation grows, and a branch can change mid-conversation.
    let title = ""
    let branch = ""

    for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        let rec: Record<string, unknown>
        try {
            rec = JSON.parse(trimmed) as Record<string, unknown>
        } catch {
            continue // a truncated or corrupt row is not a reason to have no preview
        }
        const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN
        if (!Number.isNaN(ts) && ts > when) when = ts
        if (rec.type === "ai-title" && typeof rec.aiTitle === "string" && rec.aiTitle.trim()) {
            title = rec.aiTitle
        }
        if (typeof rec.gitBranch === "string" && rec.gitBranch) branch = rec.gitBranch
        const prompt = promptText(rec)
        if (prompt) {
            messageCount += 1
            lastPrompt = prompt
        }
    }

    const clip = (s: string): string => {
        const flat = s.replace(/\s+/g, " ").trim()
        return flat.length > PROMPT_MAX ? flat.slice(0, PROMPT_MAX) + "…" : flat
    }
    return { sessionId, when, messageCount, lastPrompt: clip(lastPrompt), title: clip(title), branch }
}

/** A one-exchange preview of one conversation, or null if it cannot be read. */
export function lastExchange(cwd: string, sessionId: string): ExchangePreview | null {
    if (!cwd || !sessionId) return null
    // Basename-only: the id comes from a renderer message and is about to be
    // joined onto a path. A traversal here would read an arbitrary file.
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return null
    const text = readTail(join(dirFor(cwd), sessionId + ".jsonl"))
    if (!text) return null
    return parseTail(sessionId, text)
}
```

- [ ] **Step 5: Run the tests**

```bash
npx vitest run tests/transcripts.test.ts
npm run typecheck
```

Expected: PASS, typecheck zero.

- [ ] **Step 6: Commit**

```bash
git add src/main/transcripts.ts src/preload/index.ts tests/transcripts.test.ts
git commit -m "feat(main): read Claude's transcripts to tell two conversations apart

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Remember which conversation a pane was having

The store itself. Nothing calls it yet — Task 4 wires it up.

**Files:**
- Create: `src/main/agentSessions.ts`
- Test: `tests/agentSessions.test.ts`

**Interfaces:**
- Consumes: `atomicWrite` from `src/main/atomic.ts`.
- Produces:
  - `AgentSessionEntry { cliSessionId: string; cwd: string; agentId: string; updatedAt: number }` (exported from this module)
  - `record(termId: string, cliSessionId: string, cwd: string, agentId: string, now?: number): void`
  - `get(termId: string): AgentSessionEntry | undefined`
  - `all(): Record<string, AgentSessionEntry>`
  - `forget(termId: string): void`
  - `prune(entries: Record<string, AgentSessionEntry>, now: number): Record<string, AgentSessionEntry>` — pure
  - `MAX_ENTRIES = 200`, `MAX_AGE_MS`
  - `__resetForTest(): void`

> **Deviation from the spec, deliberate:** the entry stores `agentId`, not `command`. The spec wrote `command`; nothing needs it (the resume command is rebuilt from the pane's *current* preset), whereas `agentId` lets Task 7 refuse to resume a Claude transcript into a pane whose agent has since been changed to something else. `deps.liveSessions()` already carries `agentId`.

- [ ] **Step 1: Write the failing test**

Create `tests/agentSessions.test.ts`:

```ts
import { describe, it, expect, beforeEach, vi } from "vitest"
import { join } from "path"
import { readFileSync, rmSync, writeFileSync } from "fs"

// Mock Electron the way tests/aikeys.test.ts does: a temp userData dir, so the
// store writes somewhere real and we can assert on the file.
const h = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { mkdtempSync } = require("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { tmpdir } = require("os")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { join: pjoin } = require("path")
    return { dir: mkdtempSync(pjoin(tmpdir(), "agentsessions-")) }
})
vi.mock("electron", () => ({ app: { getPath: () => h.dir } }))

import {
    record,
    get,
    all,
    forget,
    prune,
    MAX_ENTRIES,
    MAX_AGE_MS,
    __resetForTest,
    type AgentSessionEntry
} from "../src/main/agentSessions"

const file = (): string => join(h.dir, "agent-sessions.json")

describe("agentSessions", () => {
    // Both halves matter: __resetForTest clears the in-memory cache, and the file
    // has to go too, or one test's entries are the next test's starting state.
    beforeEach(() => {
        rmSync(file(), { force: true })
        __resetForTest()
    })

    it("remembers the conversation a pane was having, and survives a reload", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")

        expect(get("term-1")).toMatchObject({
            cliSessionId: "sess-abc",
            cwd: "D:/repos/app",
            agentId: "claude"
        })
        expect(JSON.parse(readFileSync(file(), "utf8"))["term-1"].cliSessionId).toBe("sess-abc")
    })

    it("keeps the entry after the pane is gone — that is the whole point", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")
        // No liveness check anywhere in this module: a dead pane's id is exactly
        // what a later launch needs.
        expect(get("term-1")?.cliSessionId).toBe("sess-abc")
    })

    it("overwrites when a pane starts a new conversation", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")
        record("term-1", "sess-xyz", "D:/repos/app", "claude")

        expect(get("term-1")?.cliSessionId).toBe("sess-xyz")
        expect(Object.keys(all())).toHaveLength(1)
    })

    it("does not rewrite the file when nothing changed", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude", 1000)
        const first = readFileSync(file(), "utf8")
        record("term-1", "sess-abc", "D:/repos/app", "claude", 9999)

        expect(readFileSync(file(), "utf8")).toBe(first)
    })

    it("forgets one pane on request", () => {
        record("term-1", "sess-abc", "D:/repos/app", "claude")
        forget("term-1")

        expect(get("term-1")).toBeUndefined()
    })

    it("ignores a blank termId or session id rather than storing junk", () => {
        record("", "sess-abc", "D:/repos/app", "claude")
        record("term-2", "", "D:/repos/app", "claude")

        expect(all()).toEqual({})
    })

    it("treats a corrupt store as empty instead of throwing", () => {
        writeFileSync(file(), "{ this is not json")
        __resetForTest() // drop the cache so the next read actually hits the file

        expect(() => all()).not.toThrow()
        expect(all()).toEqual({})
    })
})

describe("prune (pure)", () => {
    const entry = (updatedAt: number): AgentSessionEntry => ({
        cliSessionId: "s",
        cwd: "c",
        agentId: "claude",
        updatedAt
    })

    it("drops entries older than the age cap", () => {
        const now = 1_000_000_000
        const out = prune({ fresh: entry(now - 1000), stale: entry(now - MAX_AGE_MS - 1) }, now)

        expect(Object.keys(out)).toEqual(["fresh"])
    })

    it("keeps the newest MAX_ENTRIES when there are too many", () => {
        const now = 1_000_000_000
        const many: Record<string, AgentSessionEntry> = {}
        for (let i = 0; i < MAX_ENTRIES + 25; i++) many["t" + i] = entry(now - i)
        const out = prune(many, now)

        expect(Object.keys(out)).toHaveLength(MAX_ENTRIES)
        expect(out["t0"]).toBeDefined() // newest survives
        expect(out["t" + (MAX_ENTRIES + 24)]).toBeUndefined() // oldest does not
    })

    it("leaves a small, fresh store alone", () => {
        const now = 1_000_000_000
        const input = { a: entry(now), b: entry(now - 5) }

        expect(prune(input, now)).toEqual(input)
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run tests/agentSessions.test.ts
```

Expected: FAIL — cannot resolve `../src/main/agentSessions`.

- [ ] **Step 3: Write the module**

Create `src/main/agentSessions.ts`:

```ts
import { app } from "electron"
import { join } from "path"
import { readFileSync } from "fs"
import { atomicWrite } from "./atomic"

/**
 * Which CLI conversation each pane was last having.
 *
 * `attention.ts` already learns this — a hook that matches EXACTLY tells us the
 * CLI's own session id for a pane — but it keeps it in a map it deliberately
 * prunes the moment the pane stops being live. That is right for attribution
 * (a hook from a dead pane must not resolve) and exactly backwards for resume,
 * where a dead pane is the only pane that matters. So this is a second store
 * with the opposite lifetime, not a widening of the first one.
 *
 * What it must never become: a guess. Only the `session-env` branch of
 * `attribute()` writes here, which is the one match that is exact by
 * construction. A cwd-matched hook is an addressing lookup, and writing it here
 * would turn "probably this pane" into a launch command.
 */

export interface AgentSessionEntry {
    /** The CLI's own session id — what `claude --resume` takes. */
    cliSessionId: string
    /** The directory the pane was running in, so a moved pane cannot match. */
    cwd: string
    /** The DevDeck agent preset id, so a repurposed pane cannot match. */
    agentId: string
    updatedAt: number
}

/** Entries kept, newest first. Same order of magnitude as attention's binding cap. */
export const MAX_ENTRIES = 200
/** Older than this and a conversation is not what anyone means by "resume". */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

type Store = Record<string, AgentSessionEntry>

let cache: Store | null = null

function file(): string {
    return join(app.getPath("userData"), "agent-sessions.json")
}

function load(): Store {
    if (cache) return cache
    try {
        const raw = JSON.parse(readFileSync(file(), "utf8")) as unknown
        cache = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Store) : {}
    } catch {
        // Absent, unreadable or corrupt are one fact here: we know nothing, and
        // every pane falls to the inference rules. Never throws on the hook path.
        cache = {}
    }
    return cache
}

function save(store: Store): void {
    cache = store
    try {
        atomicWrite(file(), JSON.stringify(store))
    } catch {
        /* a store we cannot write is a feature that degrades, not an error to raise */
    }
}

/**
 * Drop what is too old, then what is beyond the cap, newest first.
 *
 * Pure and exported so the policy is testable without a filesystem. A stale
 * entry is harmless — resuming validates it — so this is hygiene, not
 * correctness.
 */
export function prune(entries: Store, now: number): Store {
    const fresh = Object.entries(entries).filter(([, e]) => now - e.updatedAt <= MAX_AGE_MS)
    fresh.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    return Object.fromEntries(fresh.slice(0, MAX_ENTRIES))
}

/**
 * Record that `termId` is having conversation `cliSessionId`.
 *
 * Called from the hook path, which is hot: a write only happens when the value
 * actually changed, so hook traffic does not become disk traffic.
 */
export function record(
    termId: string,
    cliSessionId: string,
    cwd: string,
    agentId: string,
    now = Date.now()
): void {
    if (!termId || !cliSessionId) return
    const store = load()
    const prev = store[termId]
    if (
        prev &&
        prev.cliSessionId === cliSessionId &&
        prev.cwd === cwd &&
        prev.agentId === agentId
    ) {
        return
    }
    save(prune({ ...store, [termId]: { cliSessionId, cwd, agentId, updatedAt: now } }, now))
}

export function get(termId: string): AgentSessionEntry | undefined {
    return load()[termId]
}

export function all(): Store {
    return { ...load() }
}

/** Forget one pane's conversation — used when a resume proves the id is gone. */
export function forget(termId: string): void {
    const store = load()
    if (!(termId in store)) return
    const next = { ...store }
    delete next[termId]
    save(next)
}

/**
 * Test seam: drop the cache so the next read hits the file again.
 *
 * `null`, not `{}` — a test that writes a store and then asserts on how it is
 * read back needs the read to happen. Isolation between tests comes from
 * deleting the file, not from pretending it is empty.
 */
export function __resetForTest(): void {
    cache = null
}
```

- [ ] **Step 4: Run the tests**

```bash
npx vitest run tests/agentSessions.test.ts
npm run typecheck
```

Expected: PASS, typecheck zero.

- [ ] **Step 5: Commit**

```bash
git add src/main/agentSessions.ts tests/agentSessions.test.ts
git commit -m "feat(main): persist which conversation each pane was having

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Record it, from the one exact branch

`attribute()` (`src/main/attention.ts:138`) has three rules. Only the first — `session-env` — is exact by construction. That is the only place allowed to write.

`attention.ts` must not import `electron`, directly or transitively, or `tests/attentionHook.test.ts` breaks and the module stops being unit-testable. It already has an injection seam (`AttentionDeps`, `attention.ts:55`); use it.

**Files:**
- Modify: `src/main/attention.ts` (the `AttentionDeps` interface, and `attribute()`'s first branch)
- Modify: `src/main/index.ts` (where `attention.setDeps` is called — grep for it)
- Test: `tests/attentionHook.test.ts`

**Interfaces:**
- Consumes: `record` from Task 3.
- Produces: `AttentionDeps.recordSession?: (termId: string, cliSessionId: string, cwd: string, agentId: string) => void`

- [ ] **Step 1: Write the failing test**

Append to `tests/attentionHook.test.ts`, inside the existing top-level `describe` (match the file's existing `setDeps` / `attribute` usage — read the file first, and reuse its helpers for building a `ParsedHook` rather than inventing new ones):

```ts
describe("recording a pane's conversation for a later resume", () => {
    it("records on an exact session-env match", () => {
        const calls: unknown[][] = []
        setDeps({
            liveSessions: () => [{ id: "term-1", agentId: "claude", cwd: "D:/repos/app" }],
            emit: () => {},
            recordSession: (...args: unknown[]) => calls.push(args)
        })
        __resetBindingsForTest()

        const out = attribute({ event: "Stop", sessionId: "cli-abc", cwd: "D:/repos/app" }, "term-1")

        expect(out).toEqual({ termId: "term-1", matchedBy: "session-env" })
        expect(calls).toEqual([["term-1", "cli-abc", "D:/repos/app", "claude"]])
    })

    it("records nothing when the pane was only matched by cwd", () => {
        const calls: unknown[][] = []
        setDeps({
            liveSessions: () => [{ id: "term-1", agentId: "claude", cwd: "D:/repos/app" }],
            emit: () => {},
            recordSession: (...args: unknown[]) => calls.push(args)
        })
        __resetBindingsForTest()

        const out = attribute({ event: "Stop", sessionId: "cli-abc", cwd: "D:/repos/app" }, "")

        expect(out.matchedBy).toBe("cwd")
        expect(calls).toEqual([]) // a guess must never become a launch command
    })

    it("records nothing when the match was inherited from an earlier binding", () => {
        const calls: unknown[][] = []
        setDeps({
            liveSessions: () => [{ id: "term-1", agentId: "claude", cwd: "D:/repos/app" }],
            emit: () => {},
            recordSession: (...args: unknown[]) => calls.push(args)
        })
        __resetBindingsForTest()

        attribute({ event: "Stop", sessionId: "cli-abc", cwd: "D:/repos/app" }, "term-1")
        calls.length = 0
        // Second hook, no header: resolves by the binding rule, not by session-env.
        const out = attribute({ event: "Stop", sessionId: "cli-abc", cwd: "D:/other" }, "")

        expect(out.matchedBy).toBe("cli-session")
        expect(calls).toEqual([])
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run tests/attentionHook.test.ts
```

Expected: FAIL — `recordSession` is not a known property of `AttentionDeps` (typecheck), and the first case records nothing.

- [ ] **Step 3: Add the seam**

In `src/main/attention.ts`, extend the deps interface (find `interface AttentionDeps`) with:

```ts
    /**
     * Persist that a pane is having this CLI conversation, so a later launch can
     * resume it by id. Injected rather than imported: this module must stay free
     * of `electron` to remain unit-testable, and the store behind it is not.
     * Optional, so a test that does not care need not supply it.
     */
    recordSession?: (termId: string, cliSessionId: string, cwd: string, agentId: string) => void
```

Update the default at `attention.ts:55`:

```ts
let deps: AttentionDeps = { liveSessions: () => [], emit: () => {} }
```

— leave it exactly as is; the new member is optional, so the default is already valid.

- [ ] **Step 4: Call it, from the exact branch only**

In `attribute()`, replace the first branch:

```ts
    if (claimed && liveById.has(claimed)) {
        if (hook.sessionId) {
            bind(hook.sessionId, claimed)
            // Only here. The `cli-session` rule below is inherited exactness and
            // the `cwd` rule is an addressing lookup; neither is a fact about
            // which conversation this pane owns, and writing either one would
            // turn a guess into a command we later run unattended.
            const live = liveById.get(claimed)
            if (live?.agentId) {
                deps.recordSession?.(claimed, hook.sessionId, live.cwd, live.agentId)
            }
        }
        return { termId: claimed, matchedBy: "session-env" }
    }
```

- [ ] **Step 5: Wire the real store in main**

Find the `attention.setDeps({` call in `src/main/index.ts` (grep: `setDeps`) and add the member to the object it passes, importing the store at the top of the file:

```ts
import * as agentSessions from "./agentSessions"
```

```ts
    recordSession: (termId, cliSessionId, cwd, agentId) =>
        agentSessions.record(termId, cliSessionId, cwd, agentId),
```

- [ ] **Step 6: Run the tests**

```bash
npx vitest run tests/attentionHook.test.ts tests/architectureBoundaries.test.ts
npm run typecheck
```

Expected: PASS, typecheck zero. If `architectureBoundaries` fails, you have imported something into `attention.ts` that must not be there — use the seam, not an import.

- [ ] **Step 7: Commit**

```bash
git add src/main/attention.ts src/main/index.ts tests/attentionHook.test.ts
git commit -m "feat(main): record a pane's conversation from the one exact hook match

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Expose both to the renderer

**Files:**
- Modify: `src/main/index.ts` (four handlers, beside the `usage:*` ones at ~line 1026)
- Modify: `src/preload/index.ts` (two api blocks, beside `usage:` at ~line 665)

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces, on `window.api`:
  - `agentSessions.get(termId): Promise<AgentSessionEntry | null>`
  - `agentSessions.all(): Promise<Record<string, AgentSessionEntry>>`
  - `agentSessions.forget(termId): void`
  - `transcripts.list(cwd): Promise<TranscriptInfo[]>`
  - `transcripts.preview(cwd, sessionId): Promise<ExchangePreview | null>`

- [ ] **Step 1: Add the handlers**

In `src/main/index.ts`, after the `usage:window` handler, add:

```ts
    // --- Which conversation a restored pane belongs to ---
    // Read-only from the renderer's side except `forget`, which is how a failed
    // resume tells main the id it handed over is dead.
    ipcMain.handle("agentSessions:get", (_e, termId: string) => agentSessions.get(termId) ?? null)
    ipcMain.handle("agentSessions:all", () => agentSessions.all())
    ipcMain.on("agentSessions:forget", (_e, termId: string) => agentSessions.forget(termId))
    ipcMain.handle("transcripts:list", (_e, cwd: string) => transcripts.listSessions(cwd))
    ipcMain.handle(
        "transcripts:preview",
        (_e, { cwd, sessionId }: { cwd: string; sessionId: string }) =>
            transcripts.lastExchange(cwd, sessionId)
    )
```

with, at the top of the file (`agentSessions` is already imported from Task 4):

```ts
import * as transcripts from "./transcripts"
```

- [ ] **Step 2: Add the preload surface**

In `src/preload/index.ts`, after the `usage:` block, add:

```ts
    /**
     * Which CLI conversation a pane was last having, and what is on disk to
     * resume. Read by a restored pane before it launches anything.
     */
    agentSessions: {
        get: (termId: string): Promise<AgentSessionEntry | null> =>
            ipcRenderer.invoke("agentSessions:get", termId),
        all: (): Promise<Record<string, AgentSessionEntry>> =>
            ipcRenderer.invoke("agentSessions:all"),
        /** Fire-and-forget: the id was handed over and the CLI refused it. */
        forget: (termId: string): void => ipcRenderer.send("agentSessions:forget", termId)
    },
    transcripts: {
        list: (cwd: string): Promise<TranscriptInfo[]> => ipcRenderer.invoke("transcripts:list", cwd),
        preview: (cwd: string, sessionId: string): Promise<ExchangePreview | null> =>
            ipcRenderer.invoke("transcripts:preview", { cwd, sessionId })
    },
```

and import the entry type near the top of `src/preload/index.ts`:

```ts
import type { AgentSessionEntry } from "../main/agentSessions"
```

> If `tests/architectureBoundaries.test.ts` forbids a preload→main type import, move the `AgentSessionEntry` interface into `src/preload/index.ts` (beside `TranscriptInfo`) and have `src/main/agentSessions.ts` import it from there instead — that is the direction `main/usage.ts:5` already uses. Run that test before deciding.

- [ ] **Step 3: Verify**

```bash
npm run typecheck
npx vitest run tests/architectureBoundaries.test.ts tests/bridgeReach.test.ts
npx electron-vite build
```

Expected: typecheck zero, tests PASS, build succeeds.

- [ ] **Step 4: Commit**

```bash
git add src/main/index.ts src/preload/index.ts src/main/agentSessions.ts
git commit -m "feat(ipc): expose a pane's recorded conversation and the transcripts on disk

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Teach a preset how to resume one conversation

`resumeArgs` is a continuation flag (`--continue`) that takes no argument. This adds a template that does.

**Files:**
- Modify: `src/renderer/src/settings.ts` (the `AgentPreset` interface ~line 79, `RECOMMENDED_COMMANDS` ~line 182, the load-time `.map()` ~line 827, the `terminal` block ~line 303 and ~line 437)
- Test: `tests/resumeIdArgs.test.ts` (new)

**Interfaces:**
- Consumes: nothing.
- Produces, from `src/renderer/src/settings.ts`:
  - `AgentPreset.resumeIdArgs?: string`
  - `resumeIdArgsFor(command: string): string`
  - `resumeByIdCommand(preset: { command: string; resumeIdArgs?: string }, sessionId: string): string | undefined`
  - `AppSettings.terminal.autoResumeAgents: boolean`

- [ ] **Step 1: Write the failing test**

Create `tests/resumeIdArgs.test.ts`:

```ts
import { describe, it, expect } from "vitest"
import { resumeIdArgsFor, resumeByIdCommand } from "../src/renderer/src/settings"

describe("resumeIdArgsFor (which CLIs can be resumed by id)", () => {
    it("knows Claude", () => {
        expect(resumeIdArgsFor("claude")).toBe("--resume {id}")
    })

    it("ignores case and surrounding space, the way a hand-typed command arrives", () => {
        expect(resumeIdArgsFor("  Claude ")).toBe("--resume {id}")
    })

    it("does not know Codex — the installed CLI has no `resume` subcommand", () => {
        expect(resumeIdArgsFor("codex")).toBe("")
    })

    it("does not guess at a command it has never heard of", () => {
        expect(resumeIdArgsFor("my-agent")).toBe("")
        expect(resumeIdArgsFor("")).toBe("")
    })

    it("does not match a command that merely starts with a known one", () => {
        // claude-yolo's command carries flags; resuming it by id is not shipped.
        expect(resumeIdArgsFor("claude --dangerously-skip-permissions")).toBe("")
    })
})

describe("resumeByIdCommand", () => {
    it("builds the command for a known conversation", () => {
        expect(resumeByIdCommand({ command: "claude", resumeIdArgs: "--resume {id}" }, "abc-123")).toBe(
            "claude --resume abc-123"
        )
    })

    it("refuses a preset with no template rather than appending a bare id", () => {
        expect(resumeByIdCommand({ command: "claude" }, "abc-123")).toBeUndefined()
        expect(resumeByIdCommand({ command: "claude", resumeIdArgs: "" }, "abc-123")).toBeUndefined()
    })

    it("refuses a template with no placeholder — that is a misconfiguration, not a command", () => {
        expect(resumeByIdCommand({ command: "claude", resumeIdArgs: "--resume" }, "abc")).toBeUndefined()
    })

    it("refuses a blank session id", () => {
        expect(resumeByIdCommand({ command: "claude", resumeIdArgs: "--resume {id}" }, "")).toBeUndefined()
    })

    it("refuses a preset with no command", () => {
        expect(resumeByIdCommand({ command: "  ", resumeIdArgs: "--resume {id}" }, "abc")).toBeUndefined()
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run tests/resumeIdArgs.test.ts
```

Expected: FAIL — no exported `resumeIdArgsFor`.

- [ ] **Step 3: Add the field and the two functions**

In `src/renderer/src/settings.ts`, add to `interface AgentPreset` after `resumeArgs`:

```ts
    /**
     * Template for resuming ONE known conversation by id; `{id}` is the CLI's
     * own session id. Distinct from `resumeArgs`, which is a continuation flag
     * that takes no argument and therefore reattaches to whatever the CLI last
     * recorded in the directory — the same conversation for every pane in a
     * repo. Absent or blank means this CLI cannot be resumed by id, and the
     * pane falls back to asking.
     */
    resumeIdArgs?: string
```

Then, near `KNOWN_MODEL_ENV`:

```ts
/**
 * The `{id}` templates DevDeck ships, keyed by COMMAND rather than preset id —
 * the same reason `canResumePreset` matches on the command: a renamed or
 * duplicated Claude preset is still `claude`.
 *
 * Claude only. The Codex CLI installed on this machine has no `resume`
 * subcommand (it offers `--history` and `-v/--view <rollout>`), so shipping
 * `resume {id}` on the strength of the name would ship a command that fails on
 * first use. A CLI is added here after its flag has been run, not before.
 */
const KNOWN_RESUME_ID: Record<string, string> = {
    claude: "--resume {id}"
}

/** The shipped resume-by-id template for a command, or "" if there is none. */
export function resumeIdArgsFor(command: string): string {
    return KNOWN_RESUME_ID[command.trim().toLowerCase()] ?? ""
}

/**
 * The command that resumes one specific conversation, or undefined for "this
 * preset cannot".
 *
 * Undefined rather than a best effort, deliberately: every failure here
 * (no template, no placeholder, no id) would otherwise produce a command that
 * launches and then does the wrong thing — a bare uuid appended to `claude` is
 * a prompt, not a resume.
 */
export function resumeByIdCommand(
    preset: { command: string; resumeIdArgs?: string },
    sessionId: string
): string | undefined {
    const cmd = preset.command.trim()
    const tpl = (preset.resumeIdArgs ?? "").trim()
    if (!cmd || !tpl || !sessionId.trim() || !tpl.includes("{id}")) return undefined
    return `${cmd} ${tpl.replace("{id}", sessionId.trim())}`
}
```

- [ ] **Step 4: Ship it on the Claude presets and add the setting**

In `RECOMMENDED_COMMANDS` (`settings.ts:182-183`), add `resumeIdArgs: "--resume {id}"` to the `claude` and `claude-opus` entries only. Leave `codex`, `gemini` and `claude-yolo` untouched.

In `AppSettings["terminal"]` (~line 303) add:

```ts
        /** Restored agent panes relaunch into their own conversation without a click. */
        autoResumeAgents: boolean
```

and in `DEFAULTS.terminal` (~line 437):

```ts
        autoResumeAgents: true
```

- [ ] **Step 5: Write the migration test**

Append to `tests/resumeIdArgs.test.ts`:

```ts
import { migrateResumeIdArgs } from "../src/renderer/src/settings"

describe("migrateResumeIdArgs (filling the field on a settings.json written before it existed)", () => {
    it("fills an absent field for a known command", () => {
        const out = migrateResumeIdArgs([{ id: "claude", command: "claude" }])
        expect(out[0].resumeIdArgs).toBe("--resume {id}")
    })

    it("fills it for a RENAMED preset, because it matches on the command", () => {
        const out = migrateResumeIdArgs([{ id: "my-claude", command: "claude" }])
        expect(out[0].resumeIdArgs).toBe("--resume {id}")
    })

    it("keeps a value the user set", () => {
        const out = migrateResumeIdArgs([{ id: "claude", command: "claude", resumeIdArgs: "--mine {id}" }])
        expect(out[0].resumeIdArgs).toBe("--mine {id}")
    })

    it("keeps a deliberate opt-out — an EMPTY string is a choice, not an absence", () => {
        const out = migrateResumeIdArgs([{ id: "claude", command: "claude", resumeIdArgs: "" }])
        expect(out[0].resumeIdArgs).toBe("")
    })

    it("leaves an unknown command alone rather than guessing", () => {
        const out = migrateResumeIdArgs([{ id: "mine", command: "my-agent" }])
        expect(out[0].resumeIdArgs).toBe("")
    })
})
```

- [ ] **Step 6: Write the migration**

In `src/renderer/src/settings.ts`, beside the other pure helpers:

```ts
/**
 * Fill `resumeIdArgs` on presets written before the field existed.
 *
 * `??`, not `||`: an ABSENT field means "this settings.json predates the
 * feature" and is filled; an EMPTY STRING means the user cleared it in Settings
 * and is left alone. Collapsing the two would refill a field every time the
 * user emptied it, which is a setting that cannot be turned off.
 *
 * Narrow on purpose — only commands in KNOWN_RESUME_ID, only an absent value.
 */
export function migrateResumeIdArgs<T extends { command: string; resumeIdArgs?: string }>(
    agents: T[]
): T[] {
    return agents.map((a) => ({ ...a, resumeIdArgs: a.resumeIdArgs ?? resumeIdArgsFor(a.command) }))
}
```

Then **call it** from the load path — do not re-spell the rule inline. Wrap the existing `.map(...)` at `settings.ts:827-836`:

```ts
                    agents: migrateResumeIdArgs(
                        (raw.agents?.length ? raw.agents : DEFAULTS.agents).map((a) => ({
                            ...a,
                            apiKeyEnv: a.apiKeyEnv ?? KNOWN_KEY_ENV[a.id] ?? "",
                            model: a.model ?? "",
                            modelEnv: a.modelEnv ?? KNOWN_MODEL_ENV[a.id] ?? "",
                            // Pre-existing presets are all AI agents; new fields default in.
                            runMode: a.runMode ?? "agent",
                            icon: a.icon ?? "",
                            category: a.category ?? ""
                        }))
                    ),
```

One spelling of the rule, and the test pins the one that runs. Two copies of a defaulting expression is exactly the drift `src/shared/paths.ts` exists to prevent.

- [ ] **Step 7: Run the tests**

```bash
npx vitest run tests/resumeIdArgs.test.ts tests/agentPresetSafety.test.ts tests/launchCommand.test.ts
npm run typecheck
```

Expected: PASS, typecheck zero. `agentPresetSafety` guards the shipped preset list — if it fails, read what it asserts before changing it.

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/settings.ts tests/resumeIdArgs.test.ts
git commit -m "feat(settings): a preset can say how to resume one conversation by id

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: The decision

Pure. No IPC, no React, no filesystem. This is the rule set from the spec, and it is where the correctness of the whole feature lives.

**Files:**
- Create: `src/renderer/src/resumePlan.ts`
- Test: `tests/resumePlan.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `PaneFacts { termId: string; boundSessionId?: string }`
  - `TranscriptFacts { sessionId: string; writtenSinceLaunch?: boolean }` — `TranscriptInfo` (Task 2) satisfies it
  - `ClaimedConversation { sessionId: string; termId: string }`
  - `HoldReason = "ambiguous" | "no-transcripts" | "no-support" | "in-use-elsewhere"`
  - `ResumePlan` — a discriminated union on `kind`: `"exact"`, `"sole-claimant"`, `"hold"`; a hold carries `candidates: string[]` **and** `claimed: ClaimedConversation[]` (spec A1)
  - `planResume(args: { termId: string; canResumeById: boolean; panesInCwd: PaneFacts[]; transcripts: TranscriptFacts[] }): ResumePlan`

- [ ] **Step 1: Write the failing test**

Create `tests/resumePlan.test.ts`:

```ts
import { describe, it, expect } from "vitest"
import { planResume } from "../src/renderer/src/resumePlan"

const t = (...ids: string[]): { sessionId: string; writtenSinceLaunch?: boolean }[] =>
    ids.map((sessionId) => ({ sessionId }))
/** A transcript something outside DevDeck has written to since launch (spec A2). */
const busy = (sessionId: string): { sessionId: string; writtenSinceLaunch: boolean } => ({
    sessionId,
    writtenSinceLaunch: true
})

describe("planResume", () => {
    it("resumes the pane's own conversation when one was recorded", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1", boundSessionId: "s-own" }, { termId: "p2", boundSessionId: "s-other" }],
            transcripts: t("s-other", "s-own", "s-ancient")
        })

        expect(plan).toEqual({ kind: "exact", sessionId: "s-own" })
    })

    it("takes the newest transcript when it is the only pane that could claim one", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }],
            transcripts: t("s-newest", "s-older")
        })

        expect(plan).toEqual({ kind: "sole-claimant", sessionId: "s-newest" })
    })

    it("skips a conversation another pane has already claimed", () => {
        // p2 resumes s-newest exactly, so the only unbound pane takes what is left.
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2", boundSessionId: "s-newest" }],
            transcripts: t("s-newest", "s-older")
        })

        expect(plan).toEqual({ kind: "sole-claimant", sessionId: "s-older" })
    })

    it("refuses to choose between two unbound panes in one repo", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2" }],
            transcripts: t("s-a", "s-b")
        })

        expect(plan).toEqual({ kind: "hold", reason: "ambiguous", candidates: ["s-a", "s-b"], claimed: [] })
    })

    it("lists a conversation open in another pane as claimed, not as a candidate (A1)", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2" }, { termId: "p3", boundSessionId: "s-open" }],
            transcripts: t("s-open", "s-a")
        })

        expect(plan).toEqual({
            kind: "hold",
            reason: "ambiguous",
            candidates: ["s-a"],
            claimed: [{ sessionId: "s-open", termId: "p3" }]
        })
    })

    it("holds with nothing to offer when the directory has no transcripts", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }],
            transcripts: []
        })

        expect(plan).toEqual({ kind: "hold", reason: "no-transcripts", candidates: [], claimed: [] })
    })

    it("holds when every transcript is already claimed by another pane, and says where", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2", boundSessionId: "s-only" }],
            transcripts: t("s-only")
        })

        expect(plan).toEqual({
            kind: "hold",
            reason: "no-transcripts",
            candidates: [],
            claimed: [{ sessionId: "s-only", termId: "p2" }]
        })
    })

    it("holds when the preset cannot resume by id at all, even with a recorded id", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: false,
            panesInCwd: [{ termId: "p1", boundSessionId: "s-own" }],
            transcripts: t("s-own")
        })

        expect(plan).toEqual({ kind: "hold", reason: "no-support", candidates: [], claimed: [] })
    })

    it("treats a pane missing from the list as unbound rather than throwing", () => {
        const plan = planResume({
            termId: "ghost",
            canResumeById: true,
            panesInCwd: [{ termId: "p2", boundSessionId: "s-a" }],
            transcripts: t("s-a", "s-b")
        })

        // One unbound claimant (this one), one unclaimed transcript.
        expect(plan).toEqual({ kind: "sole-claimant", sessionId: "s-b" })
    })

    it("will not silently resume its own conversation if something else is writing it (A2)", () => {
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1", boundSessionId: "s-own" }],
            transcripts: [busy("s-own")]
        })

        expect(plan).toEqual({ kind: "hold", reason: "in-use-elsewhere", candidates: ["s-own"], claimed: [] })
    })

    it("holds rather than inferring past a newest conversation that is in use elsewhere (A2)", () => {
        // Falling through to s-older would make "the most recent conversation
        // here" untrue, and the pane's own one may well be the busy one.
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }],
            transcripts: [busy("s-newest"), { sessionId: "s-older" }]
        })

        expect(plan).toEqual({
            kind: "hold",
            reason: "in-use-elsewhere",
            candidates: ["s-newest", "s-older"],
            claimed: []
        })
    })

    it("ignores the written-since-launch flag on a conversation another pane claims", () => {
        // p2 resumed s-newest this run, so of course it has been written. It is
        // claimed, not foreign, and the sole claimant takes the next one.
        const plan = planResume({
            termId: "p1",
            canResumeById: true,
            panesInCwd: [{ termId: "p1" }, { termId: "p2", boundSessionId: "s-newest" }],
            transcripts: [busy("s-newest"), { sessionId: "s-older" }]
        })

        expect(plan).toEqual({ kind: "sole-claimant", sessionId: "s-older" })
    })
})
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run tests/resumePlan.test.ts
```

Expected: FAIL — cannot resolve `../src/renderer/src/resumePlan`.

- [ ] **Step 3: Write the module**

Create `src/renderer/src/resumePlan.ts`:

```ts
/**
 * Which conversation a restored agent pane should launch into.
 *
 * Three rules, strongest first, and the third is a refusal. This mirrors
 * `attribute()` in `main/attention.ts` on purpose: that function answers "which
 * pane does this hook belong to" and this one answers "which conversation does
 * this pane belong to", and both are addressing questions where a confident
 * wrong answer is worse than a question.
 *
 * The uniqueness proof is over PANES, not transcripts. A pane is the thing that
 * can collide: if no other unbound pane is claiming this directory, there is
 * nobody to steal a conversation from, and the newest transcript is the same
 * target `claude --continue` would have picked — except named, shown, and
 * resumed by id rather than by recency. Requiring a unique transcript instead
 * would be a rule that never fires; every real project accumulates dozens.
 *
 * Something OUTSIDE DevDeck can hold a conversation too — a `claude --resume`
 * in another terminal. A transcript written since launch that no pane claims
 * is that trace (spec A2). It only ever turns an automatic resume into a
 * question; it never causes one.
 *
 * Pure: no IPC, no React, no filesystem. The caller gathers the facts.
 */

/** One agent pane sharing this working directory. */
export interface PaneFacts {
    termId: string
    /**
     * The conversation this pane holds: the one DevDeck recorded from an exact
     * hook match, or else the one it resumed earlier in this run.
     */
    boundSessionId?: string
}

/** One transcript in this directory, as the decision needs it. */
export interface TranscriptFacts {
    sessionId: string
    /** Modified after DevDeck started (main computes it). Absent = false. */
    writtenSinceLaunch?: boolean
}

/** A conversation already open in another DevDeck pane — reached, never reopened (A1). */
export interface ClaimedConversation {
    sessionId: string
    termId: string
}

export type HoldReason = "ambiguous" | "no-transcripts" | "no-support" | "in-use-elsewhere"

export type ResumePlan =
    /** DevDeck knows this pane's conversation. Resume it silently. */
    | { kind: "exact"; sessionId: string }
    /** Nobody else can claim this directory, so this is the honest inference. Say so. */
    | { kind: "sole-claimant"; sessionId: string }
    /** Cannot be proven. Ask. `claimed` is what the card offers to go to instead. */
    | { kind: "hold"; reason: HoldReason; candidates: string[]; claimed: ClaimedConversation[] }

export function planResume(args: {
    termId: string
    /** Whether this pane's preset has a `{id}` template at all. */
    canResumeById: boolean
    /** Every AGENT pane whose cwd is this one, including this pane. */
    panesInCwd: PaneFacts[]
    /** The transcripts in this cwd, NEWEST FIRST. */
    transcripts: TranscriptFacts[]
}): ResumePlan {
    const { termId, canResumeById, panesInCwd, transcripts } = args
    const hold = (reason: HoldReason, candidates: string[], claimed: ClaimedConversation[]): ResumePlan => ({
        kind: "hold",
        reason,
        candidates,
        claimed
    })

    // A preset with no template cannot resume anything by id, and offering a
    // candidate list we could not act on would be a control for a thing that
    // does not exist.
    if (!canResumeById) return hold("no-support", [], [])

    const busy = new Set(transcripts.filter((t) => t.writtenSinceLaunch).map((t) => t.sessionId))
    const claimed: ClaimedConversation[] = panesInCwd
        .filter((p) => p.termId !== termId && p.boundSessionId)
        .map((p) => ({ sessionId: p.boundSessionId as string, termId: p.termId }))

    const me = panesInCwd.find((p) => p.termId === termId)
    if (me?.boundSessionId) {
        // Known, but something else is writing it right now. Resuming would open
        // one conversation in two places — the collision this feature exists to
        // remove — so name it and ask.
        if (busy.has(me.boundSessionId)) return hold("in-use-elsewhere", [me.boundSessionId], claimed)
        return { kind: "exact", sessionId: me.boundSessionId }
    }

    const claimedIds = new Set(claimed.map((c) => c.sessionId))
    const unclaimed = transcripts.map((t) => t.sessionId).filter((id) => !claimedIds.has(id))
    if (unclaimed.length === 0) return hold("no-transcripts", [], claimed)

    // This pane is unbound by definition (the `exact` branch returned). Count the
    // others, and include this pane whether or not the caller listed it.
    const otherUnbound = panesInCwd.filter((p) => p.termId !== termId && !p.boundSessionId).length
    if (otherUnbound > 0) return hold("ambiguous", unclaimed, claimed)

    // Sole claimant — unless the newest is busy. Do not fall through to the next
    // one: "the most recent conversation here" would then be untrue, and this
    // pane's own conversation is as likely as not the one now open elsewhere.
    if (busy.has(unclaimed[0])) return hold("in-use-elsewhere", unclaimed, claimed)
    return { kind: "sole-claimant", sessionId: unclaimed[0] }
}
```

- [ ] **Step 4: Run the tests**

```bash
npx vitest run tests/resumePlan.test.ts
npm run typecheck
```

Expected: PASS, typecheck zero.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/resumePlan.ts tests/resumePlan.test.ts
git commit -m "feat(renderer): decide which conversation a restored pane belongs to

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: Resume on open

Wire the decision into the pane. Read `src/renderer/src/components/TerminalPane.tsx` end to end before editing — it is dense, and its comments record bugs that were expensive to find.

The hook point is the attach effect's async tail, `TerminalPane.tsx:371-374`:

```ts
            spawnRef.current = spawn
            // A held pane holds for BOTH reasons. Spawning over a corpse is what
            // destroyed the record of why the process died.
            if (!useStore.getState().paneHold[termId]) spawn(initialCommand)
```

Inside that callback `spawn` is guaranteed to exist, which is why the auto-resume goes here and not in a later effect.

**Files:**
- Modify: `src/renderer/src/components/TerminalPane.tsx`
- Test: covered by Task 7's unit tests plus the `run-app` pass in Task 11 — this task adds no new test file. Do not invent a jsdom harness for it; there is no headless renderer in this project (the app needs Electron's preload).

**Interfaces:**
- Consumes: `planResume` (Task 7), `resumeByIdCommand` (Task 6), `window.api.agentSessions` / `window.api.transcripts` (Task 5).
- Produces: component-local state only.

- [ ] **Step 1: Add the state this needs**

Near the other `useState` declarations at the top of `TerminalPane`:

```ts
    // What the launch decision came to, once it has been made. `null` while the
    // IPC round-trip is in flight — the pane shows its held card in the meantime,
    // which is what it showed before this feature existed.
    const [plan, setPlan] = useState<ResumePlan | null>(null)
    // Previews for the candidates a "hold" offers, keyed by session id.
    const [previews, setPreviews] = useState<Record<string, ExchangePreview>>({})
    // Transcripts something outside DevDeck has written since launch (spec A2).
    // Only consulted for rows on the card; the decision already used it.
    const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
    // An exact resume was handed an id the CLI refused. Changes what the dead bar
    // says and what its Resume button runs.
    const [lostSession, setLostSession] = useState(false)
    // When the exact resume was spawned, so a later, unrelated exit is not read
    // as a rejected id.
    const exactResumeAt = useRef<number | null>(null)
```

with the imports:

```ts
import { planResume, type ResumePlan } from "../resumePlan"
import { resumeByIdCommand } from "../settings"
import type { ExchangePreview } from "../../../preload/index"
```

- [ ] **Step 2: Add the resolver**

Above the attach effect, beside `resolveHold`:

```ts
    /** How long after an exact resume an exit still counts as "that id is gone". */
    const RESUME_VERIFY_MS = 10_000

    /**
     * Decide what a restored agent pane launches into, and launch it.
     *
     * Runs inside the attach effect's async tail, where `spawn` is known to
     * exist. Everything it needs comes over IPC, so it is async and the pane
     * keeps its card until it answers — a slow disk must not produce a pane that
     * is blank and doing nothing.
     */
    const autoResume = async (spawn: (cmd?: string) => void): Promise<void> => {
        const st = useStore.getState()
        const paneCwd = st.termCwd[termId] ?? cwd
        const preset = useSettings.getState().agentById(st.agentOf(termId))
        const canResumeById = !!preset?.resumeIdArgs?.includes("{id}")

        const [bindings, transcriptList] = await Promise.all([
            window.api.agentSessions.all(),
            canResumeById ? window.api.transcripts.list(paneCwd) : Promise.resolve([])
        ])

        // Every AGENT pane whose directory is this one. A shell pane sharing the
        // repo is not a claimant for "which agent owns this conversation" —
        // counting it would make an otherwise unambiguous case ambiguous, which
        // is the same refusal `attribute()` gets wrong-way-round if it counts
        // shells.
        const panesInCwd = st.agentPanesInCwd(paneCwd).map((p) => {
            const entry = bindings[p.termId]
            // An entry recorded against a different directory or a different
            // agent is not about this pane any more.
            const usable = entry && entry.cwd === p.cwd && entry.agentId === p.agentId
            // Failing a persisted entry, a conversation this pane resumed earlier
            // in THIS run still claims it — otherwise a pane that resumed by pick
            // or inference (no hooks, so no entry) would look "unclaimed", and
            // with A2 its own fresh writes would read as another terminal's.
            return {
                termId: p.termId,
                boundSessionId: usable ? entry.cliSessionId : st.resumedThisRun[p.termId]
            }
        })

        const decided = planResume({ termId, canResumeById, panesInCwd, transcripts: transcriptList })
        setPlan(decided)
        setBusy(new Set(transcriptList.filter((t) => t.writtenSinceLaunch).map((t) => t.sessionId)))

        if (decided.kind === "hold") {
            // Previews, for the list the card is about to show. Best-effort and
            // parallel: a candidate we cannot read is simply listed without one.
            // Claimed rows are previewed too: "Open in another pane" needs a title
            // to say WHICH conversation is over there (spec A1).
            const ids = [...decided.candidates.slice(0, 5), ...decided.claimed.map((c) => c.sessionId)]
            const got = await Promise.all(ids.map((id) => window.api.transcripts.preview(paneCwd, id)))
            const byId: Record<string, ExchangePreview> = {}
            for (const p of got) if (p) byId[p.sessionId] = p
            setPreviews(byId)
            return
        }

        const cmd = preset ? resumeByIdCommand(preset, decided.sessionId) : undefined
        if (!cmd) {
            // The plan said resume and the preset cannot build the command. Do not
            // improvise a launch: fall back to asking.
            setPlan({ kind: "hold", reason: "no-support", candidates: [] })
            return
        }
        if (decided.kind === "exact") exactResumeAt.current = Date.now()
        useStore.getState().noteResumed(termId, decided.sessionId)
        spawn(cmd)
        releaseHold(termId)
    }
```

- [ ] **Step 3: Call it at the spawn site**

Replace `TerminalPane.tsx:371-374` with:

```ts
            spawnRef.current = spawn
            // A held pane holds for BOTH reasons. Spawning over a corpse is what
            // destroyed the record of why the process died.
            const heldFor = useStore.getState().paneHold[termId]
            if (!heldFor) {
                spawn(initialCommand)
            } else if (
                heldFor === "resume" &&
                isAgentPane &&
                useSettings.getState().terminal.autoResumeAgents
            ) {
                // A restored agent pane: work out which conversation is its own
                // and go there. Only "resume" — a "restart" hold is a corpse, and
                // relaunching over one is the bug the hold exists to prevent.
                void autoResume(spawn)
            }
```

- [ ] **Step 4: Verify the resume actually took**

In the existing exit handler (`TerminalPane.tsx:294-298`), add the verification branch:

```ts
        const offExit = window.api.pty.onExit(({ id, exitCode }) => {
            if (id !== termId) return
            settleStarting()
            // An exact resume that dies this fast with a failure code was handed
            // an id the CLI would not take — the conversation was deleted, or the
            // transcript belongs to a directory this pane no longer runs in.
            // Forget it, so the next launch infers instead of repeating a command
            // that cannot work, and say so rather than cold-starting in silence.
            const at = exactResumeAt.current
            if (at !== null && exitCode !== 0 && Date.now() - at < RESUME_VERIFY_MS) {
                window.api.agentSessions.forget(termId)
                setLostSession(true)
            }
            exactResumeAt.current = null
            writeExitNotice(term, exitCode)
        })
```

- [ ] **Step 5: Say when the answer was inferred**

A `sole-claimant` resume is a guess, and per `DESIGN.md:883` a guess must not look like a fact. Render it in the existing start-notice slot — find the `{!hold && startNotice && (` block (`TerminalPane.tsx:528`) and add a sibling directly after it:

```tsx
            {!hold && plan?.kind === "sole-claimant" && startNotice === "" && (
                <div className="term-starting term-inferred" role="status">
                    <span aria-hidden="true">~</span> resumed the most recent conversation here
                </div>
            )}
```

and in `src/renderer/src/styles.css`, beside `.term-starting`:

```css
/* An INFERRED resume, marked the way every other qualified value in this app is
   marked (DESIGN.md "Attribution marker"): a leading `~` and a 1px DASHED rule,
   in --muted, never accent. Dashed and 1px so it cannot be read as the 2px solid
   accent underline that means "selected", and the form - not the colour - is
   what survives a theme whose muted has drifted toward text. */
.term-inferred {
    border-bottom: 1px dashed var(--muted);
    color: var(--muted);
}
```

- [ ] **Step 6: Add the store selector this needs**

`agentPanesInCwd` does not exist yet. In `src/renderer/src/store.ts`, beside `sessionCwd` (~line 969), add it to the store interface and implementation:

```ts
    /** Every AGENT pane whose working directory is `dir`, across all projects. */
    agentPanesInCwd: (dir: string) => { termId: string; cwd: string; agentId: string }[]
    /**
     * termId → the CLI session id that pane resumed by id during THIS run.
     * In-memory only, never persisted: a pick or an inference is not a hook's
     * exact match, and `agent-sessions.json` never upgrades a guess (spec A2).
     */
    resumedThisRun: Record<string, string>
    noteResumed: (termId: string, sessionId: string) => void
```

```ts
        agentPanesInCwd: (dir) => {
            const s = get()
            const out: { termId: string; cwd: string; agentId: string }[] = []
            for (const tabs of Object.values(s.tabsByProject)) {
                for (const tab of tabs) {
                    for (const id of collectLeaves(tab.root)) {
                        const agentId = s.termAgents[id]
                        if (!isAgentId(agentId)) continue
                        const paneCwd = sessionCwd(id)
                        if (sameDir(paneCwd, dir)) out.push({ termId: id, cwd: paneCwd, agentId })
                    }
                }
            }
            return out
        },
        resumedThisRun: {},
        noteResumed: (termId, sessionId) =>
            set((s) => ({ resumedThisRun: { ...s.resumedThisRun, [termId]: sessionId } })),
```

using the shared `sameDir` from `src/shared/paths.ts` — import it if the file does not already. **Do not write a new path comparison**; `tests/signalSites.test.ts` pins that the normalising expression is spelled in exactly one place.

- [ ] **Step 7: Build and typecheck**

```bash
npm run typecheck
npx electron-vite build
npx vitest run
```

Expected: typecheck zero, build succeeds, full suite green.

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/components/TerminalPane.tsx src/renderer/src/store.ts src/renderer/src/styles.css
git commit -m "feat(renderer): a restored pane resumes its own conversation

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: What the card says when DevDeck cannot tell

The existing card (`TerminalPane.tsx:532-568`) is a fork with no information on either branch. Since it now only appears when the answer genuinely cannot be proven, its job is to let you supply the answer.

**Files:**
- Modify: `src/renderer/src/components/TerminalPane.tsx` (the `hold === "resume"` block, and the dead bar's text)
- Modify: `src/renderer/src/styles.css`

**Interfaces:**
- Consumes: `plan`, `previews`, `busy`, `lostSession` (Task 8); `jumpToTerm` and `noteResumed` from the store.
- Produces: nothing other tasks read.

- [ ] **Step 1: Add a relative-time helper and the two row components**

At module scope in `TerminalPane.tsx`, above the component:

```ts
/** "4m ago" / "3h ago" / "2d ago" — enough to tell two conversations apart. */
function ago(ms: number): string {
    if (!ms) return "unknown"
    const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000))
    if (mins < 60) return `${mins}m ago`
    const hours = Math.round(mins / 60)
    if (hours < 48) return `${hours}h ago`
    return `${Math.round(hours / 24)}d ago`
}

/**
 * One conversation, labelled so it can be told apart from another (spec A3):
 * Claude's own title when the transcript has one, else the last prompt; then
 * when, how much, and which branch. A conversation something outside DevDeck
 * is writing carries the qualified-value marker — `~` and a dashed rule in
 * --muted — because "in use elsewhere" is an inference (spec A2).
 */
function CandidateLabel({ preview, busy }: { preview?: ExchangePreview; busy: boolean }): JSX.Element {
    const label = preview?.title || preview?.lastPrompt || "(no prompt in the last part of this transcript)"
    const meta = [
        preview ? ago(preview.when) : "unknown",
        preview && preview.messageCount > 0 ? `${preview.messageCount}+ messages` : "",
        preview?.branch ?? ""
    ]
        .filter(Boolean)
        .join(" · ")
    return (
        <>
            <span className="resume-candidate-prompt">{label}</span>
            <span className="resume-candidate-when">{meta}</span>
            {busy && (
                <span className="resume-candidate-busy">
                    <span aria-hidden="true">~</span> written to since DevDeck started — may be open in another
                    terminal
                </span>
            )}
        </>
    )
}

/**
 * A conversation already open in another DevDeck pane (spec A1). Its only
 * action is to go there: spawning it here would open one conversation twice,
 * which is the bug this whole feature removes.
 */
function ClaimedRow({ claim, preview }: { claim: ClaimedConversation; preview?: ExchangePreview }): JSX.Element {
    const jumpToTerm = useStore((s) => s.jumpToTerm)
    return (
        <button className="resume-candidate resume-candidate-claimed" onClick={() => jumpToTerm(claim.termId)}>
            <span className="resume-candidate-prompt">
                {preview?.title || preview?.lastPrompt || "A conversation"}
            </span>
            <span className="resume-candidate-when">Open in another pane · Go to it</span>
        </button>
    )
}
```

and add `ClaimedConversation` to the `resumePlan` import from Task 8: `import { planResume, type ResumePlan, type ClaimedConversation } from "../resumePlan"`.

- [ ] **Step 2: Replace the card body**

Replace the whole `{hold === "resume" && ( … )}` block with:

```tsx
            {hold === "resume" && (
                <div className="resume-overlay">
                    <div className="resume-card">
                        {plan?.kind === "hold" &&
                        (plan.reason === "ambiguous" || plan.reason === "in-use-elsewhere") ? (
                            <>
                                <div className="resume-title">
                                    {plan.reason === "ambiguous"
                                        ? "Which conversation is this pane?"
                                        : "This conversation may be open somewhere else"}
                                </div>
                                <div className="resume-sub">
                                    {plan.reason === "ambiguous" ? (
                                        <>
                                            More than one agent is restored in this folder, so DevDeck
                                            can&rsquo;t tell which conversation belongs to which pane.
                                        </>
                                    ) : (
                                        <>
                                            Something outside DevDeck has written to it since DevDeck
                                            started. Continuing here could open it twice.
                                        </>
                                    )}
                                </div>
                                <ul className="resume-candidates">
                                    {plan.candidates.slice(0, 5).map((id) => (
                                        <li key={id}>
                                            {confirming === id ? (
                                                <div className="resume-candidate resume-confirm" role="group">
                                                    <span className="resume-candidate-when">
                                                        It may be open in another terminal. Continue here anyway?
                                                    </span>
                                                    <span className="resume-confirm-actions">
                                                        <button className="accent" onClick={() => launchCandidate(id)}>
                                                            Continue anyway
                                                        </button>
                                                        <button onClick={() => setConfirming(null)}>Cancel</button>
                                                    </span>
                                                </div>
                                            ) : (
                                                <button className="resume-candidate" onClick={() => resolveCandidate(id)}>
                                                    <CandidateLabel preview={previews[id]} busy={busy.has(id)} />
                                                </button>
                                            )}
                                        </li>
                                    ))}
                                    {plan.claimed.map((c) => (
                                        <li key={c.sessionId}>
                                            <ClaimedRow claim={c} preview={previews[c.sessionId]} />
                                        </li>
                                    ))}
                                </ul>
                                <div className="resume-actions">
                                    <button onClick={() => resolveHold("fresh")}>Start fresh</button>
                                </div>
                            </>
                        ) : plan?.kind === "hold" && plan.reason === "no-transcripts" ? (
                            <>
                                <div className="resume-title">Start this agent?</div>
                                <div className="resume-sub">
                                    {plan.claimed.length > 0
                                        ? "Every conversation in this folder is already open in another pane."
                                        : "No previous conversation in this folder."}
                                </div>
                                {plan.claimed.length > 0 && (
                                    <ul className="resume-candidates">
                                        {plan.claimed.map((c) => (
                                            <li key={c.sessionId}>
                                                <ClaimedRow claim={c} preview={previews[c.sessionId]} />
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                <div className="resume-actions">
                                    <button className="accent" onClick={() => resolveHold("fresh")}>
                                        Start
                                    </button>
                                </div>
                            </>
                        ) : (
                            <>
                                {/* no-support, or the decision has not come back yet: the
                                    pre-existing card, unchanged in behaviour. Two buttons
                                    only when they would run two different commands. */}
                                <div className="resume-title">
                                    {canResumeAgent ? "Resume this agent session?" : "Start this agent?"}
                                </div>
                                <div className="resume-sub">
                                    {canResumeAgent
                                        ? "Restored from your last run — its conversation isn't live yet."
                                        : "Restored from your last run. This agent has no resume command, so it starts a new conversation."}
                                </div>
                                <div className="resume-actions">
                                    {canResumeAgent ? (
                                        <>
                                            <button className="accent" onClick={() => resolveHold("resume")}>
                                                Resume
                                            </button>
                                            <button onClick={() => resolveHold("fresh")}>Start fresh</button>
                                        </>
                                    ) : (
                                        <button className="accent" onClick={() => resolveHold("fresh")}>
                                            Start
                                        </button>
                                    )}
                                </div>
                                {resumeCmd && <code className="resume-cmd">{resumeCmd}</code>}
                            </>
                        )}
                    </div>
                </div>
            )}
```

- [ ] **Step 3: Add the candidate resolver**

With the other `useState` declarations:

```ts
    // The busy candidate awaiting "Continue anyway". One at a time; inline in
    // its own row rather than a modal, so the alternatives stay visible.
    const [confirming, setConfirming] = useState<string | null>(null)
```

Beside `resolveHold`:

```ts
    /**
     * The user answered the question DevDeck could not: this pane is that
     * conversation. Launch it by id — no inference marker, because this is not
     * an inference.
     */
    const resolveCandidate = (sessionId: string): void => {
        // Continuing asks first (spec A2): a conversation something else is
        // writing gets one explicit confirmation before it is opened here too.
        if (busy.has(sessionId)) {
            setConfirming(sessionId)
            return
        }
        launchCandidate(sessionId)
    }

    const launchCandidate = (sessionId: string): void => {
        setConfirming(null)
        const spawn = spawnRef.current
        if (!spawn) return
        const preset = useSettings.getState().agentById(useStore.getState().agentOf(termId))
        const cmd = preset ? resumeByIdCommand(preset, sessionId) : undefined
        if (!cmd) return
        useStore.getState().noteResumed(termId, sessionId)
        spawn(cmd)
        releaseHold(termId)
        termRef.current?.focus()
    }
```

- [ ] **Step 4: Say it plainly when the id was refused**

In the dead bar (`TerminalPane.tsx:~570`), replace the fixed text with:

```tsx
                    <span className="dead-bar-text">
                        {lostSession
                            ? "That conversation no longer exists. It may have been deleted."
                            : "This process exited. Its output is above."}
                    </span>
```

The button must not re-run the id that just failed — and it does not: `resolveHold("resume")` runs `resumeCmd`, which is built from `resumePreset.resumeArgs` (`claude --continue`), never from the recorded id. So the handler is unchanged and only the label moves:

```tsx
                                <button
                                    className="accent"
                                    onClick={() => resolveHold("resume")}
                                    data-tip={lostSession ? "Start from the most recent conversation here" : undefined}
                                >
                                    {lostSession ? "Continue most recent" : "Resume"}
                                </button>
```

- [ ] **Step 5: Style the candidate list**

In `src/renderer/src/styles.css`, after `.resume-cmd`:

```css
/* The candidate list a pane shows when DevDeck cannot prove which conversation
   is its own. Left-aligned inside a centred card deliberately: these are rows
   to compare, and centred prose rows cannot be scanned. */
.resume-candidates {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
    text-align: left;
}
.resume-candidate {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 8px 10px;
    background: var(--bg-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm, 6px);
    cursor: pointer;
    text-align: left;
}
.resume-candidate:hover,
.resume-candidate:focus-visible {
    border-color: var(--accent);
}
.resume-candidate-when {
    font-size: 11px;
    color: var(--faint);
}
/* "May be open in another terminal" - an inference, so it wears the
   qualified-value marker (DESIGN.md "Attribution marker"): `~`, a 1px DASHED
   rule, --muted. Never accent, never a status colour: it is not a state DevDeck
   knows. */
.resume-candidate-busy {
    align-self: flex-start;
    font-size: 11px;
    color: var(--muted);
    border-bottom: 1px dashed var(--muted);
}
/* Open in another pane: an exit, not a choice for THIS pane. Quieter than a
   candidate so the eye lands on the rows that answer the question asked. */
.resume-candidate-claimed {
    background: transparent;
    border-style: dashed;
}
.resume-confirm {
    cursor: default;
}
.resume-confirm-actions {
    display: flex;
    gap: 6px;
    margin-top: 4px;
}
.resume-candidate-prompt {
    font-size: 12px;
    color: var(--text);
    /* One line, clipped: a transcript excerpt is a label here, not content. */
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
```

- [ ] **Step 6: Build and check**

```bash
npm run typecheck
npx electron-vite build
npx vitest run
```

Expected: typecheck zero, build succeeds, suite green.

- [ ] **Step 7: Commit**

```bash
git add src/renderer/src/components/TerminalPane.tsx src/renderer/src/styles.css
git commit -m "feat(renderer): let the user name the conversation DevDeck can't prove

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 10: The settings that control it

**Files:**
- Modify: `src/renderer/src/components/SettingsModal.tsx` (the Terminal section, and the agent-preset editor near line 1200 where the `--continue` placeholder lives)

**Interfaces:**
- Consumes: `AppSettings.terminal.autoResumeAgents`, `AgentPreset.resumeIdArgs` (Task 6).
- Produces: nothing.

- [ ] **Step 1: Add the toggle**

In the Terminal section of `SettingsModal.tsx`, following the existing checkbox rows in that section (match their markup exactly — read the surrounding rows first):

```tsx
                        <label className="row">
                            <input
                                type="checkbox"
                                checked={terminal.autoResumeAgents}
                                onChange={(e) =>
                                    setTerminal({ autoResumeAgents: e.target.checked })
                                }
                            />
                            <span>Resume agent conversations on launch</span>
                        </label>
                        <p className="hint">
                            A restored agent pane goes straight back to its own conversation.
                            Where DevDeck can&rsquo;t tell which conversation is which, it asks.
                        </p>
```

Use whatever setter the section already uses for `terminal.*` — do not introduce a second one.

- [ ] **Step 2: Add the preset field**

Beside the existing `resumeArgs` input (the one with `placeholder="--continue"`, `SettingsModal.tsx:1200`), add a sibling field, copying that input's markup and classes:

```tsx
                                    <input
                                        value={a.resumeIdArgs ?? ""}
                                        onChange={(e) => updateAgent(a.id, { resumeIdArgs: e.target.value })}
                                        placeholder="--resume {id}"
                                        data-tip="Resumes ONE conversation by id. {id} is replaced with the session id. Leave blank if this CLI can't."
                                    />
```

Match the surrounding label/column markup; `updateAgent` is whatever the file already calls to patch one preset.

- [ ] **Step 3: Verify**

```bash
npm run typecheck
npx electron-vite build
npx vitest run
```

Expected: typecheck zero, build succeeds, suite green.

- [ ] **Step 4: Commit**

```bash
git add src/renderer/src/components/SettingsModal.tsx
git commit -m "feat(settings): expose auto-resume and the per-preset resume-by-id template

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 11: Prove it in the real app

No unit test reaches the thing this feature is: closing the app and opening it again. Use the **`run-app` skill** (`.claude/skills/run-app/`).

**Files:** none — this task produces evidence, and fixes whatever it finds.

- [ ] **Step 1: Build**

```bash
npx electron-vite build
```

The harness loads `out/`, so a stale build verifies the previous version.

- [ ] **Step 2: Single pane, exact resume**

Launch via the run-app skill. In a project with DevDeck's hooks installed, start a Claude agent pane, send it one prompt so a `SessionStart` hook has fired and a transcript exists, then close and relaunch the app.

Expected: the pane relaunches **with no card and no `~` notice**, and the CLI reprints the conversation you just had. Confirm the recorded id matches by reading `<userData>/agent-sessions.json`.

- [ ] **Step 3: Sole claimant**

Delete the entry for that pane from `agent-sessions.json` (simulating a user with no hooks installed), then relaunch.

Expected: the pane resumes anyway, **and** shows `~ resumed the most recent conversation here` in muted text with a dashed underline. The `~` and the rule are the point — check both, in a light theme and a dark one.

- [ ] **Step 4: Ambiguous**

Open two Claude panes in the same project, give each a distinguishable first prompt, close the app, clear both entries from `agent-sessions.json`, relaunch.

Expected: **both** panes hold and show the candidate list, each listing both conversations with the right last prompt and a plausible relative time. Click a different candidate in each. Each pane resumes the conversation you picked, and neither resumes the other's.

- [ ] **Step 5: The id is gone**

Per the `run-app-touches-real-state` memory, use a **scratch `userDataDir`** for this one. With an entry present, delete the corresponding `.jsonl` from `~/.claude/projects/<dir>/`, then relaunch.

Expected: the pane attempts the resume, the CLI exits, and the dead bar reads "That conversation no longer exists. It may have been deleted." with a **Continue most recent** button. Confirm the entry has been removed from `agent-sessions.json`.

- [ ] **Step 5a: Rows say what the conversation was (A3)**

During Step 4's ambiguous card, check each row's first line is Claude's own title (compare against the last `"aiTitle"` in that `.jsonl`), and the meta line ends with the branch. Then pick a transcript with no `ai-title` record (or strip it from a scratch copy) and confirm the row falls back to the last prompt rather than going blank.

- [ ] **Step 5b: Open in another pane is reached, not reopened (A1)**

Three Claude panes in one project. Leave one bound (hooks installed, entry present) and clear the other two entries, then relaunch. On either held pane's card, the bound pane's conversation appears **below** the candidates as `Open in another pane · Go to it`. Clicking it focuses the bound pane, and **no new pty is spawned**: the held pane stays held. Check that by counting `pty` processes before and after.

- [ ] **Step 5c: In use elsewhere blocks, and asks (A2)**

Use a scratch `userDataDir`. Put the bound pane's tab in the **background** so it doesn't mount at launch. Start DevDeck, then in a separate Windows Terminal run `claude --resume <that id>` and send one prompt. Now switch to the tab.

Expected: the pane **does not** auto-resume. It holds with "This conversation may be open somewhere else", and the row carries `~ written to since DevDeck started` in muted text with a dashed rule. Clicking the row shows the inline "Continue here anyway?". **Cancel** leaves it held, and **Continue anyway** resumes it.

Negative check, the reason the threshold is process start: with no external terminal, quit DevDeck within a few seconds of a pane's last output and relaunch. The pane must resume **exactly and silently**, not show the in-use card.

- [ ] **Step 6: The setting**

Turn off **Settings → Terminal → Resume agent conversations on launch**, relaunch.

Expected: every restored agent pane holds, exactly as before this feature.

- [ ] **Step 7: Full verification**

```bash
npm test
npm run typecheck
```

Expected: full suite green, typecheck zero.

- [ ] **Step 8: Commit any fixes, then close the loop**

```bash
git add -A
git commit -m "fix(resume): <what the real app showed that the tests did not>

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

If steps 2-6 (including 5a-5c) all passed with no fix needed, say so explicitly rather than committing an empty change.

---

## Notes for the executor

- **The pane file is dense on purpose.** Every long comment in `TerminalPane.tsx` records a bug that was expensive to find (the `z-index: auto` note, the `bornDead` ref, the `startSettled` ref). Do not delete or "tidy" one to make room for your change.
- **Never add a second path comparison.** `sameDir` / `encodeProjectDir` live in `src/shared/paths.ts` once, and `tests/signalSites.test.ts` fails if the expression is spelled again anywhere under `src/`.
- **`ai-title` and `gitBranch` are undocumented Claude Code records** (spec A3, verified 2026-10-13). If a CLI update drops them, the row must degrade to the last prompt. Never make a row's existence depend on them.
- **0.15.0 Part 4's Mission tile** titles a restored pane with "the conversation's own first prompt". Use `ExchangePreview.title`, falling back to `lastPrompt`, so the tile and the card name a conversation the same way.
- **A guess must never be silent.** If you find yourself adding a fallback that launches something without saying it inferred, that is the bug this feature exists to remove.
