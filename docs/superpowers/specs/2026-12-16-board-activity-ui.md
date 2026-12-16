# Task board: auto-start control and activity strip, UI spec

Status: design, for Task 4 · 2026-12-16 · parent: `2026-12-16-board-autostart-progress-design.md` §5.1, §5.3, §7

Surface: the **desktop renderer** only (`TaskBoard.tsx`, the Task board rules in
`styles.css`). The phone client (`CLIENT_HTML` in `src/main/server.ts`) has no
board and gets nothing.

**No new token, no new icon, no new glyph, no new status-dot form, no motion.**
Every colour below is an existing theme token, every size an existing `--fs-*`
token or a px value already on the board's own scale, and every mark an existing
`Icon` name.

Skins: DESIGN.md now ships **3 themes (Slate, Sumi, Washi) × 2 styles (Modern
Pro, Wabi-sabi) = 6 skins**, not 84 (cut on 2026-09-04). Nothing in this spec
uses radius, elevation or a style-specific idiom, so the style axis cannot change
it. Contrast figures are measured on the card surface, `--panel`, which equals
`--bg-2` in all three themes.

## 1. What this must never do

- Say an agent is doing something it is not. In particular, call a long-running
  test "thinking" (§4.4), or keep printing a live verb under an agent that is
  waiting on you (§4.5).
- Render an absent summary as zero. "We could not match a transcript", "nothing
  has happened yet" and "0 files" are three different lines (§4.2, §4.3).
- Spend the accent. Nothing on the strip is an act and no agent on it is blocked
  by it; the status dot's existing `attention` form already spends the accent for
  the one state that is.
- Show prose, a path, or command arguments. The strip renders `lastAction`
  exactly as the shared summarizer produced it, as a React text node, with one
  remap (§4.4). It never builds a label from anything else.

## 2. The control row

A slim row at the top of the board, above the four columns. It replaces the
worktree checkbox in the Todo column's add form.

```
 [x] Start agents when moved to Doing     [ ] Give the agent its own worktree
┌ Todo ───────┐┌ Doing ──────┐┌ Review ─────┐┌ Done ───────┐
```

| Element | Binding | Copy |
| --- | --- | --- |
| Checkbox 1 | `boardPrefs[projectId].autoStart` via `setBoardPref` (default off) | `Start agents when moved to Doing` |
| Checkbox 1 `data-tip` | | `Moving a card that has never run into Doing dispatches it, with the same agent and confirmations as Dispatch. A card that already ran only moves. Saved for this project.` |
| Checkbox 2 | `boardPrefs[projectId].worktree` via `setBoardPref` (default off) | `Give the agent its own worktree` (unchanged) |
| Checkbox 2 `data-tip` | | `Each dispatch creates a git worktree in a sibling folder and runs the agent there. Saved for this project.` |
| Hint, only when autoStart is on **and** there is no AI-mode preset | | `No AI agent preset, so cards dropped in Doing stay in Todo. Add one in Settings.` |

Both are native checkboxes, not a new switch component. The system has no toggle
grammar (DESIGN.md, active-state grammar, "a gap in both"), and inventing one for
a single board preference would be the first instance of a vocabulary nobody can
look up. The checkmark is the state's form; the label does not change colour when
checked.

The hint exists because, with the switch on and no preset, a drop is refused and
the card does not move. That is the specified behaviour; the hint makes it
predictable instead of looking like a dead drop target.

Layout and tokens:

- `.board` becomes `display: flex; flex-direction: column; gap: 8px`.
  `.board-cols` takes `flex: 1; min-height: 0` instead of `height: 100%`.
- `.board-controls`: `display: flex; align-items: center; flex-wrap: wrap;
  column-gap: 16px; row-gap: 4px; padding: 0 4px`. The 4px matches
  `.board-col-head`'s inset, so the first label lines up with the column labels
  under it.
- Each label is `.board-pref` (the old `.board-wt`, renamed and moved):
  `display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm);
  color: var(--muted)`; input `accent-color: var(--accent)` (existing precedent,
  Tier 3: a control you can act on).
- The hint: `font-size: var(--fs-sm); color: var(--muted)`, after checkbox 1.
- `.board-add-foot` keeps only `Add`: `justify-content: flex-end`.

At the 900px minimum window width the row is ~868px wide and both labels fit on
one line (~410px). With the hint it may wrap to a second line, which the
`flex-wrap` allows.

## 3. Moving a card: what each control says it will do

`‹` and `›` call `moveOrStart`, the same helper as a drop. Their tips name the
outcome, because with the switch on the same button does two different things:

