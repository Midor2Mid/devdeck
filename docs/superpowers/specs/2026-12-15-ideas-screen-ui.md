# Ideas screen — UI spec

Status: design, for Task 10 · 2026-12-15 · parent: `2026-12-15-ideas-report-design.md` §5.3–5.4

Surface: the **desktop renderer** only. The phone client (`CLIENT_HTML`) gets
nothing. Every colour, size and space below is an existing token. **No new
token.** One new icon (`shield`, §9) and one new IPC read (`ideas.decisions()`, §10).

## 1. What the screen must never do

- Look idle when a run failed, or look complete when it was partial (anti-goal, parent §3).
- Spend the accent on anything but the one act a state is for. No agent here is
  blocked on the user, so most frames spend **no** Tier-1 fill (§8).
- Render agent text as anything but plain text (`white-space: pre-wrap`, React
  text nodes; never `dangerouslySetInnerHTML`, never markdown).
- Claim to know what it doesn't: an older report did not store the brief's
  observations, a stage before the current one is not known to have
  succeeded, and a missing ruling is not a `stretches`.

## 2. Entry point

**More menu row.** In `ToolCluster`'s overflow, directly under `AI usage`:

| Condition | Row label |
| --- | --- |
| default | `Ideas` |
| `status.running` | `Ideas — generating` |
| `status.unreadReportId` set | `Ideas — new report` |

Click: `setIdeasOpen(true)` (new store flag `ideasOpen`; `track` gets the
`modal.open:ideas` id automatically per `usageEvents.ts`).

**Badge on the More button**, only while `unreadReportId` is set: the word
`NEW` inside the button, after the glyph — the **bare-uppercase
classification tier**, not a count, not a dot, not accent.

```
 deck-tools:  [⌘]  [⚙]  [⋯ NEW]
```

- `.deck-tool-new`: `--fs-label`, weight 600, `letter-spacing: var(--ls-label)`, uppercase,
  `color: var(--muted)`, `margin-left: var(--sp-xs)`. `--muted`, not `--faint`,
  for the reason `.sb-worktree` already documents (`--faint` on the deck bar's
  `--bg-2` is 4.25:1). This is the departure's **second** use; Task 10 adds one
  line to DESIGN.md's Badge tiers saying so.
- Tip: `More — a new Ideas report is ready`. `aria-label`: `More, new Ideas report`
  (permanent `More` otherwise). No motion. Gone the moment the report is marked read.
- Not accent: a report is a fact, not an agent blocked on you. Not a dot: dots are session status.

## 3. The modal

`Modal` with `className="ideas-modal"`: `width: 640px; max-width: 92vw`
(the `.usage-modal` precedent; at the 900px minimum window 640 fits, and
`max-height: 88vh` = 528px at the 600px minimum height, so `.modal-body` scrolls).

```
┌ Ideas ───────────────────────── [Latest · Dec 16, 09:14 · 3 ideas ▾] [×] ┐
├──────────────────────────────────────────────────────────────────────────┤
│ Last run Dec 16, 09:14 · 6 agents · 4m · 182k tokens · Sonnet [Generate now]│  ← status line
│ ▌(notice bar, when the report is partial / failed / stopped)             │
│ SHORTLIST                                                                │
│ ┌ card 1 ┐ ┌ card 2 ┐ …                                                  │
│ SAVED FOR LATER (2)                                                      │
│ ▸ Considered and dropped (7)                                             │
│ ▸ Run details                                                            │
└──────────────────────────────────────────────────────────────────────────┘
```

**Head** (`.modal-head`, title + controls, divider): title `Ideas`; then the
past-reports picker (§7) and the close `×` (`IconButton`, `close`, tip `Close`).

**Body** (`.modal-body .ideas-body`): flex column, `gap: var(--sp-lg)`.
Section titles reuse `.usage-section-title` (`--fs-label`, 600, `--ls-label`,
uppercase, `--muted`). Copy: `SHORTLIST`, `SAVED FOR LATER (n)`.

