# A pane comes back to its own conversation

**Status:** designed 2026-09-17, amended 2026-10-13 (see *Amendment* at the end)
**Date:** 2026-09-17

## The problem

Open DevDeck after closing it and every restored agent pane shows the same
card: **Resume** or **Start fresh** (`TerminalPane.tsx:532`). Resume runs the
preset's `resumeArgs`, which for Claude is `claude --continue`
(`settings.ts:182`).

`--continue` reattaches to *the most recent conversation in that directory*. It
takes no argument identifying which conversation that is, and DevDeck passes it
none. So:

1. **Two agent panes in one repo both resume the same transcript.** Both come
   back held, both offer Resume, and both Resumes run the identical command
   against the identical directory. One conversation is now open twice and the
   other is unreachable from the UI. DevDeck's stated premise is several agents
   in one repo, so this is the normal case, not a corner.
2. **Nothing is automatic.** Every pane needs a click, every launch, and the
   click is between two options the card cannot describe — neither button says
   what conversation is behind it.
3. **A pane you don't resume shows nothing.** Its conversation still exists on
   disk; the pane is a black rectangle.

The odd part is that DevDeck already knows the answer. `attention.ts:143-147`
learns the CLI's own session id and binds it to a `termId` the first time a hook
matches exactly, and it has done so since the supervision work. The binding is
in-memory and is deliberately dropped when the pane stops being live
(`attention.ts:152`) — correct for attribution, and exactly backwards for
resume, where a dead pane is the only one that matters.

`usage.ts:267` already reads `~/.claude/projects/<encodePath(cwd)>/*.jsonl`, so
transcripts are readable from main today.

## What this is not

**Not pty persistence.** A process still dies with the app. This restores the
*conversation*, which lives in the CLI's own transcript, not the pane's memory.
`2026-08-25-dead-pane-lifecycle-design.md` governs a corpse inside one run; this
governs the gap between runs.

**Not a transcript viewer.** The preview in the card is one exchange of plain
text, so you can tell two conversations apart. Reading a conversation is the
CLI's job, and `claude --resume` reprints it on its own.

**Not a guess with a confident face.** Where DevDeck cannot prove which
conversation belongs to a pane, it says so and asks. That refusal is the
feature.

## The three rules

At pane mount, for a restored agent pane, strongest first — the same shape, and
the same refuse-when-ambiguous discipline, as `attribute()`
(`attention.ts:138-170`):

1. **`exact`** — a persisted entry for this `termId`, and a preset with
   `resumeIdArgs`. Spawn `claude --resume <uuid>`. Automatic, silent.
2. **`sole-claimant`** — no entry for this `termId`, but it is the **only**
   agent pane in this cwd without one, and the preset has `resumeIdArgs`.
   Resume, by id, the newest transcript in that cwd that no bound pane has
   claimed. Automatic, and it says it inferred.
3. **`hold`** — everything else. Show the card.

**The uniqueness proof is over panes, not transcripts.** A pane is the thing
that can collide: if no other unbound pane is claiming this directory, there is
nobody to steal a conversation from, and the target is the same one
`claude --continue` picks today — except DevDeck can name it, show it, and
resume it by id rather than by recency. Requiring a unique *transcript* instead
would be a rule that never fires; every real project accumulates dozens.

Rule 2 is therefore never *worse* than today's Resume button. Rule 1 is the only
one that is exact, and it is the only one that stays silent.

### Verification

