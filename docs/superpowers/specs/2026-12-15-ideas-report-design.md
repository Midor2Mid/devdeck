# Ideas — design

Status: draft, awaiting approval · 2026-12-15

## 1. Intent

The user wants DevDeck to suggest what to build next, based on real use
rather than guesses, and to keep those suggestions somewhere they can read
later and decide on. Several agents propose ideas independently, and one or
two "manager" agents pick the best. Nothing gets built until the user says so.

This replaces, for now, the nightly autofix design
(`2026-12-15-nightly-autofix-design.md`, on hold). The two differ in one
important way: the agents here only **read and write text**, and they never
change code.

User decisions:
- **Sources (option 3):** the app's own usage log, the user's agent
  conversations, and outside research on competitors and trends.
- **Approach B:** everything lives inside DevDeck. The app runs the agents
  itself and shows the results on its own screen, with accept, later and
  dismiss.

## 2. What exists today

- **Almost no usage data.** `crashes.jsonl` (`main/crashSink.ts`) is the
  pattern to copy: capped, deduped, append-only JSONL, redacted, never
  transmitted. There is no crash log on this machine yet, and
  `runs.jsonl` (`main/ledger.ts`) has 4 rows. Nothing records which views
  or features the user opens.
- **Transcripts are already read.** `main/usage.ts` and `transcripts.ts`
  already parse Claude Code transcripts under `~/.claude/projects` for cost
  tracking. The transcripts include **client work**, such as the
  LauChoySeng project.
- **There is a Task board** (`TaskBoard.tsx`, `renderer/board.ts`) with a
  Todo column and agent dispatch. Accepting an idea creates a card there.
- **Spawning a CLI from main** is an established pattern: `tunnel.ts` runs
  `devtunnel` with `spawn` and kills the process tree with `taskkill /T` on
  Windows. `which.ts` and `shellPath.ts` find binaries.
- **The agent roles** are defined in `.claude/agents/`.
  `product-reviewer.md` generates candidates and kills most of them;
  `product-director.md` judges fit with DevDeck's identity. These are the
  two managers.
- **UI rules:** `DESIGN.md` and the `devdeck-design` skill. Change tokens,
  not hard-coded values. There is one accent colour. State is shown by form
  (dot, pill, stripe) as well as colour. It has to work across every
  skin.

## 3. Goals, non-goals, anti-goals

**Goals**
- While DevDeck runs, it records how it is used, locally.
- About once a day it produces an **Ideas report**: a ranked shortlist (at
  most 5) of features or improvements. Each one carries:
  - the problem it solves
  - the evidence behind it
  - its rough size
  - why the managers chose it
  - the product director's ruling on fit
- Every report also lists the ideas that were considered and dropped, each
  with a one-line reason.
- An Ideas screen inside DevDeck where the user reads reports and marks each
  idea **Accept**, **Later** or **Dismiss**. Accept creates a Todo card on
  the Task board.
- Dismissed ideas, with the reason given, are fed into later runs, so they
  don't come back.

**Non-goals for v1**
- Building anything automatically, including dispatching the accepted card.
- Ideas for projects other than DevDeck.
- Usage data from anyone other than this user. Nothing is transmitted.
- Notifications outside the app.

**Anti-goals: the feature has failed if any of these happen, even when it
"works"**
- A client's name, code, file path or business detail appears in a report,
  in a web search query, or in anything sent to an agent that has web
  access. (The leak check meets this by redacting, not by stopping the run:
  a run that stops on every ordinary-word folder name never produces
  anything, which is a failure of its own. See §5.2.)
- An agent in this pipeline can change a file, run a command or reach the
  network, other than the one research agent's web search.
- The usage log records free text: typed commands, terminal output, file
  names or project names.
- Generating a report slows down startup or the user's terminals.
- A run that only partly finished shows a report that looks complete.
- Ideas that don't trace to any evidence ("add AI features") make the
  shortlist.

## 4. Approaches considered

| | Shape | Trade-off |
|-|-|-|
| A | The app logs. A separate script runs the agents. Reports are markdown files | A small, reviewable app change that reuses the agent roles. The report lives in files rather than a screen |
| **B (chosen)** | Everything inside DevDeck: it logs, runs the agents and shows an Ideas screen with actions | The best day-to-day experience, with ideas flowing into the Task board. More work, and the app now runs agents on its own, so their permissions have to be strictly limited (§7) |
| C | A manual `/ideas` command only | The cheapest, but not automatic, which the user asked for |