| Card | `›` tip |
| --- | --- |
| Todo, no `dispatchedAt`, autoStart on | `Move to Doing and start the agent` |
| Todo, has `dispatchedAt`, autoStart on | `Move to Doing. It already ran, so no agent starts.` |
| anything else | `Move forward` (unchanged) |

`‹` keeps `Move back`.

## 4. Card states

Card order, top to bottom: **title → activity strip → notes → foot**. The strip
goes above the notes: activity is the reason to glance at a running card, and
an opened notes body (up to 160px) must not push it out of sight.

The strip is shown on any card with a `dispatchedAt`, by column:

| Column | Shows |
| --- | --- |
| Todo, no `dispatchedAt` | nothing (or the Starting state, §4.1) |
| Doing | the **now** line and the **tally** line (§4.4–§4.6) |
| Review, Done, or Todo with a `dispatchedAt` (moved back) | the **tally** line only (§4.7) |

### 4.1 Starting

While `startingCards[cardId]` is set (switch on, card dropped in Doing, dispatch
in progress, including any confirmation dialog it opens). The card stays in Todo.

- The `CardDispatch` split button is replaced, in place, by the word
  `Starting…` (one U+2026 character, not three dots): `font-size: var(--fs-sm);
  color: var(--muted)`. Withdrawing the accent fill is part of the form: the
  fill means "the act", and the act is underway.
- The card is not draggable, has `aria-busy="true"`, and the word is in an
  `aria-live="polite"` span.
- `‹`, `›` and `×` are `aria-disabled` (not `disabled`, which would hide the tip; DESIGN.md, Disabled controls), each with `data-tip` `Unavailable while the agent starts`.
- The `aria-live` span is always mounted on a Todo card and the word is swapped into it, so it is announced (amended in review).
- No spinner, no pulse, no dimming of the card. A static word is the state.
- On success the card leaves Todo for Doing (dispatch moves it). On cancel or
  refusal it returns to its normal Todo form; any refusal message is the one
  dispatch already shows.

### 4.2 Doing, no summary (`activity` is undefined)

One line where the now line would be, `font-size: var(--fs-sm); color: var(--faint)`
(4.63 / 4.60 / 4.64 on `--panel`), no mark, no tally:

| Case | Copy | `data-tip` |
| --- | --- | --- |
| No `dispatchedAt` (moved here by hand, switch off) | `No agent started` | none |
| Agent preset is not Claude Code (`!isClaudeCommand(preset.command)`, preset from `agentId`) | `Activity is shown for Claude Code agents only` | none |
| Dispatched preset no longer exists (no command to judge) | `Activity unavailable: this card's agent is no longer known` | none |
| Claude Code agent, summary not resolved, agent working | `No transcript matched yet` | `DevDeck shows activity once it can match this card to exactly one Claude Code transcript. It does not guess between two sessions that started in the same folder.` |
| Claude Code agent, summary not resolved, agent not working | `No transcript matched` | same tip |

"Yet" is true while the agent works: in the first seconds after dispatch, and
for a match that may still arrive later. Once the agent is not working, the line
drops "yet" (amended in review), because nothing new is being written for a
match to come from.

### 4.3 Doing, summary with no tool calls

`edits + commands + reads === 0` and `lastAction === ""`: the now line reads
`No tool calls yet` in `--muted`, no mark. The tally line shows as normal
(`0 files edited  0 commands  <1m`); zeros are true here, because a summary exists.

The thinking rule (§4.4) must not fire while `updatedAt === 0`.

### 4.4 Doing, agent working: the now line

Applies when the card's derived status (`useKeyStatus`, the same value the dot
paints) is `working`.

```
 [mark] text…                         (one line, ellipsis)
```

**Phase marks.** An `Icon` at size 11, `aria-hidden`, `flex: none`,
`color: var(--muted)`. The mark repeats the verb at the start of the text, so it
is a scanning aid and never the only carrier of the phase:

| Phase | Mark (`Icon` name) | Display verb |
| --- | --- | --- |
| `reading` | `bookOpen` | from `lastAction` (`Reading`, `Searching`) |
| `editing` | `pencil` | from `lastAction` (`Editing`) |
| `running` | `terminal` | from `lastAction` (`Running`) |
| `testing` | `activity` | `Checking` (remap below) |
| `thinking` | `more` | `Thinking` |

These are not status-dot forms and do not add one. The dot keeps its five forms
and still says *whether* the agent is busy; the mark says *what kind* of work,
which is the chip-glyph role in DESIGN.md's Mission tile vocabulary, at the
same 11px the board's chevrons already use. `check` and `close` are reserved for
the check result (§4.6) and are not used as phase marks.