**Revised 2026-10-14. The exit-based check below was never possible.** A pane's
pty is a *shell*, and the agent command is typed into it (`main/pty.ts`,
`initialCommand` written on the shell's first byte). A refused
`claude --resume <id>` exits `claude`, not the pty, so no `pty:exit` ever
arrives. The only exits inside a 10s window would have been shell deaths, such
as the Avast fast-fail, and those would have wrongly forgotten a valid binding.

Verification therefore happens **before** the spawn, against the transcript
list the decision already reads. A recorded id whose `.jsonl` is not in
`listSessions(cwd)` is gone. The pane forgets its entry and is planned as
unbound: rule 2 or 3, never `exact`. That means it is either inferred, with
the `~` notice, or asked about on the card. The card then adds
`The conversation this pane last had is no longer in this folder.` A
recorded id belonging to *another* pane is also ignored if its transcript is
gone, so a vanished conversation is never offered as `Open in another pane`.
A cold start is still never substituted silently.

If the transcript is present but the CLI refuses it anyway (rare), the CLI's
own error is printed in the pane's shell, where the user can read it. DevDeck
does not try to classify that output.

~~`claude --resume <uuid>` against an id that no longer exists fails fast. If the
pty for an `exact` spawn exits non-zero within 10s, the entry is dropped and
the pane falls back to the card.~~ The dead-bar "Id is gone" variant under
*What you see* is withdrawn with it.

## Where the binding lives

New main module `src/main/agentSessions.ts`, owning
`<userData>/agent-sessions.json`:

```ts
Record<termId, { cliSessionId: string; cwd: string; agentId: string; updatedAt: number }>
```

`agentId` rather than the command: the resume command is rebuilt from the
pane's *current* preset, so storing the old one would be dead weight, whereas
the agent id lets a resume refuse a pane whose agent has since been changed to
something else. `deps.liveSessions()` already carries it.

Main owns it because main is where the fact is produced. `record()` is called
from exactly one place: beside the `bind()` in `attention.ts`'s `session-env`
branch — the only exact match in the module. That inherits the existing rule
verbatim: **it never upgrades a guess.** A `cwd`-matched or `cli-session`-matched
hook writes nothing here.

Written with `atomicWrite` (the `windowState.ts` pattern), and only when the
value changes — `bind()` already no-ops on an unchanged pair, so the signal
exists and hook traffic does not become disk traffic.

Kept **separate from the in-memory `bindings` map**, which is pruned the moment
a pane is no longer live. This store is pruned only by cap (200 entries) and age
(30 days). A stale entry is harmless: resuming validates it, and the
verification branch above cleans it up.

`termId`s already survive restarts — `workspace.json` persists them in the tab
trees, and `paneHold` is keyed by them today.

### Reading transcripts

New main module `src/main/transcripts.ts` — deliberately not `usage.ts`, which
is about cost and reads whole files with `readFileSync`. Two functions:

- `listSessions(cwd)` → `{ sessionId, mtimeMs, bytes }[]`, from
  `~/.claude/projects/<encodePath(cwd)>`, newest first.
- `lastExchange(cwd, sessionId)` → `{ when, messageCount, lastPrompt }`, read
  from the **tail** of the file (last 64KB, discarding a leading partial line),
  with `lastPrompt` truncated to 120 characters.

Tail-reading is not an optimization detail; this runs on the launch path, and a
long-running conversation's transcript is large.

**`encodePath` takes the pane's actual cwd, including a `termCwd` override.** A
worktree pane's conversations live in a different `~/.claude/projects` folder
from the project root's. Encoding the project path instead is silently wrong —
it finds real transcripts belonging to the wrong tree.

## The preset model

New optional field on `AgentPreset` (`settings.ts:79`):

```ts
/** Template for resuming ONE known conversation; `{id}` is the CLI session id.
 *  Absent = this CLI cannot be resumed by id, so rules 1 and 2 never fire. */
resumeIdArgs?: string
```

Shipped values: `claude` and `claude-opus` get `--resume {id}`, and nothing else
does. Presets without one (gemini, `claude-yolo`, codex, any user preset) fall
straight to rule 3 and never claim an exactness they do not have — the same gate
`canResumeAgent` already applies to `resumeArgs` (`TerminalPane.tsx:147`).

**Codex is deliberately excluded.** The Codex CLI installed on this machine has
no `resume` subcommand: it offers `--history` and `-v/--view <rollout>`. Adding
`resume {id}` on the strength of the name would ship a command that fails on
first use. Worth noting separately that the *existing* `resumeArgs: "resume"`
on that preset (`settings.ts:194`) looks wrong against this version for the same
reason — out of scope here, but it should be checked rather than inherited.

Interpolation lives in one exported pure function, so it is testable and so a
template with no `{id}` is a configured absence rather than a command with a
bare uuid appended.

### Migration

An existing `settings.json` holds `claude` presets written before this field
existed, so without a migration rule 1 never fires for anyone who has ever
opened Settings.

On load, for each preset with **no** `resumeIdArgs` whose trimmed `command`
matches a known CLI (`claude` only, per above), fill in that CLI's template.
Matched on the **command, not the id** — the same reason `canResumePreset` does
(`settings.ts:143`): a renamed or duplicated Claude preset is still `claude`.

Deliberately narrow, and the narrowness is the point:

- Only fills an **absent** field. An empty string is a deliberate opt-out — a
  user who cleared the field in Settings keeps it cleared, rather than having it
  refilled on every load, which would be a setting that cannot be turned off.
- Only matches commands DevDeck ships a template for. An unknown command is
  left alone rather than guessed at.
- Runs at load and is persisted on the next save, like any other defaults merge
  (`missingRecommended`).

## What you see

Three states, and the grammar for them already exists — `DESIGN.md:883`
(attribution marker) rules that an inferred value must not look like a known
one, and `DESIGN.md:901` (command presence marker) rules that a thing DevDeck
resolved successfully is left alone.

**Known** (rule 1) — resumes silently. No badge, no line, no card. The pane just
has its conversation back.

**Inferred** (rule 2) — resumes, and says so: `~ resumed the most recent
conversation here`. Carries the tilde and the 1px **dashed** rule (under the
text, not the pane) that already mean *this value is qualified*, set in
`--muted`, never accent — the form survives a theme that flattens muted toward
text. *Revised 2026-10-14:* it is a small, non-blocking label pinned to the
pane's top edge and stays **until the user's first keystroke into the pane**.
Originally it lived in the `.term-starting` slot and cleared on the first byte.
That byte is the shell's prompt, which arrives before the agent has even
started, so the guess was effectively invisible. The guess is never invisible.

**Unknown** (rule 3) — the card, in one of three variants:

- **Ambiguous** (two or more unbound agent panes in one cwd): the unclaimed
  transcripts as a short list — relative time, message count, last prompt
  truncated to 120 chars — and you pick one. Plus **Start fresh**. This is what
  turns "refuse when ambiguous" from a dead end into the resolution: DevDeck
  cannot know which pane owns which conversation, but you can.
- **Id is gone** (an `exact` spawn failed verification): this one lands on the
  **dead bar**, not the card — the pane has already launched and printed the
  CLI's own error, and `.dead-bar` exists precisely so that output stays
  readable (`styles.css:2765`). Its text says the conversation no longer exists,
  and its accent button becomes **Continue most recent** (`--continue`), never
  the id that just failed.
- **Nothing found**: "No previous conversation in this folder." **Start**.

Preview text is plain, `--muted`, and never rendered as terminal output — a
transcript excerpt must not read as though the pane has begun printing. Existing
`.resume-card` tokens carry it; the candidate list is the only new CSS.

### The setting

`terminal.autoResumeAgents`, default **on**. Off restores today's
hold-everything behaviour for every agent pane — but with the new card, so even
opted out you get a named conversation instead of an unlabelled fork.

Only the **active tab's** panes are mounted (`TerminalView.tsx:806` renders a
single `SplitView`), and ptys live in main and survive tab switches. So
auto-resume means *the active tab resumes at launch, other tabs resume the first
time you visit them*. That falls out of the existing architecture; no throttle,
no queue, and no wall of CLIs starting at once.

