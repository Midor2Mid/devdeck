# 0.15.0 — a release you can see

## Why

The owner installed 0.14.0 + 13 commits and saw nothing new. The last phase was
subtraction and honesty: correct, invisible. Four brainstorms (designer, product
director, product reviewer, outsider on a second model) converged on three things
a user meets in the first ten seconds, plus the product's own claim never having
rendered on this machine:

- the window is a stock Win32 frame and menu strip around a dark page;
- launch lands on Mission, which is ~70% empty;
- `mcpServer.enabled` is `false` and every Claude hook here points at another tool,
  so "the agent *said* it needs you" has never once appeared — every signal the
  owner has seen is DevDeck's guess from terminal output;
- restored panes come back as Resume / Start-fresh cards: the app launches *off*.

Cost, named once: this is another wave of building while the beta recruiting
message (`docs/beta/02-recruiting-message.md`) stays unsent. The owner chose it.
Part 3 doubles as beta onboarding — a stranger hits the same dark hook.

## Success

On launching the 0.15.0 build, with no configuration step:

1. The window has no grey title bar; caption buttons match the theme, in all six
   skins (3 themes × 2 styles), and change live on theme switch.
2. No wrong-colour flash before first paint.
3. Mission's first line states sessions / needs-you / changes in one 22px sentence.
4. Restored agent panes are running their own conversation, or say plainly why not.
5. After one Connect click, a blocked Claude pane shows its own sentence, attributed.

## Parts (built and committed in this order; each independently revertable)

### Part 1 — Own the window chrome + first paint (S–M)

- `src/main/index.ts`: `titleBarStyle: "hidden"`, `titleBarOverlay: { color, symbolColor, height }`.
  Remove the visible menu strip (`autoHideMenuBar: true` so **Alt still opens it**).
  `show: false` + `ready-to-show` → `show()`. `backgroundColor` comes from the saved
  theme's `--bg`, not the hard-coded Sumi `#1b1a18`.
- New IPC `window:setOverlay({ color, symbolColor })` (preload-exposed, validated
  as two `#rrggbb` strings, nothing else accepted). `applyTheme` in `themes.ts`
  calls it with the theme's tokens on every theme change.
- `Topbar.tsx`: the topbar is the drag region (`-webkit-app-region: drag`); every
  interactive child is `no-drag`. Right padding reserves the overlay width
  (`env(titlebar-area-width)` / a token) so nothing sits under the caption buttons.
  Ensō sits at the left edge. A `≡` button pops the existing application `Menu`
  (`Menu.popup`) — keeps Ctrl+O / F1 discoverable, which is why the strip existed.
- Height of the overlay = topbar height token; one token, used by both.
- Caption buttons are native: they follow `--bg`/`--text`, not `[data-style]`. Accepted.
- Windows 11 Snap Layouts on hover over maximize must still work (native overlay keeps it).

### Part 2 — Mission head sentence + first-run copy (S)

- New `:root` tokens `--fs-display: 22px`, `--lh-display` (same in all skins;
  `[data-style]` may tune weight only).
- `MissionControl.tsx` head replaces `AGENTS … 0 running` with one sentence built by
  a pure function `missionHeadline(state)` in its own module (unit-tested):
  `2 sessions · 1 needs you · devdeck has 4 changes`; zero case
  `Nothing running. Nothing needs you.`; a failed/unknown change count renders
  `changes unknown`, never `0`.
- "needs you" uses the **same predicate** the deck's `wantsYou` uses — imported, not
  re-derived — so Mission and deck cannot disagree.
- First-run panel: `Ctrl+K reopens this list later.` → `After this, Ctrl+K switches projects.`

### Part 3 — Connect the source (M) — security-engineer review mandatory

**What the user sees.** While no declared signal source is connected, Mission shows
one muted line: `Signals here are read from the terminal. Let Claude say it itself → Connect`.
Connect opens a consent dialog naming exactly what changes:
"Turn on DevDeck's local server (127.0.0.1 only) and add DevDeck's hook entries to
`~/.claude/settings.json`. Your existing hooks are kept." → Connect / Cancel.
Settings → HookHealth gains the same Connect and a **Disconnect**.

**Main process (`src/main/hooksetup.ts`, new, unit-tested with mocked fs):**
- Connect: set `mcpServer.enabled = true` (start server); read
  `~/.claude/settings.json` (absent → `{}`; **unparseable → abort, change nothing,
  say so**); write a timestamped backup beside it; for each of `Notification`,
  `Stop`, `UserPromptSubmit`, `SessionStart`, **append** the DevDeck entry from
  `docs/attention-hooks.md` (URL with the current port; token and session read
  from env via `${…}` + `allowedEnvVars` — **no secret is written to disk**).
  Idempotent: an entry already present is not duplicated.
- DevDeck's entries are identified by `url === http://127.0.0.1:<port>/hook` **and**
  an `X-DevDeck-Session` header. Disconnect removes only those, leaves every other
  entry byte-equivalent, removes event keys it emptied, turns the server off.
- Port changes while connected → rewrite DevDeck's entries to the new port.
- Write atomically (temp + rename). Preserve 4-space formatting of the file.
- Must verify (QA): a `claude` session **outside** DevDeck with the hook installed
  — DevDeck closed and DevDeck open — is not slowed or broken (token missing →
  refused fast; port closed → connection refused fast).

**Quoting the source (S, same part).** `DeckWants` / `deck.ts wantsYouLabel` and the
Mission tile: declared → `api · claude said "…"` (clipped to the bar, full text in
the existing `saidFullTip`); inferred → `api · needs you (read from terminal)`.

### Part 4 — Panes come back to their conversation + Mission tiles (L)

- Implement `docs/superpowers/specs/2026-09-17-pane-conversation-continuity-design.md`
  via its existing plan `docs/superpowers/plans/2026-09-17-pane-conversation-continuity.md`.
  That spec governs; this section only adds the Mission surface.
- Mission tile for a restored agent pane: title = the conversation's own first
  prompt; `Last: …` line; relative time; **ghost** (unfilled) Resume — N tiles must
  not become N filled buttons. New chip `RESUMABLE` (quiet tone, glyph `↺`) in
  `tileState.ts`. No new colour token.
- States: found → title + last line; none in folder → `No earlier conversation in this folder.`;
  read failed → existing `COULDN'T CHECK ?` chip with
  `Couldn't read the transcript folder, so this conversation is unknown.`
- Worktree cwd encoding is the named trap — a wrong encode shows the wrong
  conversation confidently. Test it explicitly.

## Not in this release

Splash screen, animated ensō, new theme/style, Mica/Acrylic, glass topbar, cost
hero panel, revived panels, terminal cursor tweaks. (Reasons in the brainstorm kill lists.)

## Verification

- Per part: `npm test` green, `npm run typecheck` 0, code review + design review
  (design-reviewer on any diff touching components/styles/themes/copy).
- Part 3: security-engineer review with regression tests for the merge/undo.
- End: `qa` drives the built app via `run-app` across all six skins (screenshots),
  using a **scratch userDataDir** and a **scratch HOME copy** for Part 3 — never the
  owner's real `~/.claude/settings.json` during tests.
- Release: bump to 0.15.0, CHANGELOG entry, signed package, install locally,
  `app.asar` hash compared to the build.