## 5. Design

### 5.1 Usage log: `main/usageLog.ts`, `shared/usageEvents.ts`

- **Allow-listed events only.** `shared/usageEvents.ts` lists every event
  name by hand, with any small fields it may carry:
  - `view.open:<viewId>`
  - `modal.open:<modalId>`
  - `palette.run:<commandId>`
  - `board.dispatch`
  - `pane.open:<kind>`
  - `remote.connect`
  - `op.slow:<opId>` with a duration
  - `error.caught`, a count only, which points at the crash log
- **Same rule as `diagnostics.ts`:** a list, not a filter. A name that isn't
  in the list is dropped in main.
- **How events arrive.** The renderer sends `usage:track(name, n?)` over IPC.
  Main validates the name, rate-limits it, and appends one line per event to
  `userData/usage-events.jsonl`.
- **Size limits.** Daily roll-up: on first launch of the day, raw lines older
  than 7 days are folded into `usage-daily.json` as per-day counts per event.
  Keep 90 days of roll-ups.
- **No project identity.** At most a project **count**, never an id or name.

### 5.2 The ideas run: `main/ideas.ts`

**Trigger.** On a launch, if the last finished run is more than 20 hours old
and the feature is on, start a run **3 minutes after launch**, at low
priority. The automatic run is **held until the usage log is at least 3 days
old**, or until the user has pressed Generate now once (a flag kept in
`ideas/state.json`): a report built from the first minutes of logging would
read almost every view as unused. (Added in the final review, I2.) Separately, the **Generate now** button on the Ideas screen starts
a run immediately. Only one run happens at a time, and it can be
cancelled. Quitting DevDeck kills the run's process tree.

**Runtime.** Each agent is one `claude -p --output-format json` process,
using the user's own Claude Code sign-in. DevDeck does not use the stored
API keys in `aikeys.json`. If `claude` isn't found, the Ideas screen says so
and offers nothing else.

**Isolated from the user's Claude setup (required).**
- Each agent runs with none of the user's or project's settings, and so with
  no hooks, plugins, auto-memory or `CLAUDE.md`. Hooks run commands, which
  breaks an anti-goal, and memory text must not reach the Market agent.
- The cwd is the scratch folder, so no project `CLAUDE.md` is found.
- **Auto-memory needs its own switch.** `--setting-sources ""` alone still loaded per-project auto-memory (Task 6 canary, 2026-12-15). The runner also sets `autoMemoryEnabled:false` in `--settings` and the env `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`.
- Sign-in must still work. The builder verifies the exact flags
  (`--setting-sources`, `--settings` with hooks disabled, and so on)
  against the installed CLI version, and pins that check in a test of the
  argument builder.

**Model.** Every stage defaults to **Sonnet**. Settings → Ideas lets the
user change it. This keeps the daily run cheap, and keeps it from using up
the rate limit while the user works.

**Stages.**