## Failure modes

| Condition | Behaviour |
|---|---|
| No DevDeck hooks installed | No ids are ever recorded, so rule 1 never fires. Rule 2 covers the one-pane-per-repo case, which is most of them. Rule 3 covers the rest. Degrades to better-than-today, never worse. |
| `agent-sessions.json` unreadable or corrupt | Treated as empty. Every pane falls to rule 2 or 3. |
| Persisted id no longer on disk | Verification branch: entry dropped, card shown, reason stated. |
| Transcript folder missing | `listSessions` returns `[]`; rule 3, "nothing found" variant. |
| Preset has no `resumeIdArgs` | Rules 1 and 2 skipped. Card offers `--continue` where `resumeArgs` exists, `Start` where it does not — today's `canResumeAgent` gate, unchanged. |
| Pane's cwd is a worktree | Handled by encoding the pane's own cwd; see `transcripts.ts` above. |
| Two panes, one bound one not | The bound pane resumes exactly; its transcript leaves the candidate pool; the unbound pane is then the sole claimant and takes the newest of what remains. |

## Testing

Most of the risk is in pure logic, and is unit-tested as such:

- `resumePlan.ts` — the decision table: bound/unbound × unbound-pane-count ×
  candidate-count, including the two-panes-one-bound row above.
- The `{id}` interpolation, including a template with no placeholder and a
  preset with no field.