**On open:** load `status`, `list`, `decisions`, and the selected report
(default `latestReportId`). If the shown report is `unreadReportId`, call
`markRead` once it has rendered. Subscribe to `onChanged`; when `running` flips
to false, refetch `list` and, if `latestReportId` changed and the user hadn't
picked an older report, switch to the new one.

## 4. The status line

`.ideas-status`: flex row, `align-items: baseline`, `gap: var(--sp-md)`;
text `--fs-sm`, `--muted`, `font-variant-numeric: tabular-nums`; button last
(`margin-left: auto`).

| Situation | Text | Control |
| --- | --- | --- |
| latest report shown | `Last run {when} · {n} agents · {dur} · {tok} tokens · {Model}` | `Generate now` |
| older report shown | `Report from {when} · {n} agents · {dur} · {tok} tokens · {Model}` | `Generate now` |
| a stage has no token count | `… · at least {tok} tokens · …` | |
| a stage has no token count and the total is 0 | `… · token count unavailable · …` | |
| running | `Generating ideas…` (+ stage list below, §5) | `Cancel run` |
| cancelling | `Cancelling…` | `Cancel run`, `aria-disabled`, tip `Already cancelling` |
| claude still being looked up, no reports | `Checking for Claude Code…` | `Generate now` (allowed: main resolves it) |

Formats: `{when}` = `Today, 09:14` / `Dec 16, 09:14` (`toLocaleString`,
short month, 2-digit 24h). `{n} agents` = stages other than `gather`/`leak`
whose status isn't `skipped`. `{dur}` = `45s` / `4m` / `1h 5m`. `{tok}` =
`940` / `1.2k` / `182k`. `{Model}` = `Sonnet` / `Opus` / `Haiku`.
No `~`: token counts are receipts, and `~` is reserved for attributions.

`Generate now` is a ghost `button` (`--bg-2`, `--border`, `--text`), tip
`Start a run now. It uses up to 8 Claude sessions on your own plan.` — except
in the never-run state, where it is the frame's one `button.accent` (§8).
Disabled reasons use `aria-disabled` + tip, per DESIGN.md *Disabled controls*:

| `status.claude` | `Generate now` |
| --- | --- |
| `"found"` | enabled |
| `"unknown"` | **enabled** — main resolves claude when the run starts, and answers `claude-missing` if it isn't there |
| `"missing"` | `aria-disabled`, tip `Needs Claude Code — claude was not found on your PATH`; a click does nothing but keep the tip (§6 B carries the explanation) |
| `"unsupported"` | `aria-disabled`, tip `Needs the native Claude Code build — DevDeck couldn't start your npm install of claude` (§6 B) |

While `running`, `Generate now` is replaced by `Cancel run`, so it is never shown disabled for that reason.

**Outcomes the line must report** (renderer keeps `lastAttempt` and the
`latestReportId` it saw at start; the line shows the sentence until the next
status change, `--text`, no toast — it is the answer to the click):