**Text.** `lastAction` as given, with one remap:

- Phase `testing` and `lastAction` starts with `Running ` → replace that word
  with `Checking`: `Running npm test` → `Checking npm test`, `Running tsc` →
  `Checking tsc`. `testing` covers builds too, and "testing tsc" is untrue.
- `lastAction === ""` → the display verb alone (`Reading`, `Editing`,
  `Running`, `Checking`).

**The thinking rule.** Let `quiet = now − updatedAt`, evaluated on the board's
existing 1 s tick.

| Condition | Now line |
| --- | --- |
| `quiet ≤ 20 s` | phase mark + text |
| `quiet > 20 s`, the last tool call has returned | `more` + `Thinking · 35s` (`relTime(now, updatedAt)`) |
| `quiet > 20 s`, a tool call is still in flight, **or that is not known** | phase mark + text + ` · 35s` |

The third row is the honest case and the reason for a controller decision (§8.1).
A test suite that runs for two minutes produces no transcript entry until it
returns, so `updatedAt` alone cannot tell a running command from a thinking
agent. "Checking npm test · 1m" is true either way; "Thinking · 1m" is not.

Tip on the now line: `No tool call for 35s. Last action: Checking npm test.`
when `quiet > 20 s`; otherwise none (the full tip is on the strip, §4.8).

Tokens: `.board-activity-now { display: flex; align-items: center; gap: 4px;
min-width: 0; font-size: var(--fs-sm); line-height: var(--lh-tight);
color: var(--text) }`; the text span `min-width: 0; overflow: hidden;
text-overflow: ellipsis; white-space: nowrap`; the ` · 35s` suffix is a separate
`flex: none` span in `--muted`, so the ellipsis eats the action and never the
duration.

### 4.5 Doing, agent not working

When the derived status is not `working`, no verb may read as current.

| Derived status | Now line |
| --- | --- |
| `attention` | `StatusFlag` word `needs you`, then `Last: <text>` |
| `waiting` | `StatusFlag` word `waiting for you`, then `Last: <text>` |
| `idle`, `not-running`, or no status | `Last: <text>` |

- No phase mark: the mark means "doing this now".
- `<text>` is the §4.4 text (with the `Checking` remap). If there is none, the
  `Last:` part is omitted; if counts are all zero, the line is `No tool calls yet`
  after any flag.
- The flag reuses the `StatusFlag` component and `.ov-flag` (`--text`, 600,
  `--fs-micro`, `flex: none`) unchanged. It is the same word Overview's heads use,
  for the same reason: the board is a surface you watch several agents on, and
  without it a waiting agent's card shows a stale verb and a 6px mark. It adds no
  accent; the dot's `attention` form remains the one accent spend.
- `Last: <text>` in `--muted`, same truncation as §4.4.

### 4.6 The tally line

Shown under the now line in Doing, and alone in Review, Done and Todo-with-history.
Segments in this order, each `white-space: nowrap`, wrapping between segments:

| Segment | Copy | Ink |
| --- | --- | --- |
| Partial marker | `at least` | `--muted` |
| Files | `<n> file edited` / `<n> files edited` (from `files`) | number `--text`, words `--muted` |
| Commands | `<n> command` / `<n> commands` (from `commands`) | number `--text`, words `--muted` |
| Check, `passed` | `check` icon (10px) + `check passed` | `--ok-ink` |
| Check, `failed` | `close` icon (10px) + `check failed` | `--danger-ink` |
| Check, `null` in Doing | omitted (one may still run) | |
| Check, `null` in Review / Done / Todo | `no check run` | `--faint` |
| Elapsed | see below | `--muted` |

**No separator glyphs.** Segments are separated by `column-gap: 8px`. At the
minimum card width the line wraps (below), and a `·` would land at the start or
end of a line. The words already delimit the numbers.

**Passed and failed** are told apart by the word, by the glyph (tick against
cross), and only then by ink. The inks are semantic, never the accent, and clear
the text floor on the card: `--ok-ink` 9.23 / 5.43 / 4.61, `--danger-ink`
6.35 / 4.63 / 4.66 (Slate / Sumi / Washi, on `--panel`). Same weight for both: a
failed check mid-run is routine for an agent that then fixes it, and is a fact,
not an alarm. "Check" rather than "test" because the result comes from a test
**or build** command (`isCheckCommand`).