- The transcript tail parser against a file whose first retained line is a
  fragment, and against a file with no user messages.
- The prune rules (cap and age).
- The migration: empty field filled, non-empty field preserved, unknown command
  untouched, renamed preset still matched on command.

`agentSessions.ts` is tested with `electron` mocked (`tests/aikeys.test.ts`
pattern).

Then `run-app`, for the three flows no unit test reaches: a single pane
exact-resuming across a real restart; two panes in one repo where only one is
bound; and an `exact` spawn whose id has been deleted from disk. Per
`run-app-touches-real-state`, the deletion case uses a scratch `userDataDir`.

`npm run typecheck` stays at zero.

## Files

**New**

- `src/main/agentSessions.ts` + `tests/agentSessions.test.ts`
- `src/main/transcripts.ts` + `tests/transcripts.test.ts`
- `src/renderer/src/resumePlan.ts` + `tests/resumePlan.test.ts`

**Changed**

- `src/main/attention.ts` — one `record()` beside `bind()`, exact branch only
- `src/main/index.ts`, `src/preload/index.ts` — IPC surface
- `src/renderer/src/settings.ts` — `resumeIdArgs`, shipped values, migration
- `src/renderer/src/components/TerminalPane.tsx` — auto-spawn, verification,
  new card
- `src/renderer/src/components/SettingsModal.tsx` — field + `autoResumeAgents`
  toggle
- `src/renderer/src/styles.css` — candidate list inside `.resume-card`

## Amendment — 2026-10-13

Prompted by a competitor's "Resume AI Sessions" browser, which lists every
transcript as a searchable row and treats a pane as just one place to open one.
Three things from it fit the problem this spec already solves. They're
folded in here instead of becoming a new feature.

### A1. A conversation already open is reached, not reopened

The ambiguous card currently drops every transcript another DevDeck pane has
claimed from its list. That's correct for the decision, but it leaves the user
wondering where conversation X went. Instead, the card lists claimed
conversations **after** the candidates, each as a row reading
`Open in another pane` whose action is **Go to it** (`jumpToTerm`). It never
spawns. Opening one conversation in two panes is problem #1 of this spec, and
this row is the UI refusing it.

`planResume` therefore also returns `claimed: { sessionId, termId }[]` on a
`hold`. The rules themselves are unchanged.

### A2. A conversation being written elsewhere is never taken silently

Problem #1 was framed as two *DevDeck* panes colliding. A `claude --resume` in
Windows Terminal or VS Code against the same transcript is the same collision,
and DevDeck can see a trace of it: **a transcript whose mtime is later than
this DevDeck process's start, and which no DevDeck pane claims, is being
written by something DevDeck didn't start.** None of DevDeck's restored panes
has spawned yet, so none of them could have written it.

The threshold is process start, not "the last 60 seconds". Quitting and
relaunching DevDeck within a minute of a conversation would otherwise mark
every pane's own transcript as foreign.

The signal is a strong inference, not proof (e.g. a sync tool touching the
file). So it is labelled as one, and it only ever **blocks** an automatic
action. It never triggers one:

- **Rule 1 (`exact`):** if the bound transcript is written-since-launch, hold
  with reason `in-use-elsewhere`. The card names the conversation and says
  `~ written to since DevDeck started — it may be open in another terminal`, with
  **Continue anyway** (resume by id) and **Start fresh**.
- **Rule 2 (`sole-claimant`):** if the newest unclaimed transcript is
  written-since-launch, hold with reason `in-use-elsewhere` and list the
  unclaimed transcripts. Do **not** fall through to the next-newest. The
  notice would then say "most recent" about something that isn't, and the
  pane's own conversation is as likely to be the one now open elsewhere.