1. **Gather (deterministic, no agent).** Build three inputs:
   - a usage summary: 7-day counts and counts over the log's real age
     (from its oldest record, capped at 30 days) per event, and features
     never opened in that window. The window is stated ("in the last N
     days"), never assumed to be 30.
   - a crash summary: messages and counts from `crashes.jsonl`
   - a transcript extract: the user's own prompts only, from the last 7
     days, across all projects, capped by size
2. **Brief (agent 1, no tools).** Turns the three inputs into an anonymised
   **brief**: numbered observations such as "repeatedly asks agents to
   restart a dev server after editing env files". No client names, code,
   paths or business details.
   - **Two sections.** The brief has a **usage section** (observations from
     the usage and crash summaries only) and a **conversations section**
     (observations from the transcript extract). The Brief agent produces
     them in two separate calls, so transcript content cannot leak into the
     usage section.
   - **Leak check, deterministic: redact and continue.** Before the brief
     is used, main scans each observation. A direct match (whole word,
     case-insensitive, a phrase across spaces, `-` or `_`; the email as a
     substring) is replaced with `[name]`. An observation whose match only
     the broadened views see (accent-folded, Claude's folder spelling, or
     squashed across word gaps) has no clean span to cut, so it is dropped
     whole. Surviving observations keep their ids (`U1`, `U3`), so evidence
     citations stay consistent. The leak stage is `ok`, with the note
     `redacted {N} name(s), dropped {M} observation(s)` when anything
     changed; the matched term is never stored, logged or shown. If every
     usage observation is dropped the run cannot propose and fails with a
     plain `incomplete` line; if every conversations observation is dropped
     the manual lens is skipped, as for an empty section.
     (Changed 2026-12-15, user decision after a live run: the check used to
     fail the run on any match, and every real run stopped, because Claude
     project folder names include ordinary words such as "task", "queue",
     "tools", "repo". Redaction gives the same protection, since the matched
     text never reaches a later agent. The legacy "stopped" outcome was
     removed in the final review: a report from before the change reads as
     failed.)
     The check matches against:
     - every project name, folder name and path in `projects.json`
     - the decoded name of **every folder under `~/.claude/projects`**, so
       clients never registered in DevDeck are covered
     - the user's name and email

     It skips names under 4 characters and a small list of generic words
     (`app`, `web`, `api`, `server`, `frontend`, `backend` and so on). It
     always allows `DevDeck`.
   - **Excluded from the gather step:** DevDeck's own `claude -p`
     transcripts from earlier ideas runs. These are identified by the
     scratch folder they ran in.
3. **Propose (agents 2–5, in parallel, at most 2 at a time).** Each agent
   gets the brief only, never the raw inputs, plus a list of DevDeck's
   features, the previously dismissed ideas with reasons, and one lens:
   - **Friction:** where usage and crashes show pain
   - **Repeated manual work:** what the transcripts show the user doing by
     hand
   - **Market:** what competitors and trends suggest. This is the **only
     agent with tools**: `WebSearch` only (no `WebFetch`; see §7). It cites
     URLs from search results and does not claim to have read a page. It
     receives **only the
     usage section** of the brief and the feature list, never the
     conversations section. Nothing that came from the user's conversations
     can therefore reach a web query, not even a paraphrased client detail
     that the leak check can't see. (Decided 2026-12-15. The alternative,
     the user approving each brief, would end the automatic runs.)
   - **Subtraction:** what to simplify or remove

   Each returns JSON ideas: `title`, `problem`, `evidence` (which must cite
   brief observation numbers or URLs), `proposal`, `size` (S/M/L) and
   `risk`. Any idea without evidence is dropped by main before the managers
   see it.
4. **Choose (managers).**
   - **product-reviewer** (no tools) dedupes, kills, and ranks at most 5,
     with a reason for each kill and each pick.
   - **product-director** (no tools) gives each finalist a ruling:
     `fits | stretches | forbidden`, with a sentence of explanation. A
     finalist ruled `forbidden` moves to the "considered and dropped" list.
   - Their prompts are **adapted from `.claude/agents/*.md` and bundled
     with the app**. The installed app has no repo to read them from.
5. **Store.** Write `userData/ideas/reports/YYYY-MM-DD.json`. It contains the
   shortlist, the dropped ideas, each stage's status, duration and token
   count, an `incomplete[]` list of sentences, as in `diagnostics.ts`, and
   the brief's observations **as they left the leak check** (`brief`:
   redacted, residual hits dropped, ids kept), so cited evidence can be read
   on the card and in an accepted card's notes. Only post-redaction text is
   stored. (Added in the final review, I6.)
   - User decisions go in `userData/ideas/decisions.json`, keyed by idea id.

**Partial runs.** If any stage fails or times out, the report is still
written. It names what's missing, for example "market research timed out:
these ideas come from your own usage only". If the usage Brief fails, or
the leak check leaves no usage observation, no ideas are produced, and the
report says why.

### 5.3 The Ideas screen

A **designer** spec comes before any code (§8). The design must cover:

- **Entry point:** an "Ideas" item in the deck or top bar. It shows a badge
  using the existing badge tiers when there's an unread report.
- **Run status:** "Last run Dec 16, 09:14 · 6 agents · 4m · ~180k tokens".
  Next to it, **Generate now**, or **Cancel** with progress by stage while a
  run is going.
- **The latest report's ranked cards.** Each card shows:
  - title and size
  - the problem
  - the evidence, linked to brief observations or sources
  - why it was chosen
  - the director's ruling, shown as a pill, not just colour
  - actions: **Accept**, **Later**, **Dismiss** (with an optional reason)
- **"Considered and dropped"** is collapsed by default, one line per idea
  with its reason.
- **Past reports** can be browsed by date. **Later** items carry over and
  are shown in their own section.
