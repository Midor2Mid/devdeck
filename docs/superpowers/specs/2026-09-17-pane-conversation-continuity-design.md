# A pane comes back to its own conversation

**Status:** designed 2026-09-17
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

`claude --resume <uuid>` against an id that no longer exists fails fast. If the
pty for an `exact` spawn exits **non-zero within 10s**, the entry is dropped and
the pane falls back to the card, with copy saying the conversation is gone. A
cold start is never substituted silently.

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

**Inferred** (rule 2) — resumes, and says so, in the existing `.term-starting`
slot: `~ resumed the most recent conversation here`. Carries the tilde and the
1px **dashed** rule that already mean *this value is qualified*, set in
`--muted`, never accent — the form survives a theme that flattens muted toward
text. Clears on the pane's first byte like any other start notice. The guess is
never invisible.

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

## Deferred

**Workspace-level "where you left off"** — surfacing git position, branch and
`HANDOFF.md` in the app on open. Different data, different surface, no overlap
with the pty layer. Gets its own spec; `.claude/resume.sh` already computes most
of it.