**Partial** (`partial: true`): the `at least` segment leads, and the files and
commands segments take the attribution marker's form, a 1px dashed rule:
`text-decoration: underline dashed 1px var(--border-strong);
text-underline-offset: 2px`. The word carries it; the rule is the
non-colour reinforcement DESIGN.md already uses for a qualified figure.
Elapsed and check are exact and take neither.

**Elapsed** (a new pure helper; minute resolution so it does not tick every
second): `< 60 s` → `<1m`; `< 60 m` → `14m`; otherwise `1h 20m`. Always
labelled, because a bare `33m` next to counts could mean "ago" or "left"
(amended in review, 2026-12-16):

- Doing: `running <elapsed>` from `now − dispatchedAt`. Tip: `Dispatched 14m ago`.
- Review / Done / Todo: `took <elapsed>` from `updatedAt − dispatchedAt`, the
  span from dispatch to the agent's last recorded action. Omitted when
  `updatedAt ≤ dispatchedAt`.
  Tip: `From dispatch to the agent's last recorded action`. Not `endedAt`, which
  is when the card was dragged to Done and includes time spent in review.

Tokens: `.board-activity-tally { display: flex; flex-wrap: wrap;
column-gap: 8px; row-gap: 2px; font-size: var(--fs-micro);
font-variant-numeric: tabular-nums; color: var(--muted) }`; each segment
`display: inline-flex; align-items: center; gap: 3px; white-space: nowrap`.
UI sans, not mono: these are words with numbers in them, not a value column.

### 4.7 Review, Done, Todo with history

The tally line alone (§4.6), with `no check run` when `lastCheck` is null. No
now line: the agent's current verb is not this card's subject any more. Counts
can still change while a session stays live; they are not labelled "final".

`activity` undefined in these columns → **nothing**, the card exactly as today.
A card dispatched before this feature shipped has no summary and never will, and
a line saying so on every old card would be noise. Absence of a tally makes no
claim; it is not rendered as zero.

### 4.8 The strip's tip and accessibility

One `data-tip` on the strip container, built from the summary only:

```
Checking npm test
4 files edited (11 edits) · 12 commands · 30 reads
Last check passed
Updated 3s ago
Counts are a floor: the transcript was too large to read in full after a restart.
```

Line 1 is the §4.4/§4.5 text; line 3 is `Last check passed`, `Last check failed`
or `No test or build has finished`; line 5 only when `partial`. `Updated` uses
`relTime`.

- Icons are `aria-hidden`; every fact is also text.
- The strip is **not** `aria-live`: a dozen cards updating every 2 s would talk
  over the user. `Starting…` is the only live region (§4.1).
- Container: `.board-activity { display: flex; flex-direction: column; gap: 4px;
  min-width: 0 }`.

## 5. The minimum card width

At the 900px minimum window: `(900 − 32 board padding − 36 column gaps) / 4` =
208px per column; less 18px column padding and border = 190px card; less 22px
card padding and border = **168px of content**.

```
┌──────────────────────────────┐
│ Fix the flaky watcher test   │  title, --fs-body
│ ✎ Editing boardActivity.t…   │  now line, --fs-sm, ellipsis
│ 4 files edited  12 commands  │  tally, --fs-micro, wraps by segment
│ ✓ check passed  14m          │
│ ▸ Notes                      │
│ ● $0.42  Jump  ‹  ›        × │  foot, unchanged
└──────────────────────────────┘

┌──────────────────────────────┐
│ Fix the flaky watcher test   │
│ waiting for you  Last: Chec… │  flag never shrinks; Last: truncates
│ at least 4 files edited      │  dashed rule under the counts
│ 12 commands  ✕ check failed  │
│ 1h 20m                       │
│ ◇ $1.10  Jump  ‹  ›        × │
└──────────────────────────────┘
```

The glyphs in these sketches stand in for `Icon` marks and the status dot; no
Unicode glyph ships in chrome.

At 168px the now line fits about 24 characters of `--fs-sm` after the mark, and
the tally about 30 of `--fs-micro` per line. The tally is two lines normally and
three when partial. At the board's common width (1400px+, ~290px content) both
fit on one line each. Nothing here sets a width; it all follows the column.

## 6. Exact copy