- **Card candidates:** such a row carries the same `~` marker. Choosing it
  first asks `It may be open in another terminal. Continue here anyway?`, which
  matches the competitor's "continuing asks first".

Main computes it, as `TranscriptInfo.writtenSinceLaunch`, against a start time
captured when `transcripts.ts` loads. The renderer never compares clocks.

**"No DevDeck pane claims it" has to include this run's resumes.** Pane A
might resume a conversation by inference or by the user's pick, with no hooks
installed and so no persisted entry. Its transcript is then written-since-launch
and unbound, and pane B would wrongly call it "another terminal". The renderer
keeps an in-memory `resumedThisRun: Record<termId, sessionId>` in the store,
set wherever a pane spawns a resume-by-id. When building `panesInCwd`, the
claim for a pane is its persisted entry, or else its in-run resume. This is not
written to `agent-sessions.json`: a pick or an inference is still not a hook's
exact match, and the persisted store's "never upgrades a guess" rule stands.

### A3. Rows say what the conversation was, not only how it ended

Verified on this machine (2026-10-13): Claude Code appends an
`{"type":"ai-title","aiTitle":"…"}` record and a `last-prompt` record to the
transcript, and re-appends the title near the end as the conversation grows.
In every large transcript checked, the last `ai-title` was within the final 30
lines. Every record also carries `gitBranch`. Both are therefore inside the
existing 64KB tail, and no head-read is needed.

`ExchangePreview` gains `title` (the last `aiTitle` in the tail, `""` if none)
and `branch` (the last non-empty `gitBranch`, `""` if none). A candidate row
reads:

```
Resume conversation on devdeck open          ← title; lastPrompt when there is no title
4m ago · 12+ messages · feat/resume           ← branch omitted when ""
```

`ai-title` is an undocumented record type. Its absence must degrade to
today's row (last prompt as the label), never to an empty one. Ship a test for
exactly that.

The same title is what the 0.15.0 Mission tile calls "the conversation's own
first prompt". Use `title` there with the same fallback.

### Failure modes added

| Condition | Behaviour |
|---|---|
| Bound transcript written since launch | Hold, `in-use-elsewhere`, named, `~`-marked; Continue anyway / Start fresh. |
| Newest unclaimed transcript written since launch | Hold `in-use-elsewhere`, candidates listed with the marker on that row. |
| Transcript has no `ai-title` record | Row labelled by `lastPrompt`, as before the amendment. |
| Conversation open in another DevDeck pane | Listed after candidates as `Open in another pane` → Go to it. Never spawned. |

### Testing and files added

`resumePlan` tests gain the claimed list, a busy own conversation, a busy
newest conversation, and a busy conversation that another pane claims (which
should be ignored). `transcripts` tests gain title/branch extraction, the
no-`ai-title` fallback, and `writtenSinceLaunch` against a scratch home.
`run-app` gains three flows: titled rows, the claimed row jumping without
spawning, and an external `claude --resume` blocking auto-resume. That last one
includes the negative check that a quick quit and relaunch does **not** trip
it. `src/renderer/src/store.ts` joins the changed files (`resumedThisRun`).

### Considered and declined

- **Combine N sessions into a new chat.** This is context synthesis with a
  token budget, not resume. It's the everything-app drift the 0.15.0 "not in
  this release" list guards against.
- **Rows for Codex / Gemini / other CLIs.** Excluded because none has a
  resume-by-id that works on this machine (see *The preset model*).
- **Machine scope, agent-team grouping, live pid/host badges.** These need
  data sources DevDeck doesn't have, and a pid badge would state as fact what
  A2 can only infer.

## Deferred

**A project-scoped "Resume a conversation…" entry in Ctrl+K.** It reuses the
candidate-row component and `transcripts.list` / `preview` across the active
project's cwds, with A1's "Go to it" for open ones. That gives the user the
competitor's browser without a new panel. Do it once the card has shipped and
proved the row is legible. `CommandPalette.tsx` already lists live sessions
(`:290`), so this is an extra section rather than a new surface.

**Workspace-level "where you left off"** — surfacing git position, branch and
`HANDOFF.md` in the app on open. Different data, different surface, no overlap
with the pty layer. Gets its own spec; `.claude/resume.sh` already computes most
of it.