`generate()` returns `{ ok: true } | { ok: false, reason: "claude-missing" | "running" | "locked" }`
(today's preload still returns `boolean`; Task 10 builds against this shape — backend change).

| `generate()` / end of run | Sentence |
| --- | --- |
| `reason: "claude-missing"` | → §6 B with its *after-a-click* sentence |
| `reason: "running"` | `A run is already going.` (the status flips to running on the next `onChanged`) |
| `reason: "locked"` | `Couldn't start: another DevDeck window is already generating ideas.` |
| any other / unexpected answer | `Couldn't start a run.` |
| run ended, user cancelled | `Cancelled. No report was made.` |
| run ended, no new report, `claude` now `missing` | → §6 B with its *after-a-click* sentence |
| run ended, no new report, claude found | `The run stopped without writing a report. DevDeck logged the error name only, so there is nothing more to show.` |

## 5. Running: stage progress

Shown under the status line while `running`, above the (still readable)
previously shown report. `.ideas-stages`: `ol`, no bullets, `--fs-sm`,
row `gap: var(--sp-xs)`, `padding-left: var(--sp-md)`.

```
  Reading local usage and crash data
  Writing the anonymised usage brief
  Writing the anonymised conversations brief
  Removing private names from the briefs  now
  Proposing ideas (4 lenses, 2 at a time)
  Reviewing and ranking
  Checking fit with DevDeck
```

| Row | Form |
| --- | --- |
| before the current stage | `--muted`, no glyph — **not a check**: status names only the current stage, so an earlier one may have failed or been skipped; the report will say |
| current | `--text`, weight 600, word `now` after it in `--faint`. No stripe: DESIGN.md reserves the left stripe for containers |
| after | `--faint` |

`propose-*` collapse into one row; `brief-conversations` keeps its row even
when conversations are off (we learn it was skipped from the report). No
spinner, no pulse: the word and weight are static and carry it under
`prefers-reduced-motion`. No elapsed timer (status carries no start time for an
auto run already in flight; not inventing one).

## 6. States of the selected report

Resolver, first match wins (pure function `ideasViewState(status, report, lastAttempt)`, unit-tested):

| # | State | Condition |
| --- | --- | --- |
| A | never run | no reports, not running, claude not `missing`/`unsupported` |
| B | no claude | `claude` is `missing` or `unsupported` and (no reports, or the last click ended without one) |
| C | stopped for privacy (legacy) | report has stage `leak` with status `failed` — only reports written before 2026-12-15 |
| D | signed out | `finalists.length === 0` and any stage note is `claude is not signed in` |
| E | failed | `finalists.length === 0` and some stage is `failed` or `timeout` |
| F | nothing made the shortlist | `finalists.length === 0`, no stage failed/timed out |
| G | partial | finalists > 0 and (`incomplete.length > 0` or a stage failed/timed out) |
| H | complete | otherwise |

States B–E replace the SHORTLIST section with a **notice bar** (`.notice-bar`,
DESIGN.md: `--bg-2`, 2px `--border-strong` left stripe, `Icon` in `--muted`,
sentence; **no action** in B–E — the status line's `Generate now` is the frame's
one way to run again, and a second copy in the bar would be two controls for one act.
Only G's bar has an action (§6 G), as `.notice-bar-action`.
Never `--danger`, never a fade. Headline sentence in `--text` weight 600, body in
`--text` regular, `--fs-sm`. `SAVED FOR LATER`, dropped and run details still render below.

**A · never run** — left-aligned, not centred:
- Heading (`--fs-title`, 600): `No ideas report yet`
- Body (`--fs-sm`, `--muted`, max-width 480px): `A run reads how you use
  DevDeck — and your recent prompts, if you allow it — then four agents propose
  features and two reviewers pick at most five. Nothing is built: accepting an
  idea only adds a card to your Task board.`
- Facts (`--fs-sm`, `--faint`): `Uses up to 8 Claude sessions on your own plan.`
- Auto line: enabled → `DevDeck also runs this by itself about once a day.`;
  disabled → `Automatic runs are off.` + `btn-min` `Settings` (opens Settings → Ideas).
- `Generate now` as `button.accent` — the frame's only fill.

**B · no claude** — icon `help`:
- No reports: `Claude Code was not found on your PATH.` / `Ideas runs use your
  own claude sign-in, so DevDeck can't generate a report without it. Once claude
  is on your PATH, restart DevDeck.` (restart: the lookup is cached for the app session.)
- After a click: `DevDeck looked for claude when you pressed Generate now and
  didn't find it on your PATH, so no report was made.` + the same second sentence.
- No action. Copy rule from *Command presence*: "not found on your PATH", never "not installed".
- `claude === "unsupported"` (final review I4): claude IS on PATH as an npm
  install (`.cmd`/`.ps1` shim) that main could not resolve to a shell-free
  `node <entry>` launch. Never say "not on your PATH" here. Headline: `claude is
  installed through npm, and DevDeck couldn't start it.` (after a click: `…
  couldn't start it when you pressed Generate now, so no report was made.`) /
  `DevDeck starts claude without a shell, and couldn't work out how to start
  this npm install that way. Install the native Claude Code build (run claude
  install in a terminal), then restart DevDeck.` A shim main CAN resolve is
  simply `found`.

**C · stopped for privacy** — **legacy.** Since 2026-12-15 (user decision after
a live run in which every run stopped on ordinary-word folder names) the leak
check redacts and continues: matched names become `[name]`, an observation
whose match cannot be cut out is dropped, and the leak stage is always `ok`.
New runs never reach C; it stays so reports already on disk still render.
The redaction is shown in *Run details* (§9): the leak row is labelled
`Removing private names from the briefs` and carries the note
`redacted {N} name(s), dropped {M} observation(s)` when anything was removed.
Icon `shield`. Reads as the check working, not as breakage:
- Headline: `Stopped before the brief was shared`
- Body: `The {section} section of the brief mentioned {names} DevDeck treats
  as private — a project, a folder under ~/.claude/projects, or your own name —
  so the run stopped there. The brief never reached the agents that propose
  ideas, and nothing went to web search.` `{section}`/`{names}` come from the leak
  stage's note (`usage`, `conversations`, `usage and conversations`).
  `{names}`: count 1 → `a name`; n > 1 → `{n} names`; note unparsable or no
  count → `names`. Section unparsable → `The brief mentioned …` (drop
  `{section} section of the`) and skip the conversations tip below.
- Second line (`--muted`): `Briefs aren't kept, so DevDeck can't show which name
  matched. A new run writes a new brief.` If `{section}` includes
  `conversations`, append: `If this keeps happening, turning off Include my
  agent conversations keeps your prompts out of the brief.`
- `~/.claude/projects` in `<code>` (mono). No action (run again from the status line).

**D · signed out** — icon `user`:
- Headline: `Claude Code isn't signed in`
- Body: `Ideas runs use your own claude sign-in, and claude reported that it isn't
  signed in. Run claude in a terminal and sign in, then press Generate now.`
- No action.

**E · failed** — icon `help`:
- Headline: `This run made no ideas`
- Body: each `incomplete[]` line as its own `<p>` (main writes them as complete,
  fixed sentences — e.g. `The usage brief failed (timed out), so no ideas were made.`).
- No action.

**F · nothing made the shortlist** — not a notice bar (nothing went wrong):
heading `No idea met the bar this time` (`--fs-title`), body `--muted`:
`Ideas need evidence from your usage, your conversations or a cited source,
and must fit DevDeck. Every idea in this run was dropped — the reasons are under
Considered and dropped.` If `dropped` is empty: `No proposer returned an idea
backed by evidence.`

**G · partial** — notice bar **above** the cards, icon `help`:
headline `This report is incomplete`, then each `incomplete[]` line. Action:
`Run details` (opens §9's disclosure and scrolls to it) — not Generate, because
the report is still useful. Cards render with their honest gaps (§7 rank/ruling).

**H · complete** — no notice bar.

## 7. The idea card

`.idea-card`: `background: var(--bg)` (the `.usage-card` precedent: a card on
the modal's `--bg-2`), `border: 1px solid var(--border-soft)`,
`border-radius: var(--radius)`, `padding: var(--sp-md) var(--sp-lg)`,
`box-shadow: var(--elev-1)`, column `gap: var(--sp-sm)`. Cards stack, `gap: var(--sp-md)`.

```
┌──────────────────────────────────────────────────────────────┐
│ 1  Restart the dev server after .env edits          [ FITS ] │
│    MEDIUM · FRICTION                                         │
│    You restart dev servers by hand after editing env files…  │  problem
│    Why: Seen across three projects in a week; small to try.  │
│    DevDeck: Belongs in the terminal-first loop.              │  ruling note
│    Evidence  Usage signals U3, U7 · From your conversations C2│
│    ▸ Proposal and risk                                       │
│    [Accept]  [Later]  [Dismiss]                              │
└──────────────────────────────────────────────────────────────┘
```

| Element | Spec |
| --- | --- |
| rank | `--font-mono`, `--fs-sm`, `--muted`, tabular, fixed 20px column. If the `review` stage isn't `ok`: the word `UNRANKED` (classification tier) and the column collapses |
| title | `--fs-body`, 600, `--text`, wraps |
| ruling pill | right of title, `flex: none` (§7.1) |
| class line | bare uppercase `--fs-micro`, 600, `--ls-label`, `--faint` (on `--bg`: 4.50+ in every theme). `SMALL`/`MEDIUM`/`LARGE` · `FRICTION`/`REPEATED WORK`/`MARKET`/`SUBTRACTION` — words, not `S/M/L` |
| problem | `--fs-sm`, `--text`, `pre-wrap` |
| why | `Why: ` in `--muted` + text in `--text`, `--fs-sm`. Hidden when `why === "not reviewed"` |
| ruling note | `DevDeck: ` in `--muted` + `rulingNote`, `--fs-sm`. Hidden when there is no ruling |
| evidence | §7.2 |
| proposal and risk | the `CardNotes` disclosure idiom (`.board-btn.board-notes-toggle`, `chevronRight/Down` at 11px): `Proposal and risk`; body = `.board-notes-body` styling, two paragraphs prefixed `Proposal: ` / `Risk: ` in `--muted` |
| actions | §7.3 |

### 7.1 Ruling pill

`.probe-tag` geometry (`--fs-label`, 600, 999px radius, `1px` border, `nowrap`).
The **word** carries it; the border style is the second channel; no hue.

| Ruling | Word | Form |
| --- | --- | --- |
| `fits` | `FITS` | solid `--border-strong` border, `--text` |
| `stretches` | `STRETCHES` | **dashed** `--border-strong` border, `--muted` (the "qualified" idiom) |
| no ruling (`direct` stage not `ok`) | `NO RULING` | no border, `--faint` — absence of a judgment, not a weak one |

`forbidden` never reaches a card (main moves it to dropped). Never `--ok` for
fits: `--ok` means success, and a fit judgment is not one. Tip on the pill:
`The product-direction reviewer's call on whether this fits DevDeck` /
`No ruling: the product-direction check didn't finish`.

### 7.2 Evidence

Since the final review (I6), a report keeps the brief's observations **as they
left the leak check** (`report.brief`: redacted, residual hits dropped, ids
kept). A cited `U3`/`C2` whose text is in the report gets its own row:
`Usage signal U3: ` / `From your conversations C2: ` in `--muted`, then the
observation text in `--text` (`.idea-line`, a React text node). An id whose
text is not in the report (a report written before this change) shows the
kind and the number as below, and says plainly that the detail is gone.

`Evidence` label (`--muted`) then runs separated by ` · `, `--fs-sm`:

| Evidence string | Renders |
| --- | --- |
| `/^U\d+$/` | grouped: `Usage signals U3, U7` |
| `/^C\d+$/` | grouped: `From your conversations C2` |
| `/^https?:\/\//` that parses as a URL | its own row: host in `--text` + path in `--muted`, `--font-mono`, ellipsis, full URL in `title`; then `btn-min` `Open` (→ `window.api.shell.open`, which allows only http/https) and `btn-min` `Copy` (label becomes `Copied` for 1.5s; text change, no motion) |
| anything else | plain text, no link |

Tip on the `U`/`C` groups: `Numbered observations from this run's anonymised
brief. This report didn't keep the brief, so only the numbers remain.` The ids are text, not
links — a link would promise a destination that doesn't exist. Market-lens
URLs are agent-chosen pages (the agent only searches and cannot open them): never auto-fetched, never previewed.

### 7.3 Actions and their feedback

Row: `gap: var(--sp-sm)`, wraps at narrow widths. Buttons are `.board-btn`
(ghost, `--muted` text, `--border`, hover `--text` + `--accent` border = Tier 3).
**None is a fill**: five Accept fills would be five Tier-1 spends for acts that
aren't blocking anything.

**Accept** — target project = first project whose name equals `devdeck`
(case-insensitive).
- Found: `addBoardTask(project.id, idea.title, notes)` **then**
  `decide("accepted")`. Card first, so a failed decision can't leave "accepted"
  with no card.
- Not found: an inline row replaces the actions —
  `No project is named devdeck. Add the card to:` [`<select>` of projects]
  [`Add card`] [`btn-min` `Cancel`].
- No projects at all: Accept is `aria-disabled`, tip `Add a project first —
  Accept puts a card on a project's Task board`.
- Notes, exactly (clipped to `MAX_NOTES_LENGTH`):
  ```
  Problem: {problem}

  Proposal: {proposal}

  Evidence: {evidence joined with ", "}      (report without a brief)
  Evidence:                                  (report with a brief)
  - Usage signal U3: {observation text}
  - From your conversations C2: {observation text}
  - {url or other item}

  From the Ideas report of {Dec 16, 09:14}.
  ```
- No title editing at Accept, and no copy promising it: the board can't rename
  a card either. The post-accept line (Decided, below) names the project and
  says dispatch sends only the title; nothing more is said about titles.

**Later** — `decide("later")`.

**Dismiss** — opens inline under the actions (no modal):
```
 [ Why not? (optional, short — shared with future runs)        ]
 Future runs read this, including the one that searches the web.
 Don't paste conversation, client or code text.
 [Dismiss idea]  Cancel
```
- `input`, `--bg-3` (input ground), `--radius`, `maxLength={500}` (main's `REASON_MAX`),
  autofocus; Enter submits, Esc cancels. Helper text `--fs-sm`, `--muted`.
- `Dismiss idea` is a `.board-btn`; `Cancel` a `btn-min`.

**Decided** — the card body collapses to one line (title stays):

| Decision | Line | Control |
| --- | --- | --- |
| accepted, this session | `check` icon + `Added to Tasks in {project}. Dispatching it sends only the title; the notes stay on the card.` | `btn-min` `Open Tasks` (activate project, `setView("tasks")`, close modal) |
| accepted, earlier | `check` + `Accepted {Dec 16}` | — (to undo, delete the card on the board; not offered here) |
| later | `Saved for later` | `btn-min` `Change` (reopens actions) |
| dismissed | `Dismissed` + ` — {reason}` in `--muted` if any | `btn-min` `Change` |

After `Change`, the actions row (and the project-pick row, if Accept opens it)
also carries a `btn-min` `Keep decision`, which collapses the card back to its
decided line without recording anything.

Idea ids are stable across runs (lens + title), so a card in a new report can
arrive already decided: the line then reads `You dismissed this on Dec 12` /
`You saved this for later on Dec 12` — the honest reason it is collapsed.

Failures, inline under the actions, `--text`, no toast:
- `decide` false: `Couldn't save that decision. Nothing changed.`
- card added, `decide` false: `Added the card to Tasks in {project}, but couldn't
  record the decision, so this idea still shows as open.`
While a call is in flight the three buttons are `aria-disabled` (tip `Saving…`).

## 8. Accent budget per frame

| Frame | Accent spend |
| --- | --- |
| A never run | `Generate now` fill (Tier 1, the frame's one act) |
| G partial | the notice bar's `Run details` action ink |
| B–F, H, running | none (the status line's `Generate now` is a ghost) |
| always | focus rings and hover borders (Tier 3) |

Nothing else: not the `NEW` badge, not the current stage, not the ruling pill,
not section titles, not the picker.

## 9. Past reports, Later, dropped, run details

**Past-reports picker** (head): a bare native `<select>` that takes the
existing global `select` rules and the `[data-style="…"] select` style layers
as they are — **no `.ideas-modal select` override and no class with its own
colours**: a component selector out-specifies or loses to the style layers
unpredictably (see the note near `styles.css` §5570), which is how one select
ends up wrong in one skin. Only layout (`max-width: 260px`) may be set.
Options from `ideas.list()`, newest first, `Latest · ` prefixed on the first.
Each option is `{when} · {outcome}`, the outcome word chosen by the same rule
as §6's resolver, so a stopped run never reads as "ran, found nothing":

| Report | Option suffix |
| --- | --- |
| C stopped for privacy | `stopped for privacy` |
| D/E failed (incl. signed out) | `failed` |
| G partial | `{n} ideas, incomplete` |
| F nothing made it | `no ideas` |
| H complete | `{n} ideas` (`1 idea`) |

This needs the outcome per report: `ideas.list()` gains `outcome:
"complete" | "partial" | "stopped" | "failed" | "empty"`, computed in main by a
resolver in `shared/ideas.ts` that §6's renderer resolver also calls, so the
picker and the body can't disagree (backend change, with §11). `aria-label` `Report`. Hidden when there are no
reports. Selecting one loads it; while loading, the body keeps the old report
(no blank flash). `get` → null: notice `This report couldn't be read.` (icon `help`, no action).

**Saved for later** (below the shortlist, or below the state block): every
`later` decision whose `reportId` isn't the shown report. Rows, `--fs-sm`:
`{title}` (`--text`) · `from {Dec 12}` (`--muted`) · `btn-min` `Show`.
`Show` fetches that report and expands the full card inline (same actions,
minus Later). If the report is gone: `Its report is no longer available, so it
can't be accepted from here.` (`--muted`). Zero rows: section omitted.

**Considered and dropped (n)** — `CardNotes` disclosure idiom, collapsed by
default. One row per `dropped[]`: title `--text` 600, ` — ` reason `--muted`,
`--fs-sm`, `pre-wrap`. A reason starting `forbidden: ` renders as the
classification label `FORBIDDEN` + the rest. No actions on dropped ideas.
`n = 0`: omitted.

**Run details** — same disclosure, collapsed. A 4-column grid, `--fs-sm`,
tabular: stage label (§5 wording; propose rows split per lens:
`Proposing: friction` …) · status word · duration · tokens or `—`. Status words:
`done` (`--muted`), `skipped` (`--muted`), `cancelled` (`--muted`), `failed` /
`timed out` (`--text`, 600 — weight is the form; no danger hue, nothing was
destroyed). Note, when present, on its own line under the row, `--muted`
(e.g. `web research is turned off in Settings`,
`git name/email unavailable; leak check used project and folder names only`,
`redacted 2 name(s), dropped 1 observation(s)` on the leak row).

**New icon `shield`** in `Icon.tsx` (24 grid, 1.75 stroke, `currentColor`,
like the rest): the privacy stop needs a glyph that means *protected*; `pause`
would say *paused* and `help` would say *unknown*. Not a token.

## 10. Settings → Ideas

New `SECTIONS` entry `{ key: "ideas", label: "Ideas" }` after `AI`. Standard
`.settings-section`, `<h3>Ideas</h3>`, `.setting-row` grid (160px label column,
label `--muted` `--fs-sm`), `.checkbox`, `.settings-hint` (`--faint`, `--fs-sm`).

Intro (`.settings-hint`, top): `DevDeck suggests what to build next from how you use it. Reports are under More → Ideas.`

| Label | Control | Hint (`.settings-hint`) |
| --- | --- | --- |
| `Generate automatically` | checkbox (`enabled`) | `About once a day, 3 minutes after DevDeck starts, if the last run is over 20 hours old. Generate now works either way.` |
| `Model` | select | `Every agent in a run uses this model. Opus uses more of your Claude plan's limits; Haiku less.` |
| `Include my agent conversations` | checkbox | `Your own prompts from the last 7 days, across all projects. Off: transcripts aren't opened, and the repeated-work lens is skipped.` |
| `Include web research` | checkbox | `One agent searches the web for competitor and trend ideas. It sees only the usage half of the brief and your reasons for dismissing earlier market ideas — never your conversations. Off: that lens is skipped.` |
| `Usage log` | `Delete usage log` | — |

Closing statement (`.settings-hint`, after a `--border-soft` rule):
`What's recorded: counts of which views, panels and commands you open — no
text, file names or project names — in a file on this machine. What leaves it:
a run sends that summary, crash messages and, if on, your recent prompts to
Claude through your own sign-in to write an anonymised brief. The other agents
get only that brief, plus the titles of ideas you've decided on and your reasons
for dismissing them — reasons for market ideas also reach the web-research agent.`

- The privacy statement is the truthful version of parent §5.4's line: raw
  prompts *do* go to Claude (the Brief agent), so "nothing leaves the machine
  except the brief" would be false. `.settings-hint`, `max-width` as set.
- Model: a bare `<select>` on the global `select` rules and style layers, no override (same reason as §9's picker): `Sonnet (default)` / `Opus` / `Haiku`.
- `Delete usage log`: `.board-btn` with `--danger-ink` text (the `.btn-min.danger`
  pattern; destructive, not accent). Click → `confirm({ title: "Delete the usage
  log?", message: "This removes every recorded count and the daily roll-ups.
  Reports already made keep their ideas.", confirmLabel: "Delete", danger: true })`. After:
  hint line `Usage log deleted.`; on throw: `Couldn't delete the usage log.`
- No section-level disabled states: every toggle works without claude.

## 11. Data dependency (backend, small)

The decided-card lines and *Saved for later* need the decisions, and the
preload has no read for them. Add `ideas.decisions(): Promise<DecisionRec[]>`
(`ideas:decisions` → `store.loadDecisions()`; `[]` when unreadable, plus a
`readable: false` flag). Task 10 is blocked on this, or adds it.

When `readable` is false, a `.notice-bar` (icon `help`, no action) renders
**directly under the status line** (§3 order: status line → this bar → the
state's own notice bar, if any → shortlist), on every report, and the *Saved
for later* section is replaced by the same bar's second sentence:
`Your earlier decisions couldn't be read, so ideas you've already decided may
show as open. New decisions can't be saved until the file is readable.`
(Main refuses to overwrite an unreadable `decisions.json`, so `decide` returns
false and the card shows §7.3's `Couldn't save that decision.`)

*Ruling (Task 10 review):* both sentences render together in that one top
notice bar — headline `Your earlier decisions couldn't be read, so ideas you've
already decided may show as open.`, body `New decisions can't be saved until the
file is readable.` — and the *Saved for later* section is omitted rather than
repeating the second sentence. While decisions are unreadable, Accept is
`aria-disabled` (tip `Decisions can't be saved until the decisions file is
readable`), so a press can't put a card on the board that the decision then
fails to record.

## 12. Deliberately not designed

- **Phone client.** Ideas is a desk-time visit, not a glance; `CLIENT_HTML` has
  its own palette and no board actions.
- **Evidence detail beyond the observation text.** The redacted observation is
  shown inline (§7.2); there is no separate viewer.
- **Acting on dropped ideas**, un-accepting, deleting reports, editing a title at
  Accept — none has a backing capability or a stated need.
- **Elapsed time / ETA while running** — no start time for an in-flight auto run.
- **Notifications** beyond the `NEW` word (parent non-goal) and **per-theme overrides** (none needed).