| Where | String |
| --- | --- |
| Control | `Start agents when moved to Doing` |
| Control | `Give the agent its own worktree` |
| Control tip | `Moving a card that has never run into Doing dispatches it, with the same agent and confirmations as Dispatch. A card that already ran only moves. Saved for this project.` |
| Control tip | `Each dispatch creates a git worktree in a sibling folder and runs the agent there. Saved for this project.` |
| Hint | `No AI agent preset, so cards dropped in Doing stay in Todo. Add one in Settings.` |
| `›` tip | `Move to Doing and start the agent` |
| `›` tip | `Move to Doing. It already ran, so no agent starts.` |
| Starting | `Starting…` |
| Starting, disabled tip | `Unavailable while the agent starts` |
| No summary | `No agent started` |
| No summary | `Activity is shown for Claude Code agents only` |
| No summary | `Activity unavailable: this card's agent is no longer known` |
| No summary | `No transcript matched yet` (agent working) / `No transcript matched` (otherwise) |
| No summary tip | `DevDeck shows activity once it can match this card to exactly one Claude Code transcript. It does not guess between two sessions that started in the same folder.` |
| Empty summary | `No tool calls yet` |
| Testing verb | `Checking` (replaces a leading `Running`) |
| Thinking | `Thinking · <relTime>` |
| Stale suffix | ` · <relTime>` |
| Stale tip | `No tool call for <relTime>. Last action: <text>.` |
| Not working | `Last: <text>` |
| Flags (existing) | `needs you`, `waiting for you` |
| Tally | `at least`, `<n> file edited`, `<n> files edited`, `<n> command`, `<n> commands` |
| Tally | `check passed`, `check failed`, `no check run` |
| Elapsed | `running <elapsed>` (Doing), `took <elapsed>` (Review / Done / Todo); `<elapsed>` is `<1m`, `<m>m`, `<h>h <m>m` |
| Elapsed tip | `Dispatched <elapsed> ago` / `From dispatch to the agent's last recorded action` |
| Strip tip | `<n> files edited (<n> edits) · <n> commands · <n> reads`, `Last check passed`, `Last check failed`, `No test or build has finished`, `Updated <relTime> ago`, `Counts are a floor: the transcript was too large to read in full after a restart.` |

`relTime` returns `now` under 5 s; `Updated now ago` is wrong, so that line
reads `Updated just now` in that case.

## 7. For the implementer

- The headline, tally segments and elapsed format are pure functions in
  `board.ts` (status, summary, column, `now`, `dispatchedAt` in; strings and
  segment kinds out), unit-tested in node. Every row of §4.2–§4.7 is a test case,
  including `updatedAt === 0`, the `Running` → `Checking` remap, `partial`, and
  singular/plural.
- Read `activity` off the card object already in `boardTasks`; select no new
  derived slice (memory: zustand-getsnapshot-trap). The existing 1 s tick
  re-evaluates the thinking rule and elapsed; add no interval.
- Verify with `run-app` in all 6 skins at the 900px window: a Doing card in
  each of §4.2–§4.6, one partial card, and one Starting card. Drag cannot be
  driven over CDP; use `›` with the switch on for Starting.

## 8. Decisions for the controller

1. **Is a tool call in flight?** `ActivitySummary` has no field for it, so the
   UI cannot tell a long test from thinking. Recommended: add `inFlight: boolean`
   (`pending.size > 0` in the summarizer). Until it exists, implement §4.4's third
   row only: the strip never says `Thinking`, and a quiet card shows its last
   action plus ` · 35s`. That loses the word, never the truth.
2. **Silent dispatch failure.** *Resolved:* `failedStarts` is set at dispatch's
   silent returns (failed worktree, no session) and when an auto-start throws.
   It is not set for a cancel or the no-preset refusal, and it is cleared by
   the next move or dispatch. Original note: `dispatchBoardTask` returns `false` for a failed
   worktree or a missing terminal with no message; with the switch on, the card
   just stops saying `Starting…` and stays in Todo. Recommended: the store records
   the failure and the card shows `Couldn't start the agent. Use Dispatch to try
   again.` in `--muted` until its next move or dispatch. Not designed further,
   because the store API does not carry it.

## 9. Deliberately not designed

- **A drop-zone hint on Doing while dragging** ("drop to start"). HTML5 drag
  cannot be verified over CDP, and the control row plus the `›` tip already state
  the rule.
- **A step bar** ("3 of 7"). Out of scope in the parent spec: no checklist exists
  in the transcript.
- **Activity on Mission, Overview or the deck.** The parent spec scopes it to the
  board. If it spreads, the phase marks here are the vocabulary to reuse.
- **A toggle component.** See §2; the system's toggle gap is DESIGN.md's to close,
  not this feature's.
- **Motion of any kind.** Every state above is a static word or mark, so
  `prefers-reduced-motion` changes nothing on the strip.
- **The phone client.** It has no board.