- **What Accept does:** it creates a Todo card on the Task board in the
  DevDeck project. If no DevDeck project is registered, it asks which
  project to use.
  - `BoardTask` gets a new optional **`notes`** field, saved in
    `workspace.json`. Old data without it keeps loading.
  - The card's title is the idea title. Its notes hold the problem, proposal
    and evidence. The card shows the notes collapsed.
  - **Dispatch still sends only the title** as the agent's prompt. That way
    agent-written text, which may have been shaped by web pages, never
    becomes another agent's instructions unless the user edits the title or
    pastes the notes in themselves.
- **Text only.** Agent output is untrusted. It is rendered as plain text,
  never HTML or raw markdown. URLs are shown as text the user can copy, or
  opened through the existing external-link guard.

### 5.4 Settings → Ideas

- Ideas on/off (default **on**)
- Model (default Sonnet)
- Include agent conversations (default on)
- Include web research (default on)
- "Delete usage log"
- A line saying what's recorded and what leaves the machine. The usage summary,
  crash messages and (if included) your recent prompts go to Claude to write
  the anonymised brief; only that brief goes to the other agents, and only its
  usage section to the web-research agent. Nothing goes anywhere else.
  (Corrected 2026-12-15 by the Task 9 design pass: the earlier line claimed
  only the brief left the machine.)

## 6. Cost

About 7 `claude -p` sessions per run (brief, 4 proposers, 2 managers), and at
most one automatic run a day. Each report records its token usage, and the
Ideas screen shows it. This runs on the user's Claude subscription, which
the user accepts by keeping the feature on.

## 7. Security and privacy

- **Agent permissions.** Every agent runs from an empty scratch folder,
  `userData/ideas/work/<run>`, with `--strict-mcp-config` and an empty MCP
  config. Every agent except Market has **no tools at all**. Market gets
  `WebSearch` only, with no Bash, no file reads and no file
  writes. It has no `WebFetch` because WebFetch's reach to loopback and
  private addresses could not be established, and a URL deny-list is
  bypassable (redirects, alternate encodings, DNS), so the agent only
  searches. (Ruled 2026-12-15.) Inputs go in through the prompt, and outputs come back as JSON on
  stdout.
- **Untrusted output.** All agent output (including text shaped by web
  pages, which could carry injected text) is parsed against a schema and
  stored and shown as text. Something injected can at worst write a
  misleading idea, which the user reads before accepting. The Task board
  card it creates is only dispatched to an agent when the user chooses to.
- **Client confidentiality.**
  - Raw transcript text reaches only the Brief agent, which is the same
    exposure as any Claude Code session.
  - Only the leak-checked brief travels further: matched names replaced
    with `[name]`, observations with a match that cannot be cut out dropped.
  - Only its usage section reaches the agent with web access. This is a
    structural boundary, not a filter: the conversations section is never
    put into that agent's prompt.
  - The leak check is the second layer, and it covers the case where client
    detail gets into the usage section.
- **Logging.** Usage logging is allow-listed (§5.1). A security-engineer
  review covers the new IPC (`usage:track`, `ideas:*`), the spawn of
  `claude`, and the leak check, with exploit tests for: a name outside the
  allow-list, a brief containing a project name, oversized or malformed
  agent JSON, and a cancel during a run.

## 8. How it gets built (decided)

- Main-process work goes to `backend-dev`, renderer work to `frontend-dev`,
  and the Ideas screen layout to `designer` first. Review: `security-engineer`
  on main, `design-reviewer` on UI.
- **Tests (vitest, node environment):**
  - allow-list validation and roll-up
  - the gather step's transcript extraction (user turns only, capped)
  - the leak check
  - schema parsing of agent output, including evidence-less ideas being
    dropped
  - report and partial-run assembly
  - the decisions store
  - accept-to-card mapping through the stubbed `window.api` pattern
    (`tests/paneHold.test.ts`)
- **Checked with `run-app`, not unit tests:** the screen itself, and a real
  end-to-end run.

## 9. How we'll know it's working

After 4 weeks:

- Is the user still opening the Ideas screen at least weekly?
- How many ideas were accepted, and did any accepted idea ship?
- How many shortlisted ideas were dismissed as "obvious" or "not relevant"?
  If most are, the proposers or the brief need rework.

## 10. Left to the builder

- The exact prompts, inside the constraints above.
- The JSON schemas.
- Timeouts per stage.
- How "similar to a dismissed idea" is judged. Passing the dismissed list
  to the reviewer is the floor.
- Which existing user actions get `track` calls first. Cover each top-level
  view, modal and palette command.
- The transcript extract's size cap.
