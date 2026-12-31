---
name: DevDeck
version: 0.9.7
description: >-
  A terminal-first developer cockpit. Calm over clever — quiet, legible, fast to
  scan. One restrained accent, state shown in form as well as color. These tokens
  describe the default identity (Slate theme + Modern Pro style); the app ships
  three swappable themes and two styles that re-bind these same tokens.
colors:
  bg: "#12151c"
  surface: "#191d26"
  surfaceDeep: "#0c0f14"
  border: "#2c3240"
  borderSoft: "#232834"
  text: "#eef1f7"
  muted: "#a8b0c1"
  faint: "#878fa0"
  accent: "#ffa94d"
  # Derived from `accent` at runtime by deriveAccentVars() in themes.ts, which
  # is the only place allowed to state them. Slate's values shown; no theme
  # declares its own, and no ratio may be measured against anything else.
  accentSoft: "#ffb86d"
  accentLift: "#ffb86d"
  onAccent: "#14110d"
  ok: "#4fdc95"
  danger: "#ff7b6b"
typography:
  heading:
    fontFamily: '"Inter Variable", "Segoe UI", system-ui, sans-serif'
    fontSize: 15px
  body:
    fontFamily: '"Inter Variable", "Segoe UI", system-ui, sans-serif'
    fontSize: 13px
  small:
    fontFamily: '"Inter Variable", "Segoe UI", system-ui, sans-serif'
    fontSize: 12px
  label:
    fontFamily: '"Inter Variable", "Segoe UI", system-ui, sans-serif'
    fontSize: 11px
  micro:
    fontFamily: '"Inter Variable", "Segoe UI", system-ui, sans-serif'
    fontSize: 10px
  mono:
    fontFamily: '"Geist Mono Variable", "Cascadia Mono", Consolas, monospace'
    fontSize: 13px
rounded:
  sm: 6px
  md: 8px
  lg: 12px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
components:
  button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: 12px
  button-accent:
    backgroundColor: "{colors.accent}"
    hoverBackgroundColor: "{colors.accentLift}"
    textColor: "{colors.onAccent}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: 12px
  input:
    backgroundColor: "{colors.surfaceDeep}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: 8px
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
  modal:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
  section-label:
    textColor: "{colors.muted}"
    typography: "{typography.label}"
  terminal:
    backgroundColor: "{colors.surfaceDeep}"
    textColor: "{colors.text}"
    typography: "{typography.mono}"
---

## Overview

DevDeck is a terminal-first cockpit you live in for hours, so the north star is
**ease of use and calm over clever** — quiet, legible, fast to scan, never busy.

It is unusual among design systems in being **multi-skin by design**. A *theme*
(color) and a *style* (shape / depth / type) are independent, swappable axes in
Settings → Appearance, and both re-bind the tokens in this file. The tokens here
encode the **default identity — Slate (cool dark) + Modern Pro** — but the same
component definitions hold under every theme/style:

- **Themes (color):** Slate (dark, default), Sumi (warm dark), Washi (light).
  **Match system** (off by default) lets Windows pick the side: Washi while it
  is light, the user's chosen dark theme (Sumi or Slate, Sumi until picked)
  while it is dark, switching live. It is not a fourth theme - the effective
  theme is still written to `appearance.theme`, so the matrix stays six skins.
- **Styles (shape/depth/type):** Modern Pro (default), Wabi-sabi.

  **The matrix is 3 themes × 2 styles = 6 skins**, and `themes.ts` (`ThemeId`,
  `StyleId`) is the count's source of truth. A brief or note that still says
  "7 × 12" or "84 skins" predates the cut below and is stale; verify against six.

  Cut from seven themes and twelve styles on 2026-09-04. Four themes (Zen,
  Graphite, Aurora, Neo) and ten styles (Modern Minimal, Neon, Flat Vector,
  Bauhaus, Phosphor CRT, Modern+, Lacquer, Aurora Glass, Neo Holographic,
  Kinetic Minimal) were removed, because every UI change had to be verified
  against all 84 combinations and that cost was being paid on every change.
  The CSS is in git if one is ever wanted back.

A **global motion layer** underlies all of them: floating surfaces ease/scale
in, interactions give press feedback, and all of that motion is disabled under
`prefers-reduced-motion`: entrances (toasts, the pipeline bar, menus,
modals), the press scale, the launch cards' hover lift, chevron turns and bar
fills all land at their end state at once. Colour and opacity transitions
still run: they move nothing. Motion is purposeful and brief — never decoration that
costs scan-speed.

The brand mark is an **ensō** — a single quietly-imperfect brush ring.

## Colors

One accent carries the eye; semantic colors are separate from it.

- **bg (#12151c):** the cool slate ground — dark, but lifted off black so the
  terminal well below it is a visible step (1.05:1, was 1.01:1).
- **surface (#191d26):** lifted panels, modals, menus.
- **surfaceDeep (#0c0f14):** terminals and inputs — the deepest layer.
- **border / borderSoft:** a visible divider and a quiet one.
- **text / muted / faint:** primary copy, secondary metadata, decorative hints
  (muted/faint are tuned to clear WCAG-AA contrast on the ground).
- **accent (#ffa94d):** the single warm amber that drives interaction — active
  states, focus, the primary CTA. Spent in **three tiers**, below.
- **accentSoft / accentLift / onAccent:** the accent's three **derived**
  values — accent ink under the cursor, the accent fill under the cursor, and
  the ink a fill carries. A user can pick their own accent, so no theme states
  these; `deriveAccentVars()` computes them from whichever accent resolves.
  Details and figures under the accent budget.
- **ok (#4fdc95) / danger (#ff7b6b):** semantic only — success and destructive.
  They never stand in for the accent.

### The contrast floors (every theme, every accent preset)

The palettes are the audit-2 "brighter" set: dark grounds lifted 3-4 OKLCH L
points, inks 2-6, accents and state hues 20-40% more chroma. What is held, by
`tests/themeContrast.test.ts`, for all three themes and for the theme's default
accent plus every swatch in `ACCENT_PRESETS[mode]`:

- every **text** token (`--text`, `--muted`, `--faint`, the `-ink`s, the accent
  itself as tier-3 ink, `--accent-soft`) is **≥ 4.5:1 on both `--bg` and
  `--bg-2`**. Both, because rows sit on `--bg-2`: measuring on `--bg` alone is
  how Washi shipped a `--border-strong` documented at 3.05 that painted 2.79;
- every **mark** (`--ok`, `--moss`, `--clay`, `--danger`, `--border-strong`) is
  **≥ 3:1 on both**;
- `--on-accent` on the accent and on `--accent-lift`, and `--on-danger` on
  `--danger`, are ≥ 4.5:1;
- the accent is **ΔE ≥ 6** (OKLab ×100) from `--ok`, `--clay` and `--danger`:
  "the one accent" must never read as success, agent or destructive. Contrast
  ratio is hue-blind, so this is measured separately — Sumi's old accent and
  clay were ΔE 2.2, the same colour to most eyes;
- `--bg`→`--bg-2` and `--bg`→`--bg-3` step at least 1.05:1;
- every **project chip** colour (`projectIdentity.ts` `PALETTE`, theme-
  independent by design) carries its white monogram at **≥ 4.5:1** - the
  monogram is 10px text. Ochre, sage, teal and moss were 3.45-3.98 and were
  darkened in their own hue (`#8e7034`, `#627c5e`, `#417e7e`, `#6d7b43`), so no
  project changed colour family;
- every ANSI ink is ≥ 4.5:1 on the terminal ground, `brightBlack` ≥ 3:1, and a
  bright is never fainter than its normal (Washi's used to be);
- a terminal selection — which is also how a find hit shows — is ≥ 1.5:1 from
  the ground with its text ≥ 7:1 on it.

**Accent presets are per mode.** One list cannot serve both: a swatch that is a
mark on a dark ground is a smudge on paper, and the single old list failed on
Washi for every entry (two of them were also *exactly* Sumi's `--ok` and
`--clay`). Dark: amber, gold, sky, violet, pink, teal. Light: copper, ochre,
blue, violet, berry, teal — index-aligned, so when Match system flips the theme
a preset follows to its partner instead of landing a dark-ground swatch on
paper. A theme's retired default accent (pre-audit-2) in a saved profile moves
to the new default on load; any other saved accent is a choice and is kept.

**Washi's plane order.** `--bg-2` (content, modals) is the *brightest* plane
and `--bg` (topbar, deck) the toned one — paper on a desk. It used to be the
other way round, which made the main surface the dimmest thing on screen. The
cost: `--bg-3` (terminals, inputs) against `--bg-2` is 1.04:1, so on the
content plane an input is drawn by its border, which it always has. Washi's
accent is a deep copper (`#9c5520`) that carries the **light** ink: a
light-theme accent cannot be both a 3:1 mark on paper and a fill under dark ink
without sitting in the ink crossover band.

### The accent budget

The rule here used to read *"never more than one accent on screen"*, and the
stylesheet contradicted it 130 times. One ordinary Terminal frame spent the
accent on fourteen things — the ensō, the active tab underline, the `+ Claude`
fill and its chevron, the active deck key's stripe **and** its tint, the active
view key's underline, `● 3 changes`, the wants-you flag, the cursor, the
attention dot and its halo, and four breathing key edges. Each had a local
justification and the sum pointed at nothing. **A rule nobody can obey is not a
rule**, so it is restated as three tiers, each with a ceiling a stylesheet can
actually be held to:

| Tier | Means | Ceiling |
| --- | --- | --- |
| **1 · Fill** | *the act* — a solid accent block with `--on-accent` ink, lifting to `--accent-lift` under the cursor | one per frame for a frame-level act; one per **blocked session** in a list of sessions |
| **2 · Stripe / underline** | *where you are* | one per surface — a surface being a set of peers among which exactly one is selected |
| **3 · Ink** | *you can act here, now* | the `attention` dot and its `!`, the wants-you flag, focus rings, hover |

Everything else — decoration, brand, and **facts** — takes `--text`, `--muted`
or `--faint`. The test is one question: *if this is accent and a stranger cannot
act on it, it is wrong.*

Three things fall out of that, and all three were live defects:

- **Tier 1 is the only tier where the accent still buys a signal.** `qa`
  measured `--accent` against `--clay` at **1.32 : 1 (Slate) · 1.01 : 1 (Sumi) ·
  1.15 : 1 (Washi)**, and a 100% accent fill against Washi's `--bg-2` at 2.92:1
  (3.20:1 on `--bg`).
  As *ink*, the accent is barely a colour at all in two of three themes. As a
  filled block it stops being a hue comparison and becomes a shape, and its
  label clears the text floor everywhere (`--on-accent` on `--accent`: 9.89 /
  7.34 / 5.20, and on `--accent-lift` under the cursor: 11.05 / 8.84 / 6.91).
  Since audit 2 the accent also clears 4.5:1 as ink on both grounds in every
  theme (Washi 4.90 / 5.34), and is ΔE ≥ 9 from clay — but ink is still not
  what the tiers rest on.
  This is why spending the accent widely costs the one place it works.
- **A segment never takes the fill.** `--seg-tint` + weight 600, per the
  active-state grammar. `.ov-seg button.on` and `.usage-windows .btn-min.on`
  used a full fill for a time range and an Overview mode; both are now the tint,
  which puts the AI usage modal's loudest element back on its content instead of
  on `24h`.
- **One active, one marker.** `.deck-key.active` carried the 3px stripe *and* a
  14% accent tint. The tint measured **1.28 / 1.23 / 1.14** against `--bg-2` —
  a second accent spend for no signal — and is gone; the stripe plus the row's
  existing `--muted` → `--text` ink step carry it.

The cuts this rule required, recorded so they are not quietly re-added:
`.topbar-brand` and the first-contact ensō watermark (brand is not an act) →
`--muted` (the watermark is on first contact only: every other `.empty-state` -
the Editor, the Live board, the Task board and Overview - carries the sentence
alone, because there a broken ring read as a loading spinner); `.sb-changes` and `.sb-pull.behind` (facts about the repo) → `--text`
with the accent only on hover; `+ Claude` and its split-button caret → ghost;
`.wt-tag`'s `main` chip → the bare-uppercase classification tier (it was a
`--moss` fill borrowing `--on-accent`, which only worked while that ink was a
fixed near-black); Monaco's keywords, operators and tags (→ the terminal palette's
blue) and `function` (`--accent-soft` → `--text`), which made a TypeScript file
the largest accent spend in the app and stayed amber under a picked accent; and
Slate's ANSI yellow, which *was* the accent, so every npm or git warning painted
it (now a gold of its own, held ΔE ≥ 6 from each theme's **default** accent by
`themeContrast.test.ts`; the gold and ochre presets are yellows by choice, and
someone who picks one gets warnings in their accent's family); the `.toast`
frame (every toast, facts included, wore a 1px accent outline: now
`--border-strong` on the style's `--radius`, and the accent stays on
`.toast-action`); and `✓ Approve` **gains** the fill it should always have had. A Terminal frame
now spends the accent on the three Tier-2 actives (document tab, deck key, view
key), the Tier-3 marks that mean an agent is blocked on you, and the terminal's
own cursor. Nothing else. The terminal and editor cursors take the **resolved**
accent (`xtermThemeFor`, `monacoThemeData`), so a picked accent reaches them too.

`✓ Approve` is the reason the Tier-1 ceiling is written per *blocked session*
rather than per window: two agents both asking a question is two acts, and the
honest answer is two fills. What the ceiling forbids is a fill that is not an
act. `✕ Deny` stays a ghost with `--danger-ink` text (6.66 / 5.01 / 5.81 on
`--bg-2`) — only one of two answers may be the fill, and destroying work is not
the one to make easiest to hit.

**A focused fill is ringed in `--text`.** The focus ring is Tier 3 ink, and
around a Tier 1 fill of the same colour it reads as a slightly bigger button
rather than as focus (Sumi's ring and fill were both `#d0965a`). On
`button.accent` and `✓ Approve` the ring keeps its 2px shape and offset and
takes `--text`, which separates from any accent a user can pick - the same
answer the disabled deck views already use.

**A focused field wears one ring.** Text fields take the same 2px focus ring as
every control, and nothing else: their border no longer turns accent and Modern
no longer adds a glow, which together drew two or three accent rings around one
find box (ux 01-02). The address bar's borderless field lends its ring to its
wrapper; the rule is the same.

**A user can pick their own accent**, so no rule above may depend on the shipped
value. None does: every tier is a *form* first (a fill, a stripe, a glyph) and
the accent is what fills it. Three values follow the accent rather than being
declared, and `deriveAccentVars()` in `themes.ts` is the **only** place allowed
to state any of them:

| Token | What it is | Where it steps |
| --- | --- | --- |
| `--accent-soft` | accent **ink** under the cursor (`button:hover`, `.sb-changes:hover`, the pull chip) | one step *away from the page ground* |
| `--accent-lift` | the accent **fill** under the cursor (`button.accent:hover`, `✓ Approve`) | one step *away from its own label* |
| `--on-accent` | the ink a filled accent block carries, at rest and on hover alike | whichever of two inks contrasts better with the resolved accent |

**Two hover tokens, because they want opposite things.** Ink on a page has to
move away from the ground; a fill under a label has to move away from the label.
On a dark theme those are the same direction, which is how one token did both
jobs for a year. On Washi they are opposite, and the fill lost: hovering a CTA
*darkened* it under near-black ink, so the primary action read as pressed or
disabled at the moment it should have read as clickable. The direction is now a
property of the resolved pair — away is the only direction that cannot cost
contrast — so *"the hover is never harder to read than the rest state"* is a
property of the derivation and not a fact about three shipped accents.

The border stays `--accent` on hover. The button's boundary against the page is
therefore the same figure at rest and hovered, and only the surface moves, which
is what "lifted" means here.

| Theme | label, rest | label, hover | fill vs `--bg`, rest | fill vs `--bg`, hover | boundary, both |
| --- | --- | --- | --- | --- | --- |
| Slate | 9.89 | **11.05** | 9.60 | 10.72 | 9.60 |
| Sumi | 7.34 | **8.84** | 6.26 | 7.54 | 6.26 |
| Washi | 5.20 | **6.91** | 4.90 | 6.51 | 4.90 |

*Label* is `--on-accent` on the fill; *fill* is the fill against `--bg`;
*boundary* is the 1px border (`--accent`) against `--bg`. Until audit 2,
Washi's fill separated *less* from the paper when lifted (3.20 → 2.44), which
is why the border is the token that holds the shape. With the copper accent the
light ink is chosen, lift and soft both step darker, and the lifted fill
separates more (4.90 → 6.51).

**And the surface the control actually sits on.** The table above is measured
against `--bg`, which is what it says - but four of the five reachable accent
fills are not on `--bg`. `button.accent` (the resume card's *Start*) and
`.ov-approve-yes` (Mission's *Approve*, the frame's one fill) both sit on
`--bg-2`, where Washi's figures were **2.92 at rest and 2.23 lifted** (on the
old `#ece5d6`), boundary 2.92. Only `-> Agent` sits on `--bg`. So the number to
disclose for the hover trade was **2.23**, not 2.44. On the audit-2 palette
(`--bg-2` `#fbf9f3`) they are **5.34 at rest and 7.10 lifted**, boundary 5.34 -
there is no longer a trade to disclose.

Verified in the app 2026-09-10 (old palette): the trade stood. Judged on the real hover
pairs, the label gets crisper - unlike `:disabled`, which fades opacity - the
1px rim reads as an ordinary edge, and the shape is better defined lifted than
at rest. The fill does read washed out. A CTA whose label is hard to read under
the cursor is worse than one whose surface goes soft, which is the trade that
was made deliberately.

> **A ratio must name the surface as well as the colour.** The rule below was
> written after a figure was measured against a token the app never paints. It
> was then broken again the same day, in the other direction: 2.44 named its
> value correctly and named the wrong ground, because the control it described
> does not sit on `--bg`. Both halves are required - the value, and the surface
> the control is actually painted on.

> **Every contrast figure in this document is measured against
> `deriveAccentVars()`' output, and must name what it was measured against.**
> This paragraph used to quote **4.07:1** for Washi's accent hover. The real
> figure was **3.65:1**: 4.07 was measured against `--accent-soft: #9c6a3d`, a
> literal in Washi's palette that `applyTheme` overwrote on every single launch.
> No theme declares `--accent-soft`, `--accent-lift` or `--on-accent` any more
> and a test asserts none ever does again. This was the *second* time a
> documented ratio had been measured against a colour the app does not render,
> so the rule is stated as a rule: name the value, and make sure it is one that
> paints.

**What the derivation guarantees, for any accent whatsoever:** the ink is the
better of the two inks; the hover step is visible (its floor is calibrated on
`--bg` → `--bg-2`, the smallest step this system already relies on to be seen);
and the ink chosen for the rest fill is still the right ink on the hover fill,
because the lift moves *further* from the point where the two inks are equal.

**How it degrades.** Two limits, stated rather than discovered later. First, no
two-ink scheme can clear the 4.5 text floor for *every* accent: an accent
sitting exactly where the two inks are equal reads **4.17:1** either way. That
band is roughly relative luminance 0.16–0.21, all three shipped accents are
outside it, and buying 0.4 of a point would cost the palette its warm
near-black for pure black. Second, the derivation cannot rescue an accent that
is already illegible at rest — a near-white pick on Washi reads 1.10:1 against
the paper and its hover only reaches 1.39:1; a near-black pick on Slate reads
1.03:1 and reaches 1.60:1. In both cases the *fill* still works, because the
label follows the accent's luminance. Colours at a pole have no headroom to step
into, so the step inverts rather than vanishing, and a fully saturated primary
(`#00ff00`) spends label contrast to stay visible: 13.72 → 9.07. **The accent
picker has no floor of its own**, and giving it one is not designed here.

There is deliberately **no warning/attention color token**, and that constraint is
load-bearing: the default accent *is* amber, so an "attention amber" would be the
same hue as brand, active, and focus — urgency would be indistinguishable from
"this tab is selected". Attention therefore has to carry a **form** marker (the
flag icon on the status count, the `!` glyph on a deck key, the dot state) and may
use the accent only *in addition* to it. Tools whose accent is blue can afford a
lone orange for urgency; DevDeck cannot. Never add a warning color to fix this —
add form.

## Typography

Two families: a humanist UI sans for chrome and a mono for everything terminal-
or code-shaped.

- **heading (15px):** modal titles and section headers, ~600 weight.
- **body (13px):** the default — buttons, rows, labels.
- **small (12px):** secondary rows, toolbar buttons, hints.
- **label (11px):** uppercase, letter-spaced section titles (PROJECTS, AGENTS),
  and **form labels** - the name of a control (`Command`, `Args`, `Stored API
  key`) in `--muted`. A form label is not a chip: at micro in `--faint` it was
  the hardest text to read on a screen full of inputs.
- **micro (10px):** the floor — chips, tags, counters, and nothing that names a
  control. Nothing in chrome is
  smaller. Every UI size comes from `--fs-title/body/sm/label/micro`; a
  `font-size: Npx` literal is allowed only for display sizes (14px and up:
  empty-state headings, glyph icons).
- **mono (Geist Mono, 13px):** terminals, the SQL/HTTP editors, code, paths,
  and tabular numerals where digits must align. Terminal line-height is generous.

Inter (UI) and Geist Mono (mono) ship bundled with the app (Fontsource, no CDN
fetch), so type renders identically offline and on first launch. The terminal
(xterm) keeps its own user-configurable font — it's a workspace, not chrome.
Numeric/status surfaces (usage counters, mono status columns) use tabular
numerals so digits align in a column instead of jittering as they change.

## Layout

A slim **topbar** (ensō · active project ▾ · view breadcrumb · Run · command
pill) → the **main panel** (one view at a time, full width: the five deck views
Mission / Terminal / Browser / Editor / Tasks, `Ctrl+1..5`) → a bottom **Console Deck**. The deck is the live
control surface: agent sessions appear as **keys** grouped into per-project
strips (state shown as a dot, active key carries the accent stripe), with the
view switch, a tool cluster, and the git/status region on its lower row. Project
management (add, rename, pin, presets) lives in the project **context menu** —
on the deck strip's label, and on any project row in the `Ctrl+K` palette. It
always did: `projectContextMenu` is wired to `ProjectStrip`'s label, which is the
fact that let the switcher be deleted without losing a capability. **Pin** orders
the `Ctrl+K` palette's project list: pinned projects come first there, in the
order they were pinned, and everything else follows by recency. Pins do not
touch the File menu's Recent list, the `Ctrl+Shift+K` cycle or the deck strips,
which stay by recency or first use. There is no free drag-reorder, and project **groups** were retired for pins (2026-12): a
legacy `group` stays in `projects.json` but is no longer shown or searched.

The git/status region reports the **focused session's** directory, not the active
project's — branch, change count and pull target all follow the pane you are in,
so a session started in a git worktree says so (a `WORKTREE` classification
label) and its change count is that tree's. With no branch to show, the region
says why in `--muted` words - `reading git…`, `couldn't read git`, `not a git
repository`, `folder not found` (`deckGitNote`) - and is never blank. Clicking a deck key is therefore also
switching branch. A worktree is **not** a navigation object: it is a cwd
override on a session, visible but never a grouping key, and no persisted key is
keyed on one.

Spacing is a small, consistent scale — **xs 4 · sm 8 · md 12 · lg 16** — applied
through tokens, never ad hoc. Density is compact-but-breathable; the terminal gets
extra line-height so long sessions stay scannable.

## Elevation & Depth

Flat by default. Depth is a *style dial*: Modern Pro uses **subtle elevation**
(hairline borders + soft shadows on cards, menus, and modals); Wabi-sabi stays
nearly flat; Lacquer adds frosted glass; Neon swaps shadow for accent glow. Use
the lightest depth that still separates a floating surface from the ground —
modals get the largest shadow, inline cards the smallest.

Elevation is a token scale — `--elev-1` (cards), `--elev-2` (menus/popovers),
`--elev-3` (modals) — plus `--edge-hi`, a hairline top highlight that gives a
floating surface a tactile top edge. Each theme tunes its own shadow color and
opacity (a soft warm set for light Washi, a darker set for the dark themes);
styles still dial overall intensity on top.

### Floating layers: tooltips, popovers, menus

**Tooltips are the top-most layer, and only for a control you can see.** The
tip is portalled to `<body>` above every modal, drawer, menu and popover, and
placed by `placeFloating` (`floating.ts`): preferred side, flipped when there is
no room, clamped 8px inside the window on all four edges, laid out at its
natural width so an edge never squeezes it into a one-word column. It shows only
when its control is the top-most element at the pointer (or, for keyboard focus,
at its centre), and is withdrawn the moment the control is covered, moves or
unmounts, when any layer opens or closes, and on scroll, any key, a press or
window blur. Focus shows a tip only when a navigation key (Tab, arrows) moved
it: programmatic focus - autofocus, focus returning after Escape - never does.

**Every popover and menu dismisses the same way** (`usePopover`): it is a layer
on the overlay stack (`overlayStack.ts`), so only the top layer answers; Escape
closes it even from a focused terminal; a press outside closes it **and still
reaches what it landed on** - there is no invisible backdrop to eat the click -
except a press on a bare scrim, which closes one layer, not two; focus moves
into it as soon as it is visible and back to its trigger on close (unless the
user already put focus elsewhere); the window losing focus closes it. A
destructive confirmation is the in-app `confirm()` dialog, never
`window.confirm`, which freezes the whole renderer while it is up.

**A window opened over a menu closes the menu.** A chord that opens a window
(Ctrl+K, F1, Settings) presses nothing outside the menu, so the project menu
used to stay open over the palette and F1, above their scrim: two focus owners,
the brighter one the wrong one. A context menu now closes when any layer opens
above it (`usePopover`'s `closeWhenCovered`), and leaves focus to that window.
The layer order is one token ladder in `styles.css` `:root` - `--z-popover` 40,
`--z-drawer` 45, `--z-tool-popover` 47, `--z-under-modal` 49, `--z-modal` 50,
`--z-palette` 60, `--z-pipeline` 65, `--z-toast` 70, `--z-menu` 81, `--z-mru`
85, `--z-drop` 90, `--z-tip` 9999 - and a rule names a layer, never a number.
A menu opened from inside a window (a palette row's right-click) is
`.in-window` and keeps `--z-menu`; any other menu drops to `--z-under-modal`
while a modal or the palette is up, so even one that survived could not draw
over the scrim.

**A modal owns the screen; toasts go under its scrim.** Toasts used to sit
above every layer (z 70 over the modal's 50 and the palette's 60) and landed on
a modal's footer: "Commit all" hit-tested to a "needs you" toast, so a click
meant to commit opened a terminal and closed the review. While a modal or the
palette is open (a crashed modal's `.region-crash.overlay` counts), `.toasts`
drops to z 49: still visible through the scrim, still read out by the live
region, still counted on the deck's "wants you", but never over the controls in
use. The pipeline bar (z 65) drops to 49 under the same rule. The one exception
is a removal toast (`.toast-undo`): the open window just caused it, and its Undo
stays reachable by pointer as well as Ctrl+Z. The stack is one stacking context,
so a single toast cannot be raised alone: while it holds an Undo the whole stack
stays on top, and every other toast in it is `pointer-events: none` - it may be
drawn over a footer, but it cannot take the footer's click.

**The keyboard goes back where it was.** Leaving the palette, or coming back
to the Terminal view from any other, returns focus to the focused pane's
terminal; a jump to a session (toast, Ctrl+Shift+J, deck) focuses its pane, so
`1` or Enter answers without a click. Closing a modal returns focus to the
element focused before it, when that element still exists.

**The approval card is one object on every surface.** Mission's tile, the
Live board (Focus and Cards) and the Terminal view's active tab all render the
same `ApproveButtons` (one `answerDecision` gate in main, one 600 ms arm). The
question is printed once: where the agent's own terminal is directly below and
already shows it (a Cards card, the Terminal view), the row names who is
asking and carries the question in its accessible name and tip instead of
repeating it (`questionInTail`, on both surfaces: when the question is not in
the pane's tail, the row prints it). The Terminal view's row (`TermApproveBar`)
is a strip laid over the top-left of the terminal stage - an overlay, never a
row that resizes the pty while the agent is drawing its question - shown only
while one of the active tab's panes holds a parsed prompt. During the 600 ms
arm both buttons wear the disabled look (`aria-disabled`, dimmed, no hover),
so a click the arm swallows lands on something that visibly was not ready.

**Ctrl+Shift+J always answers.** It goes to the session waiting longest; when
every waiting session has been looked at, it goes to one still blocked on you
(the deck key still shows `!` - looking does not change what a session is),
and when nothing waits it says "Nothing is waiting on you" in a toast. Approve
is never offered in a toast: one place to answer from a glance (the tile) is
what `APPROVE_ARM_MS` protects.

A modal opened with the mouse focuses the dialog itself, not its first button,
so no focus ring appears where nobody acted; Tab enters the controls. A text
field still takes focus on open.

**One launch popover** (`LaunchOptions`) owns everything that starts something
in a project: the agent form (agent, model, worktree, Resume, Launch) and, under
it, plain buttons grouped as COMMANDS, SSH, SHELLS and PIPELINES. The terminal
bar's caret and the deck's "+" both open it; the deck's copy carries no list,
because the deck shows agent sessions only. The list is labelled groups of
buttons, not `role=menu`: a menu role promises arrow-key navigation, and this is
a form with a list under it. Do not grow a second launcher beside it.

**A split's panes each carry a header** (`PaneHead`), as a Grid card does: the
status dot, the pane's own name (`sessionLabel` - the one name the deck key,
the palette, the Live board, notifications and "Closed …" also show), the agent badge when the name no
longer says the agent, then real buttons - zoom / back to the split (open in Tabs
on a Grid card) and close. A lone pane has none: its tab names it. The focused
pane's name reads at `--text`, the others at `--muted` - a third channel beside
the 2px ring and the other panes' 0.8 opacity, never the only one.

**Deck keys compress when they do not fit, not by count** (`nextCompression`):
the row is laid out expanded, measured, and only an overflow switches it to the
compressed form - so four keys with 600px to spare keep their names. The width
that forced compression is remembered until the keys' names, statuses or the
active project change, so the row does not flap. A key's tail is the first word
of its name, with the second word added only where two keys would otherwise
read the same (`sessionTails`); two keys never show one label.

**A session's verbs live on its deck key's right-click menu** (`sessionMenu.ts`):
go to, rename, restart (only when stopped), new session in a worktree, copy the
resume command, close. A verb that cannot apply is shown off with the reason in
its own label - a menu item has no tooltip.

## Motion

A shared motion vocabulary: `--ease` (standard) and `--ease-spring` (playful
overshoot) pair with `--dur-fast` / `--dur` / `--dur-slow` (120/180/260ms) for
hovers, presses, and floating-surface transitions. Every button presses to
`--press-scale` (0.97) on `:active`. All of it is disabled under
`prefers-reduced-motion: reduce` — motion is a nicety, never a requirement to
read the UI.

Two motions are JS, out of the media query's reach, and follow the preference
through one hook (`useReducedMotion`, `reducedMotion.ts`), live: the
terminal's blinking cursor (xterm `cursorBlink`) and Monaco's caret blink and
smooth scrolling (`cursorBlinking: "solid"`, `smoothScrolling: false`). A new
JS-driven motion reads the same hook; it is not exempt because CSS cannot see it.

## Shapes

Radii step **sm 6 · md 8 · lg 12** — controls at sm, panels at md, modals/cards at
lg. Corner radius is itself a style dial: Wabi-sabi keeps the softer default,
Modern Pro tightens it (7 / 10 / 12px on controls, panels and cards).

- **Icons:** one inline-SVG line set (`components/Icon.tsx`) — a 24 grid, 1.75
  stroke, `currentColor`. No Unicode glyphs or emoji in chrome.
- **State in form, not just color:** running/idle/attention show as a dot, pill,
  or edge stripe — never color alone — so state survives any theme.

## Components

Defined against tokens so a theme/style switch recolors and reshapes them with no
component changes:

- **button / button-accent:** ghost button on `surface`; the accent CTA is the one
  filled, high-contrast action (amber fill, near-black text).
- **input:** sits on `surfaceDeep` with an sm radius; focus draws the accent.
- **panel / modal:** `surface` at md / lg radius; modals float with the deepest
  shadow.
- **section-label:** muted, uppercase, letter-spaced.
- **terminal:** `surfaceDeep` ground, mono type, generous line-height.

### Modal head

A modal whose title sits beside **controls** — a close `×`, a `refresh`, a tab
row, a segment picker — puts them in a `.modal-head`: a flex line, title first,
controls last, `justify-content: space-between`, weight 600, and a 1px `--border`
divider beneath. Eight modals use it (Review changes, Saved commands, Extend
agent, Open pull request, Environment variables, Project appearance, AI usage,
Worktrees). A modal with a bare title and no controls uses `.modal-title`
instead and gets no divider — there is no toolbar to separate.

This is here because the rule was **deleted**, on 2026-09-04, along with the
recordings modal it appeared to belong to — the same commit and the same mistake
that took `.modal-body`. For six days `.modal-head` had **zero own rules** while
eight components rendered against it, and the give-away is still in the
stylesheet: `.identity-modal .modal-head` overrides `padding: 0` and
`border-bottom: none`, i.e. it is written against a base that had both.

**Painted is not laid out.** A 96-screenshot sweep opened these modals and
reported every one "painted, in all six skins", and it was right: a head with no
rule is still a block div inside a bordered, rounded, shadowed card. What it is
not is a row. The six heads whose controls are inline rendered the `×` glued to
the end of the title text, where it reads as punctuation rather than as a
control; the three whose controls are block or flex — Review changes' button
pair, AI usage' window segments, Extend agent's tabs — dropped them onto a
second line under the title. None of that trips a "did it render" check, which is
the lesson worth keeping: **a screenshot proves paint, not layout, and a missing
flex row fails silently in a way a missing colour does not.**

Two details the restoration got right on the second pass rather than the first:

- **The original padding is not restored.** `padding: 12px 16px` belonged to a
  modal that declared `padding: 0`; five of the eight sit inside `.modal`'s own
  18/20px and would have been double-inset. `.changes-modal`, the one head in a
  `padding: 0` modal, states its own inset — as `.extend-head` already did.
- **The divider is unconditional, and it is not a scroll cue.** Every one of the
  eight heads holds a control that acts on the body, and the line is what
  separates a toolbar from the thing it acts on. It earns its keep twice over now
  that `.modal-body` scrolls: content moving under an undivided title makes the
  title look like the first row that scrolled away. `--border` on `--bg-2` is
  **1.26 / 1.22 / 1.25** — a hairline, correctly, because it is structure and
  carries no state, so the 3:1 floor for a meaningful non-text mark does not
  apply to it.

### Disabled controls

**A disabled control must still say what it is and why it is off.** Both halves,
always — the identity and the reason — and in words a stranger can read without
knowing the app.

This is a rule and not a note because of where it failed. On first run all seven
deck view keys were `disabled` with **both `data-tip` and `aria-label` null**, and
Chromium dispatches no mouse *or* focus events from a disabled button — so those
seven glyphs could not be named by hovering, by Tab, or by a screen reader, at
the very first moment of the product. The control that most needs explaining is
the one that is off, and `disabled` is precisely the state that removes every
means of asking.

What that means in practice:

- **Prefer `aria-disabled` to `disabled`** for anything a stranger might need
  named. It keeps the control focusable and hoverable, still announces
  "unavailable", and lets its `data-tip` and label be read. Guard the handler
  instead — `Enter`/`Space` on a focused button still fires a click. `disabled`
  is right only where the control needs no explaining.
- **Carry the form.** `button:disabled { opacity: .4 }` stops applying, so the
  dimmed state must be restored on the `[aria-disabled="true"]` selector, and the
  hover brightening withdrawn: a control that lights up under the cursor is
  claiming it will do something.
- **The reason is per-control, not per-group.** A single sentence on the
  container was what the deck shipped instead, and it named none of the seven
  things it covered.
- **A keyboard chord may not reach a control the pointer cannot.** The same
  condition that greys a control gates its shortcut, read from one predicate so
  the two cannot drift. `Ctrl+1..N` bypassed the deck's disabled state and moved
  the topbar to "Terminal" while the first-run panel stayed up — the app naming a
  view it was not showing.
- **Gating a chord is half the job: it must also answer.** Once gated, `Ctrl+1..N`
  returned in silence, which made a chord the app refuses indistinguishable from a
  chord that does not exist. A refused gesture owes the same answer as the refused
  click, or a stranger presses it twice and concludes the app is broken when it is
  only empty.
- **An inert control's explanation may not be withdrawn by the gesture that
  reveals it is inert.** A tooltip hidden on `mousedown` takes the reason away at
  the exact moment the click proves one is needed — and a stranger clicks before
  they hover long enough to have read it. **The click answers for itself:** offer
  the fix, not a second copy of the reason. Seven view keys that answered a click
  with nothing at all were the product's first ten seconds. Where the fix is a
  field on screen the click goes to it (an empty commit message focuses the
  message box; no lens picked focuses the first lens); where it is not (a clean
  tree, a missing folder, a git action still running) the click raises the
  reason as a toast under one key, so repeated clicks replace rather than stack.
- An `aria-label` must be **permanent**, not conditional on being enabled, and it
  must survive a visible label collapsing at narrow widths: `display: none` takes
  the text out of the accessibility tree with it.

### Active-state grammar

Every "active" is marked in **form**, and each kind of active has its own marker,
so two different actives on screen aren't ambiguous. This table is **descriptive
of the main surfaces** — the known exceptions are listed below it, deliberately,
rather than left to be discovered:

| What's active | Form marker |
| --- | --- |
| **Container** (deck key) | 2–3px accent **left stripe** (3px on the deck key, 2px on list rows) |
| **Document tab** (terminal, editor) | 2px accent **bottom underline** |
| **Segment** (Edit/Split/Preview, AI/normal, panel mode switchers) | `--seg-tint` fill **+ font-weight 600** |
| **Focused pane** in a split or the Grid | 2px full-strength accent **inset ring**; the other panes' terminals step back to 0.8 opacity (a second channel that does not depend on the accent's hue). A lone pane keeps the quiet 1px / 35% ring |
| **Line being acted on** (a diff row in Changes) | 2px accent **inset left stripe** on the row |
| **Selected list row** (the Changes file list, the palette) | 2px accent **inset left stripe** plus the `--bg-3` fill; the fill alone is hover |
| **Setting reached from the palette** (a Settings form row, `.setting-target`) | 2px accent **inset left stripe only** - no fill, no radius: a form row is not a list row, and a filled block mid-form reads as hover. **One-shot**: set once on arrival, never re-applied by revisiting the section, and cleared on the next `pointerdown`, `keydown` or `wheel` inside Settings. Static (no flash), so it holds under reduced motion; forced colours restate it as a `Highlight` outline |
| **Chosen card** (Settings theme/style, Remote's Network cards) | 2px accent **ring** (border + 1px inset) **plus a `check` icon** in the corner, and `aria-pressed` (Network: `role="radio"` + `aria-checked`, see below); Modern Pro restates the ring beside its card elevation. A risky Network card keeps its `--danger` left stripe under the ring |
| **Chosen segment / choice button** (any single-choice group: expiry, run mode, theme and style cards) | its form marker above **plus `aria-pressed`** on every button of the group, so the choice is exposed and not only drawn. Remote's Network cards and Device expiry are a `role="radiogroup"` of `role="radio"` with `aria-checked`: one Tab stop on the chosen option; the arrows (Home/End) move focus only and Space, Enter or click chooses, because choosing has side effects (a rebind to every interface, idle devices dropped) that must not happen on the way past |
| **Chosen swatch** (project identity colour) | 2px `--text` **outline ring**, offset 2px; **dashed** when the colour is the automatic one. Keyboard focus keeps the accent ring, and a focused chosen swatch adds the `--text` ring one step further out |
| **Current view with no key of its own** (none today) | the **More** key takes the view keys' 2px underline (`.deck-tool.on`). Derived from `DECK_VIEWS`, so it is dormant while every view has a key and returns by itself if one is demoted |

**The palette's Settings group.** Once something is typed, `Ctrl+K` lists a
row per Settings section (`Settings: Terminal` - the prefix stays, because the
title alone would read as a view) and a row per setting (`Terminal font family`,
with just the section name, `Terminal`, as its meta - the group already says
Settings). The group comes last, never ahead of sessions, projects or commands,
and takes the cursor only when nothing above matched better than scattered
letters. Picking a setting opens Settings at its section - switching to it even
if Settings is already open elsewhere - focuses the control and sets the target
mark above. Settings keeps no search box of its own: the palette is the one
launcher.

A segment needs *both* the tint and the weight. The tint alone cannot carry it:
18% accent over Washi's ground is 1.2:1, and even a 100% accent fill is only
2.9:1, so on the one light theme a tint never clears the 3:1 floor for non-text
UI. The weight is the part that survives; the tint is a hue cue on top.

Fill-shift to `--bg-3` accompanies some actives, but should never be the *only*
marker — a surface change alone reads as hover, not selection. Style layers may
substitute a stronger idiom (Bauhaus fills the tab with accent; Neon/CRT/Aurora/Neo
swap the underline for a glow ring; Kinetic springs its own underline in and drops
the base one).

**Known exceptions** — real today, not endorsed. Fix opportunistically; don't cite
them as precedent:

- `.deck-view.on` (the main view switcher) uses the *document-tab* underline. It's
  a segment by shape but selects the main view, so the tab idiom is arguable — it
  is called out here rather than silently contradicting the table. The deck's
  **More** key (`.deck-tool.on`) takes the same underline while the current view
  has no key of its own, so "where you are" stays one idiom on the bar. Tasks,
  the one view that needed it, became the fifth key in the ideas round.

  Two exceptions that were listed here are gone: `.deck-key.active`'s second
  axis (the 14% accent tint) and the accent *fill* on `.ov-seg button.on` /
  `.usage-windows .btn-min.on`. Both were struck by the accent budget above.
  A third is gone with its element: `.switcher-card.active` marked the active
  project with a `--moss` ring — the semantic success colour standing in for an
  active state — and the project switcher was merged into the palette on
  2026-09-14. Two more accent spends went with it: `.switcher-card-group`'s
  `--accent-soft` group label (a group name is a fact, not an act) and
  `.card-attn`'s bare accent `●` (2.92 on Washi's `--bg-2`, and a dot borrowing
  the status vocabulary's shape for a different meaning). The palette's project
  row carried the same fact as `⚑ n want you` until the ideas round; it now
  carries the **unread marker** (below), the one per-project form shared with
  the topbar and the MRU overlay.
- On/off **toggles** (`.icon-action.on`, `.net-toggle.on`, …) are marked by border
  or text color only. The table has no axis for toggles; that's a gap in both.
- Menu/keyboard-cursor highlights (`.mention-item.active`) intentionally share
  their rule with `:hover` — a transient cursor, not a persisted selection.
- The Settings selected-card **`check`** is an act-of-choosing mark, not a check
  result. The `check` reservation below covers *phase marks* only.

**At rest in `--muted`, accent on hover:** launch-card icons on the terminal
launcher are `--muted` (`--faint` when the card cannot run) and take the accent
only on hover, where it is an act. Facts that used to borrow the accent now use
ink: the AI-usage cost total and the editor's unsaved dot are `--text`, and the
editor tree's git letters (M / N / D, a `•` on a collapsed folder) are `--muted`.

### Diff row stripes

Rows of the Changes diff that can take a comment use the list-row stripe at
**line** scale: a 2px `inset` left box-shadow, so it never shifts the code and
sits on top of the `+`/`-` row tints in every skin. One axis, three values:

| Row state | Stripe | Form that also carries it |
| --- | --- | --- |
| Hover (you can act here) | `--border-strong` | pointer cursor |
| In the range being commented (where you are, one range per diff) | `--accent` | the comment box opens under the range, with its own accent left border |
| Has a queued comment | `--muted` | the comment itself is drawn under the row, with edit / remove |

The stripe is never the only carrier: selection and "commented" each come with
a box under the row, so the state survives a colour-vision difference and the
light theme. Diff text is set with `font-variant-ligatures: none` — code is
shown as typed, in every skin. Known gap: the rows are mouse-only; keyboard entry
(a roving tabindex on `.diff`, arrows to move, Enter to comment, Shift+arrows to
extend) is a filed follow-up, not a precedent.

### The Changes list

Each row is the file name first (it never shrinks), its directory before it in
`--faint` (it gives way first), then the status word, the size, and the staged
slot.

- **`modified` is the unmarked tier.** Most rows are modified, so the word on
  every one of them was noise beside the rows that differ. `new`, `deleted`,
  `renamed`, `copied` carry a word (the tint only repeats it); a modified row
  carries none, and an `sr-only` span says "modified" to a screen reader. The
  porcelain code stays in the word's tip.
- **Size is a fact, not a state:** `+n −m` per row in `--faint` mono, tabular
  figures, no tint (a big change is not a bad one). `?` is a file that could not
  be counted, never a zero. The head carries the total beside - not inside - the
  dialog title, with only the figures in mono and the words in the UI face;
  "lines not counted" when the count failed, "some not counted" when part did.
- **The staged dot has a fixed slot on every row**, filled only when staged, so
  the figures keep one right edge down the list.
- **A missing folder gates the Changes window, Review with agents and the
  Mission row's git line.** Their actions are aria-disabled with the reason in
  the tip; the one act offered is **Locate…**. A successful Locate moves an open
  Changes window to the found folder; it never re-reads the one that is gone,
  and the head shows no total while the folder is missing.

### The dead terminal bar

A pane whose process has ended shows the dead bar. Its accent follows the fix:

- **Restart takes the accent only after a normal exit** (`restartIsAct`). After
  a fast fail it would only fail again.
- **The shell itself was the fault** (killed at start - an antivirus - or not
  found): **Terminal settings** takes the accent, and Restart and Resume are
  ghosts.
- **The folder is missing:** Locate… is a ghost here, because the folder
  banner's Locate… already holds the frame's accent for the same act.
- The dead pane's cursor takes the ground colour: a blinking cursor in a pane
  that takes no input claims a live shell.

### Mission tile state chip

A different axis from the table above — not a selected control but a tile
*reporting its own status* — so none of the table's rows fit it and it isn't
folded into that table. Recorded here for the reason the badge tiers below get
their own listing too: a fixed vocabulary is only worth having if the next
person can look it up instead of inventing a ninth glyph.

One Mission tile carries exactly one chip, first-match-wins
(`resolveTileState` in `tileState.ts`). Four tones, and a glyph fixed per
state so the two axes read independently — tone says how loud, glyph says
which:

| Tone | Spends | States (chip · glyph) |
| --- | --- | --- |
| `attention` | the accent | `NEEDS YOU` · `●`, `ASKING` · `◆` |
| `warn` | `--clay`, dashed border | `STALLED` · `⋯`, `EXITED n` · `□` |
| `neutral` | `--text`, no color spend | `CHANGED` · `▤`, `WAITING` · `◇`, `WORKING` · `▶` |
| `quiet` | `--faint` | `QUIET` · `–`, `NOT RUNNING` · `○`, a clean `EXITED` · `□`, `AGENT EXITED` · `□`, `COULDN'T CHECK` · `?` |

`AGENT EXITED` is the refusal's word made state. When Approve is refused with
"the agent has exited", main has established the agent is gone while the shell
that hosted it lives on - positive evidence: the probe saw a known shell with
only shells, console hosts and its own helper attached. A probe that could not
tell (a WSL pane, whose agent is a Linux process it cannot see; a timeout; no
tasklist) refuses too, nothing is typed, but it says "DevDeck couldn't confirm
the agent is running" and records nothing: the pane keeps its state and its
counts, because the agent may well be asking. Only the positive fact is
recorded; without a record the session fell back to the shell's
idle reading and the tile said `WAITING` with a Reply box one refresh after the
toast said there was nothing to answer. The refusal is recorded (`agentGone`)
and outranks every live-agent state: the chip is the quiet exit form, the dot
reads not running, and no count - strip, sentence, wants-you - includes it. It
ends only on a fact that refutes it: a new prompt on that pane, typing into it,
a hook fact from its agent, main typing into it after seeing the agent alive,
a restart or a close.

`--clay` and `--accent` sit within a hair of each other in both Sumi and
Washi — the same collision `.mission-tile.stalled`'s dashed-vs-solid rule
above already exists to route around — so `warn` never leans on hue to clear
`attention`: it is the chip's only dashed tone (`.mtile-chip.tone-warn`), and
`□` (`EXITED`) is the only glyph that spans two tones, because the
process-exited fact is the same at any code and only the tone says whether it
mattered. The chip and the dead bar print the same string (`codeShort` /
`codeLabel`, `termExit.ts`): decimal for 0-255, hex for a Windows status -
`EXITED 0xC000013A` on the tile, "exited with code 0xC000013A" on the bar,
never the signed `-1073741510` nobody can read or search for.

`WAITING` keeps `neutral` — no color spend — and the deck key status dot
section below now agrees with it: that state's dot is a `--text` hollow
**diamond**, not an accent ring. The two used to contradict each other inside a
single tile, which rendered the chip and the dot 20px apart. **One rule, stated
once: only `attention` spends the accent on a session's status.**

For `WAITING` the agreement is now on **shape** as well as on token: this table
fixes `◇` as its glyph while the dot 20px away was a circle, so the tile said
one state twice in two shapes. It says one shape twice now. That is not a rule
about the whole vocabulary and must not be read as one — `▶` (`WORKING`) and
`□` (`EXITED`) still name their states with a shape the dot does not use, and
they should: a chip has room to be specific about which of several exits or
which kind of work this is, and the dot has 6px and five forms. Where a chip
glyph and a dot form *can* be the same shape for the same state, they are.

`attention`'s own two states share a tone, so `NEEDS YOU` and `ASKING` separate
by the chip's *words*, not by `●` vs `◆` — at the chip's actual size (9px) a
filled circle and a filled diamond are not reliably told apart at a glance.
That pair is legible by text, not by form, and should not be read as a second
instance of the dash trick above.

Washi was the theme this file's own contrast math flagged (a 100% accent
fill over Washi's ground was 2.9:1): `tone-attention` and `tone-warn` chip
text measured 2.9:1 and 3.4:1 against `--bg-2` there, under the 4.5:1 text
floor. Since audit 2 both clear it (`--accent` 5.34, `--clay-ink` 5.68), and
the test holds every accent preset to 4.5 as ink. Consistent with why actives are told not to lean on
tint alone in Washi — the chip is small set text, so it carries more of that
shortfall than a fill would, and does so by word and by the warn tone's dash
rather than by clearing the ratio.

### Deck key status dot

The deck is the surface that is always on screen and Mission is not, so the 6px
dot on a `.deck-key` carries the same question the tile answers in words. Four
forms for four live states, plus one for no process at all — and the forms do the
work, because `--clay` and `--accent` sit within a hair of each other in Sumi and
Washi and the accent is a user choice that can be set to either:

| Dot | Means | Form |
| --- | --- | --- |
| `status-idle` | resting | filled `--clay`, faint |
| `status-working` | mid-turn | filled `--clay`, full (+ opacity pulse) |
| `status-waiting` | finished a turn, your move | **hollow** `--text` **diamond**, static |
| `status-attention` | asking | filled `--accent` + a static 3px halo, plus the `!` glyph |
| `status-not-running` | nothing is running behind this tab | a flat `--muted` **bar** |

**Only `attention` spends the accent, and that is the whole accent rule for
status.** `waiting` was speced as a hollow `--accent` ring, which put two
statements about one state on one Mission tile: the chip tier above gives
`WAITING` the `neutral` tone — "`--text`, no color spend", because *a live
question is what the accent is saved for* — and `MissionControl.tsx` renders
that chip and this dot 20px apart. They now read the **same token**. The tile
makes one statement, and the accent still points at the one session that cannot
continue without an answer rather than at every session that has stopped.

Two other things fall out of that, and both were defects:

- **Contrast.** The accent ring measured **2.92:1** on Washi's `--bg-2` — below
  the 3:1 floor for a non-text mark, and the weakest mark in the app at 1×. No
  per-theme accent value could have fixed it, because **the accent is a user
  choice**; whatever ships, someone can pick a cream. `--text` is by definition
  the ink a theme paints its ground *against*, so the ring clears the floor in
  every theme for every accent: **14.9:1 Slate · 12.1:1 Sumi · 14.3:1 Washi**
  (on `--bg-2`, audit-2 palette).
  A badly-chosen accent can now cost you the *nag* (the deck key's breathing
  edge), never the classification.
- **Motion.** The mark is **static**; the halo went with the breathing. So
  `attention` is the only dot with a halo and `working` the only dot that moves,
  each form is unique on both axes, and `waiting` reads identically in a still
  frame and in motion. The accent still marks a waiting session on the deck, but
  only on the **nag** channel — `.deck-key.key-waiting`'s breathing edge, which
  `key-seen` takes away — never on the mark that says what the session *is*.

The pair this most had to survive — `waiting` against `working` — comes out
*better* separated by ink, not worse. `--accent` vs `--clay` measured 1.32:1
(Slate), 1.01:1 (Sumi), 1.15:1 (Washi): hue was contributing nothing, and
hollow-vs-filled was already doing the entire job. `--text` vs `--clay` was
**2.27:1 · 2.27:1 · 2.93:1**; on the audit-2 palette it is **2.24 · 1.57 ·
4.04** — Sumi's clay became a pale terracotta to separate it from the accent
(ΔE 2.2 → 9.1), which brings it closer to `--text` in luminance. The form
carries the distinction and is what the grammar rests on; the ink was never
asked to.

The one pair that stays ink-identical is a **seen** `waiting` mark (`--muted`)
against a `working` disc (`--clay`) — 1.05:1, 1.02:1, 1.33:1 — and it is told
apart the way this whole table is told apart, by form: a hollow diamond against
a filled circle.

**Why a diamond and not a ring.** `--text` fixed the contrast and created one
smaller problem. A hollow **circle** of text ink, 4px left of a `--text`/600
session name on the same baseline, *is* a typographic bullet — `◦` is a bullet
character — and it was read as a leading bullet before the title rather than as
a status, on Mission's tiles, on the active deck key and on Overview's focus
header. A status mark that reads as decoration has stopped being a status mark.
Ink cannot fix it: `--text` is the most contrast a theme has, and the accent is
exactly what was taken away for measuring 2.92:1. So the fix is **form** — no
bullet glyph is a diamond. The 6×6 box and the 1.5px ring do not change (the
hole is the same 3×3); only the corner radius (1px, as on the `not-running`
bar) and a static `rotate(45deg)` do. That costs no token and nothing under
`prefers-reduced-motion`, because a transform is not motion. The rotation grows
the mark's painted extent to 8.49px inside a 6px slot, which is deliberate and
precedented on this same element: `attention`'s 3px halo has always painted
12px of extent in the same containers, the tightest of which is the deck key's
6px gap. Contrast is unchanged by rotation — **14.91:1 Slate · 12.06:1
Sumi · 14.25:1 Washi** on `--bg-2`.

**A parsed prompt is a question.** `keyStatusFor` raises a live `waiting`
session to `attention` when main holds a decision for it (a numbered menu, a
y/n), because the tile's chip already says `NEEDS YOU` with Approve / Deny 20px
away; the dot, the key's `!`, the tab and the strip used to keep saying
`waiting`. A store token (`decisionEpoch`) repaints them when a decision lands.

`not-running` is **derived, never stored**: `deckKeyStatus` (`deck.ts`) reads
`hasProcess` — the same predicate behind Mission's "N running" count and its
`NOT RUNNING` chip — so the deck cannot describe a session differently from the
tile. It is a *bar* rather than a dot because every other form already means
alive (a filled circle = running, a hollow diamond = your move), and a restored
session used to
paint `status-idle`, the resting form of a live agent, on the one surface you
never look away from. It never spends the accent: the act it needs lives in the
pane's own Start gate.

**Every surface that says something about a session reads the derived status**,
through one resolver (`useKeyStatus`, whose only job is to carry the `paneHold`
subscription into `deckKeyStatus`). That is eleven surfaces, not one dot: deck
key, terminal tab strip and grid card, Mission tile (dot *and* left border),
Overview card / rail row / collapsed mini-strip, the usage panel's `Running now`
rows, board cards, the composer's target list, and the palette's session rows —
which since the 2026-09-14 merge render the real `.tab-dot` in all five forms and
the shared `StatusFlag` word, rather than the prose suffix (`" - needs you"`)
they used to concatenate into a title. A raw `status` in any of them is
a claim about a live agent — `status` is what the agent last *did*, and it
outlives the process that did it.

**And every one of them now shows all five forms.** The terminal tab strip used
to read the derived status and then discard one of its values: `tabDotStatus`
(`deck.ts`) reduces a tab's several panes to one dot, and `waiting` fell through
to `idle` — the resting form of a live agent, painted on a session blocked on
your answer, on the surface you use to move between panes. It was left as a
known gap for a designer to rule on, on the grounds that granting the mark would
put a *breathing* dot on the tab of every session that finished a turn. That
reason expired when the dot went static: a hollow diamond carries **less** ink
than the filled disc the tab was painting instead, so granting it makes the
strip quieter, not busier. There is no three-form tab strip. A vocabulary that
drops exactly one of its five values on exactly one surface is not a smaller
vocabulary, it is an exception nobody can predict.

`tabDotStatus`'s ladder is `missionTail`'s `RANK` order — attention, waiting,
working, idle, then nothing-running — and a test asserts it stays that order. A
tab dot that ranked its panes differently from the order Mission and Overview
*sort* by would be the same surface-disagreement defect the derived status
exists to prevent.

Two consequences beyond colour, because a dead session must also stop being
*actionable*:

- **A prompt is only relayed by a live session.** `promptFor` takes the derived
  status, so Approve / Deny cannot appear under a question nothing is listening
  for. Overview offered both buttons on a `not-running` row.
- **A dead session is not a send target.** The composer lists it (it is real, and
  hiding it moves the confusion) with the flat `--muted` bar, a disabled
  checkbox, the words `not running`, and no hover fill — three forms, because one
  of them is 6px. Its quick-select presets skip it too; `Idle` used to select
  exactly the dead ones.

**The acknowledgement axis is separate from all of this, and lives on the KEY.**
`seen` (`store.ts`) records that you have looked at or answered a session; it is
read by the wants-you count and by two CSS rules, and by nothing that decides
what a session IS. Both rules dim the *nag* and leave the *state* at full
strength:

- `.deck-key.key-waiting.key-seen` — the breathing edge stops and goes, and the
  dot's ring drops from `--text` to `--muted` **keeping its hollow form**, so it
  still says `waiting`.
- `.deck-key.key-attn.key-seen .claude-attn` — the `!` drops to `--muted` and
  from 700 to 500 weight; the filled accent dot and its halo still say `asking`.

**The line a `seen` rule may not cross is the dot's FORM, not its ink.** Form is
what classifies — filled = alive, hollow = your move, bar = nothing running — and
a `seen` rule that changed it would put a visibility-derived fact back into what
a session *is*. Ink is loudness, and dimming it is what the `!` rule above has
always done.

Ink alone has to carry it for `waiting`, because it is all there is: that state
has one mark and no second glyph to thin. It carries by a wide margin —
`--text` vs `--muted` is **2.15:1** (Slate), **2.22:1** (Sumi), **2.20:1**
(Washi), against **1.25:1** for the shipped `!` precedent's `--accent` →
`--muted` in Slate, which is why that one also changes weight. The seen mark
shares its ink with the `not-running` bar and is told apart by form, the same way
every other pair on this table is: a 6px hollow diamond against a 6×2px flat
bar — a wider separation than the circle it replaced.

This is a *correction*, not the original design. Acknowledgement on a waiting dot
used to be `animation: none` and nothing else, so at the breathing keyframe's
rest point a seen and an unseen waiting dot were **pixel-identical** — the axis
existed only while you watched it move. It was statically distinguishable under
`prefers-reduced-motion` and not under normal motion, i.e. the guarantee
backwards, and it gave up the "must survive a still frame" bar that the hollow
ring was promoted out from behind `prefers-reduced-motion` to meet.

A fresh bell re-raises the loud form by itself, because `setStatus` clears `seen`
on a new attention transition.

The same axis governs **counts**, and a count now excludes two different things
for two different reasons: a session with no process (nothing is there) and a
session you have already looked at (acknowledged, still unanswered). Only the
first changes the dot. The per-project unread marker (`unreadByProject`, over
`wantKinds`) applies both, and a third axis of its own - the visit; its `terms` / `agents` numbers
apply neither, because those count what *exists* and claim nothing about it.

### The blocked-on-you word

**A 6px mark is enough only where a nag channel already exists.** The deck has
one — `.deck-key.key-waiting`'s breathing accent edge, and the `⚑ N want you`
control on the bar — so the deck key can carry `waiting` on the dot alone.
Mission has one too: the tile prints the state in words, `WAITING 13s`, 20px
under its dot. **Overview has neither**, and its session heads set the name in
`--text`/600, which is where the mark also read most like a bullet. When the
waiting dot stopped breathing, a waiting session on Overview's focus header and
on a grid card was one static 6px mark and nothing else — no word, no chip, no
motion — on a surface a user may well be looking at when an agent starts
waiting on them. That is the product's core promise going unserved on the screen
built to watch several agents at once.

The fix is a **word**, not a fourth marker. DESIGN.md prefers a word to an
encoding, these heads have room for one, and Overview's rail row had already
shipped both words since it was written — so the two heads that were silent say
the same thing in the same words rather than inventing something new:

| Derived status | Word |
| --- | --- |
| `attention` | `needs you` |
| `waiting` | `waiting for you` |
| anything else | nothing at all — the marker only ever *adds* |

`.ov-flag`, one component (`StatusFlag`) on all three heads, so they cannot come
to describe one state differently. `--text` at weight 600 for **both** states,
and **the accent is not spent on this line at all**: the accent's marker on an
attention head is the `!` glyph immediately to its left, and colouring the word
as well was the same spend twice. It was also the last `2.92:1` mark of that
family — `--accent` on `--bg-2` in Washi, at 9.5px, i.e. a word too faint to
read set in the one colour that exists to be noticed. As `--text` it measures
**15.03 / 12.17 / 9.82** on `--bg-2` and **16.03 / 12.87 / 10.73** on `--bg`
(Slate / Sumi / Washi), and `waiting`'s own former `--accent-soft`
(10.03 / 6.69 / **4.11**) goes with it — which is what finally makes the head
agree with the dot: one token for one state. `attention` still outranks
`waiting` on this line, by the `!` beside it and by the words themselves.

`not-running` deliberately has no word here. Nothing in there is listening, and
the flat bar plus the pane's own Start gate is the whole of that story.

### The deck bar, and its wants-you control

**The bar reads left to right in the order the questions arrive:** where am I
(the five view keys, `Ctrl+1..5`) → what needs me (`.deck-wants`) → facts about
the repo (`.deck-status`: branch, pull, changes, identity, remote) → tools
(`.deck-tools`: Scripts, Settings, More). It used to put the tools between the
keys and the facts and the wants-you count at the far right end, so the eye had
to cross the whole bar to reach the only number on it that changes what you do
next. DOM order is visual order, so the tab order agrees with the reading order.

**The wants-you control is the aggregate form of the word above.** Same rule,
one scale up: the per-session heads say `needs you` / `waiting for you` for one
session; this says how many want you across every project, off the same
`wantsYou` predicate Mission's header counts, so the two cannot disagree.

| Count | Renders |
| --- | --- |
| 0 | nothing at all — the marker only ever *adds* |
| 1 | `⚑ 1 wants you` |
| n | `⚑ n want you` |

- **Zero renders nothing**, which is why it can be a word rather than a badge:
  there is no `0 want you` to learn to ignore, and its mere presence is the
  signal. A bare digit does the opposite — it vanishes at zero *and* never
  teaches what it counts, which is what the old corner glyph did for a year.
- **"Want you", not "waiting" or "needs".** Those two words are spent on the
  per-session heads, where they distinguish a bell from a finished turn. The
  aggregate sums BOTH mechanisms, so borrowing either word would name one and
  lie about the other.
- **The accent is on the flag, never on the word.** Same spend-once rule as the
  blocked-on-you word: the flag glyph is the marker, the word is `--text`/600.
  `--accent` at 12px on Washi's `--bg` is the 2.92:1 mark this system removed.
  It is the bar's one Tier-3 accent — the active view key's 2px underline is the
  other, and no third accent is added.
- **It is one control carrying the state and the act it invites** (the
  `.sb-pull` precedent): clicking it opens the session that has waited longest,
  and the tip says so. Because it *offers* a door, it has to be able to find out
  there was none — the store's jump reports whether it moved, and the control
  says so rather than answering a click with silence. A stall counts here and
  has no pending turn to open, so that is not a hypothetical case.
- **Nothing here moves.** The deck's nag is the key edge; a second breathing
  thing on the same bar would be the additive mistake.
- **The strip count and Mission's sentence are this number, split.** A project
  strip says `1 needs you · 1 stalled · 1 waiting for you · 1 working` and
  Mission says the same in a sentence; both are built by `summarizeSessions`
  (`sessionSummary.ts`) over `tallySession`, the verdict plus `wantKind`, so
  the strips' wants sum to the bar's count and a seen session drops out of all
  three at once. One exception, in words: a seen QUESTION keeps NEEDS YOU and a
  live Approve on its tile, so the strip counts it with the questions and names
  it - `2 need you (1 seen)` over two NEEDS YOU cards, never `1 needs you`. The
  parenthesis is exactly what the bar's number leaves out. "Possibly" appears only on a hand-back DevDeck inferred from
  silence; a bell or a parsed prompt is the agent asking and is stated as a
  fact. One frame once said `NEEDS YOU`, `3 waiting for you`, `three possibly
  waiting on you` and `3 want you` about the same sessions.

**No responsive collapse.** At five keys the bar cannot overflow the window's
own 900px minimum (keys ~440 + wants ~110 + three tools 88 + 20 padding + 40 of
gaps ≈ 698, against a status region needing 139 - 837 in all), so the `max-width: 959px`
rule that used to drop the verify keys' labels was **deleted** rather than left
as a branch that can never fire. A rule nobody can trigger is a rule nobody can
trust. The `.deck-view.group-start` hairline went for the neighbouring reason:
with four keys the supervise-then-verify order is carried by the order itself.

### Unread marker (other projects)

The deck's keys show the active project only, so an agent blocked in another
project used to be visible only on Mission or the Live board. The **unread
marker** says so where you choose a project: a **6px filled `--accent` dot and
the count** in `--text`/600 (`UnreadMark`, `.proj-unread`). One component on
three surfaces, so they cannot disagree:

> **Why `--accent` and not an attention colour:** the brief asked for "the
> existing attention token", and there is none - attention is shown in form
> (dot, pill, stripe), never in a colour of its own, so one accent survives all
> six skins. The dot is the accent because it is actionable (it leads to a
> project that wants you); the fact, the count, stays in `--text`. Keep it so
> unless an attention token is ever added to `themes.ts`.

| Surface | Count |
| --- | --- |
| Topbar project button | the sum over every project but the active one |
| `Ctrl+K` palette project row | that project's count; never on the current row |
| MRU overlay row | the same, per row |

- **What counts** is `wantKinds` (the deck wants-you control's own set) in a
  project other than the active one, that started wanting you **after your last
  visit** there. A visit is a timestamp the store writes on both ends of a
  switch (`projectVisitedAt`); it changes this count and nothing else - never
  what a session IS. A want with an unknown start counts only in a project you
  have not visited this run.
- **Form:** the dot has **no halo**, which separates it from a single session's
  `attention` dot; the count beside it is what survives Washi (`--accent` as a
  mark on `--bg-2` is 2.92). It is not a filled count badge - there still is
  none - and nothing renders at zero.
- It replaced the palette row's `⚑ n want you`, which counted attention only and
  ignored visits, and so would have shown a different number from the topbar's
  for the same project.

### MRU overlay (Ctrl+Shift+K held)

The Alt+Tab idiom. Holding Ctrl+Shift+K for **150ms** paints a centred list of
projects in MRU order (`MruOverlay`); each K advances the selection, releasing
**Ctrl** switches, **Esc** (or the window losing focus) stays put. A tap shorter
than the delay commits without painting anything, so the one-tap flip never
flashes. Nothing moves behind the overlay until release - the walk no longer
moves `activeId` per tap.

- **No scrim**, `pointer-events: none`: it is a readout of a held chord, not a
  modal.
- **Row:** identity chip, name (`--text`/600), parent folder (`--muted`, the
  part that tells same-named projects apart), `current` as a muted word, and
  the unread marker. The selected row is a list row's active idiom: **2px
  `--accent` inset left stripe plus `--bg-3`**.
- Fades in over `--dur-fast`; no animation under `prefers-reduced-motion`.

### Badge tiers

Distinguished by *treatment* rather than color, so urgency is never confused with
identity:

- **Outlined** micro-pill — **identity**, never urgency (agent/model names, on
  `--clay`). Outline marks it as "this is *what*, not *how urgent*".
- **Bare uppercase** micro-label — **classification** (`--faint`, letter-spaced).
  One documented departure: `.sb-worktree` on the deck bar takes the tier's
  *shape* and `--muted` rather than `--faint`, because `--faint` on `--bg-2`
  measures **4.25 (Slate) · 4.25 (Sumi) · 4.13 (Washi)** — under the 4.5 text
  floor for a small label on the row you never look away from. `--muted` on
  `--bg-2` measures **6.98 · 5.49 · 4.46**; Washi's 4.46 misses the floor by
  0.04, which is a pre-existing property of `--muted` on that ground and must
  not be patched with a literal. The departure is one chip, stated here rather
  than discovered later, and costs no new token.
  Its **second** use is `.deck-tool-new`, the `NEW` word on the deck's More
  button while an Ideas report is unread — same bar, same ground, same reason.
  Its **third** is `.ch-ai-label`, the `AI` word before the Changes modal's
  agent buttons, on the modal's `--bg-2` (it was the accent: a label, not an act).
- **Tint fill + weight** — **active segment** (see above).
- **Accent fill** — Tier 1 of the accent budget: the primary CTA
  (`button-accent`), and `✓ Approve` on a Mission tile or an Overview card,
  which is the act the product exists for. If something is filled, it is the
  thing to act on; a fill that is not an act is a bug.

Attention/urgency is **not** a badge tier — it is form plus the accent: the
accent flag beside the deck bar's wants-you word (`.deck-wants`), and a bare `!`
glyph on a deck key. There is no filled count badge in the app.

### Risk marker

Some choices aren't destructive actions but are still the riskier of several
options sitting side by side — a launch preset running with permissions
bypassed, a network bind that exposes the machine wider than the alternatives.
These carry a **2–3px `--danger` left stripe** (border or inset box-shadow) plus
full-`--text` description color where the option would otherwise be muted, so
the risk reads in form as well as color rather than depending on someone
noticing which one they picked. This is not the ok/danger *semantic* pairing
above — nothing failed and no button destroys anything — it's a distinct axis:
"of these options, this one is the one to think twice about." Used on
`.launch-card-unsafe` / `.agent-menu-unsafe` (a preset launched with
`--dangerously-skip-permissions`) and `.bind-option.warn` (the "Local network"
and "Auto (legacy)" remote-bind choices, next to the safe "Tailscale" option).

The same stripe marks a risk stated **in a sentence** (`.settings-hint.risk`:
2px `--danger` left stripe, `--text` ink): remote access can run commands on
this machine, a link that travels unencrypted, a server still bound wider than
chosen. **The stripe is the warning's form - never a `⚠` glyph.** U+26A0 is
pictographic and falls back to colour emoji on Windows depending on the font,
so it is neither on-system nor reliable. A risk note sits **where the decision
is made** (directly under Enable), not at the end of the section it governs.
A *condition* (notifications unavailable, a tunnel down) is not a risk and
keeps `.settings-hint.warn`.

### Attribution marker

A number that looks like money must say whether it is a **receipt** or an
**attribution**. DevDeck prices a run by summing the agent transcripts under a
project's directory inside the run's time window, so when a second session shared
that directory the figure covers both runs and belongs to neither. Such a figure
carries a `~` prefix plus a **dashed rule** under it (`.usage-run-cost.approx` in
the usage panel's Runs section) and is set in `--muted` — the `~` and the rule are
the form, the color is only reinforcement, so it survives a theme that flattens
muted toward text. Attributed figures are never summed into a total; the total
states how many rows it left out, in words, beside itself.

This rule is **not** part of the active-state grammar above and must not be read
as precedent for it: it is 1px and **dashed**, never accent-colored, and it sits
under a *static figure* rather than a control — deliberately distinct from the
2px solid accent underline that marks an active document tab. A dashed rule says
"this number is qualified"; a solid accent rule says "this thing is selected".

**Extended to a qualified count** (`.board-tally-floor`, the Task board's activity
tally). When a card's transcript was too large to read in full after a restart,
its files and commands are a floor, not a count: the line leads with the words
`at least`, and the two counts take the same 1px dashed `--border-strong` rule.
The word carries the meaning, and the rule is the non-colour reinforcement, as it
is under an attributed cost. Exact values on the same line (elapsed time, the
check result) take neither.

### Command presence marker

A launcher card says what a control **will do**; this marker says whether it
**can do it at all**. Three states, and the third is the reason the grammar
exists: `not on PATH`, `unchecked`, and `no command set`. A card DevDeck
resolved successfully is left alone — a healthy launcher does not grow by a
pixel, so the marker only ever *adds*, and its absence is the honest default
while a check is still in flight.

Three channels, none of them hue:

- **The icon desaturates.** `filter: grayscale(1) opacity(0.6)`, not `color`.
  `color` does not mark an emoji-presentation glyph — it paints its own colours
  and ignores the property — so a preset whose icon is a bolt kept a
  full-strength accent-looking icon while the computed style claimed `--faint`.
  Anything that marks an icon in this app must survive a glyph that brings its
  own colours.
- **A 1px dashed rule** under the command, reading the same way as the
  attribution marker above: *this value is qualified*. Extended here from a
  static figure to a pill and an input mark; still never accent, still never
  solid, so it cannot be confused with the 2px solid accent underline that
  means "selected".
- **The word**, in a `.probe-tag` pill: `NOT ON PATH` or `UNCHECKED`. The word
  is what survives a theme whose `--border` is nearly invisible against
  `--bg-2` (Washi is ~1.25:1), which is why there are three channels and not
  two.

**`unchecked` is not a weaker `not on PATH`.** It means DevDeck could not read
the shell's PATH, so it checked nothing — and it therefore **keeps the accent
icon** and takes a *solid* pill border, because nothing about that card is
qualified; only our knowledge is. Rendering the two the same way is the failure
this grammar exists to prevent: absent, unknown and zero are three states.

**A marker is not a gate.** A `not on PATH` card still launches, because a PATH
walk cannot see a shell alias or a function — refusing would make DevDeck refuse
something that works. The single exception is `no command set`, which is a fact
about the preset rather than an inference about the machine; it uses
`aria-disabled`, never `disabled`, so the click that goes to fix it still fires.

Copy is part of the grammar: **"not found on your PATH"**, never "not
installed". The pill reads `NOT ON PATH`, never `MISSING`.

Section-level copy (the launcher's notice bar, the Settings hint) keys off
whether PATH hydration succeeded — **not** off "every result is unknown".
`unknown` has a second cause, a relative-path command, and an absolute path can
resolve even when hydration failed.

**The terminal font note** (Settings > Terminal > Font family) is the same idea
for fonts: one plain `--faint` `.settings-hint` line saying which of the typed
families Windows has and what terminals draw with. A missing font is a **fact,
not a warning** - nothing has failed, xterm is drawing the next font in the
list - so the line takes no colour, no icon and no pill, and the value **is still
saved** (a marker is not a gate). It names what actually draws: the first entry,
in list order, that is generic or installed (`monospace, Consolas` draws
monospace). Three states, rendered three ways: before main answers, **no line**
(not asked yet); a read that failed says why - not Windows, or the font list
could not be read - and claims nothing about the fonts; a known answer states
it. It follows the field after a ~300 ms pause, not per keystroke.

### Task board activity strip

A card in Doing reports what its agent is doing; the spec is
`docs/superpowers/specs/2026-12-16-board-activity-ui.md`. Two forms there are
new to the system and recorded here so the next surface reuses them:

- **Phase marks take the chip-glyph role.** An 11px `Icon` in `--muted` before
  the action text: `bookOpen` reading, `pencil` editing, `terminal` running,
  `activity` checking. As with the Mission tile chip's glyphs, the mark
  repeats the verb that starts the text. It helps scanning and never carries
  the phase alone. These marks are not status-dot forms and do not add a sixth
  one: the dot says *whether* the agent is busy, and the mark says *what kind* of
  work. `check` and `close` are reserved among phase marks for the check result
  (passed / failed, told apart by word, then glyph, then `--ok-ink` /
  `--danger-ink`), so they are never phase marks. (The Settings chosen-card
  `check` is a selection marker, outside this vocabulary.) A mark appears only while the derived status is
  `working`, because a mark means "doing this now". The strip never says
  "Thinking": a quiet transcript cannot tell a long test run from a thinking
  agent, so a quiet card shows its last action plus ` · 35s`.
- **Dispatch fills only under the pointer.** At rest a Todo card's Dispatch is a
  ghost; it takes the accent fill on the card under the pointer or holding
  focus. A column of twenty cards was twenty Tier-1 fills and none of them was
  a session blocked on you.
- **A word replaces the accent fill while the act is underway.** While an
  auto-start dispatch is running, the card's Dispatch button is
  replaced, in place, by the static word `Starting…` in `--muted`. The fill
  means "the act", and the act is already underway, so the accent is withdrawn
  rather than dimmed or animated. There is no spinner and no pulse. The card's
  other controls go `aria-disabled` with the reason in their tip. Reuse this
  form for any act that has begun but not yet returned.

### Notice bar

A condition that outlives a toast gets a **notice bar** (`.notice-bar`), not a
toast: full width under the topbar or at the top of a panel, a 1px
`--border-strong` left stripe, an `Icon` glyph, the sentence, and its action(s)
on the right. Two exist today — persistence is off for the session
(`PersistBlockedBar`), and a save was refused because the file changed on disk
(the editor's conflict bar).

A **region that is a bar crashes as a bar.** The deck's region boundary is
`compact`: one `.notice-bar.failed` row ("The deck stopped. Your sessions are
still running ...", Try again, Copy diagnostics), `flex: none`. As the region
card it was `flex: 1` and took half the window from the view it said still
worked, while telling the user to reload with no way to.

A **failure** (an open or save that did not happen) is a notice bar with
`.failed`: the stripe takes the semantic `--danger` and the glyph is `alert`
(a circle with a bar), never `help` - a question mark asks, a failure states.
It is `role="alert"`, it clears when its file leaves the front (tab switch) or
a save succeeds, and where it floats over content (the editor's foot) the
content yields its height so nothing is read through it.

The rule that makes it work: **there is no warning color in this system**, so the
bar's *form* carries the state — width, stripe, glyph — and the frame's single
accent is spent on the one action worth taking. Where a bar offers two actions,
only the non-destructive one is accent; the other takes `.secondary` and stays
`--muted`. A bar that fades, or that colors itself red, is the wrong answer: the
first hides a condition that is still true, the second re-introduces the
attention color the accent already owns.

A machine-readable value inside the sentence (a filename, a path) is set in
`--font-mono` via `<code>`, per the sans-for-names/mono-for-values rule.

The same `--border-strong` stripe has one inline consumer: the Board card's
**collision line** (`.board-collision`, "`src/x.ts` also changed in Card B's
folder" - file first, so the ellipsis cuts the title, not the value). It is a line inside a card, not a bar, so its stripe is 2px like
a list row's. Its text is `--muted`, one line and ellipsised, with the branch
glyph for form; the file is in `<code>`. It never disables anything on the card.

A second inline consumer is the **consequence note** (`.env-note`, the project env
modal's `CLAUDE_CONFIG_DIR` line): same 2px `--border-strong` stripe, `--muted`
text, values in `<code>`. It states what a value you entered will cause - not a
risk to think twice about (that is the `--danger` risk marker) and not a
condition that outlives the modal (that is a notice bar). Wrapping, not
ellipsised: it is the sentence being read, not a line in a list.

A **removable value chip** (`.model-item`, Settings → Agents → Models you use) is a
1px `--border` box on `--bg-2` with the value in `<code>` and a `.row-remove` ×.
Form (the box) carries "this is one item you can remove"; no fill, no accent -
the list is a set of equals, none selected.

### Mission's at-rest git line

Each project with no live agent gets **one line** in Mission's "Projects at rest"
section (`.mission-git-row`): name · branch (branch glyph, mono) · ahead / behind ·
last commit subject · age. The counts are words (`2 behind`, `1 ahead · 4
behind`, `in sync`), never a bare `↑0 ↓2`: only the non-zero counts are named.
Being words, they are set in the UI face (tabular numerals), not mono, in a
150px track: mono at 96px clipped "2 ahead · 1 behind" to "2 ahead · 1 b…". It is the quietest row in Mission on purpose - no
surface, no border box, no button, only a `--border-soft` hairline between rows -
because it is a fact to glance at, not a queue to work (the review rows above it
carry the box and the actions). No accent anywhere on it. Ink follows the
facts-use-text rule: name and branch `--text`, counts and subject `--muted`, age
`--faint`; values (branch, counts) are mono with tabular numerals, so the counts
column holds still down the list. Every row is its own grid on the same fixed
tracks, which aligns the columns without a table.

Honesty: ahead/behind is read locally and **DevDeck never fetches**, so the tip
says "as of the last fetch". "No upstream", "upstream gone", "not a git
repository" and "couldn't read git" are words, never a zero or a blank branch -
and a detached HEAD or an empty repo makes no ahead/behind claim at all.

### Zoom: the interface and the terminal's text

**Interface zoom** scales the whole window, 80-150% in fixed steps (`zoom.ts`),
for a user who wants chrome text larger than its 10-13px contract. It is main's
state, applied on every load and saved in `window.json` with the window bounds,
as the factor main applied (not one read back from the page).

The chords are Ctrl+= / Ctrl+- / Ctrl+0 (Ctrl++ too, on any layout where "+"
or "=" needs Shift), **except in the Terminal view and from a focused
terminal**, where the same chords size the terminal's text - the thing being
read there. So the interface has three ways in that work from anywhere: View >
Zoom, and the palette's `Zoom interface in / out / back to 100% (now 125%)`.
The palette shows the chord only where the chord does that; the reset row names
the applied level, and names none when it could not ask. Zoom is not stopped by
an open window (`pageCovered`): it changes the window you are looking at, not
something behind it.

### Overflow and the scroll affordance

**A surface that can outgrow its box scrolls, and says so.** The pattern is a
pair, and both halves have to be present: something caps the height (a
`max-height`, or a flex parent that has one), and the child holding the growing
content takes `min-height: 0; overflow-y: auto`. The `min-height` is the
load-bearing half — a flex item's `auto` minimum is its own content height,
which is exactly the refusal-to-shrink that turns a long list into a clipped
one. Two live cases: a modal's `.modal-body` (and the `.wt-list` inside
Worktrees) and the deck's key row. The Worktrees list was unreachable below the
fold for six days because its modal had the cap and nothing had the scroll.

The affordance is **drawn explicitly — an 8px bar with a `--border-strong` thumb
at 4px radius** — not the global quiet scrollbar, and never
`scrollbar-width: thin`: setting `thin` makes Chromium ignore the
`::-webkit-scrollbar` rules and draw its own, and what it drew was invisible at
every theme. `--border-strong` is the token that clears 3:1 against every
theme's ground where `--border` does not.

A scrollbar is honest by construction: it exists exactly when there is more to
see, its thumb length says how much of the content is off-screen, and it costs
the surface those 8px only while it is overflowing. The corollary is that a
short surface must gain **nothing** — no bar, no fixed height, no dead space.
Shrink-only (no `flex-grow` on the scrolling child) is what guarantees it: with
the container sized by its content there is no free space to grow into.

### Forced colours (Windows high contrast)

Under `forced-colors: active` backgrounds and box-shadows are dropped, so every
mark built from one is restated in system colours, in form:

- **Selected = an inset 2px `Highlight` outline** - segments, tabs, view keys and
  the focused pane alike. One idiom replaces underline, tint and ring.
- **The deck key's stripe is kept**, painted `Highlight` with
  `forced-color-adjust: none`.
- **Status dots map onto system colours** and keep their shapes: filled
  `CanvasText` (live), `CanvasText` ring (waiting), `Highlight` with a halo
  (attention), `GrayText` (not running). Their rules carry `!important`, because
  the skin rules they replace are more specific.

Nothing else is restyled; the block touches no skin.

Two marks whose colour is the content keep it: theme cards and accent swatches
(`forced-color-adjust: none` - a swatch is the colour being chosen), and
Approve keeps a filled `Highlight` form beside Deny's outline, so the two
answers differ in form, not only in their glyphs.

### Removing things: undo, or ask

**A removal of something the user typed is undoable or asked about - never a
silent one-click loss.** The default is *act, then offer Undo*: the item goes at
once and a toast names it (`Removed pipeline "Deploy"`) with an `Undo` action
(`removeWithUndo` in `listUndo.ts`; the Tasks board's delete is the same
pattern). Undo restores into the list as it is *now*, at the old index, so
edits made in the meantime survive. A blocking confirm is reserved for what
Undo cannot restore: a Git account (its token is deleted from disk), an unsaved
editor buffer. Closing a dirty editor tab asks **Save and close** (the one
accent) / **Discard** (plain chrome, `--danger-ink` text: quieter than the accent, louder than Cancel) / **Cancel**, focus starts on Cancel and Enter does not
answer it; a refused save keeps the tab.

**Undo holds only while its list is reachable.** A list that is a component's
own state (MCP servers, loaded per project path) takes its toast away when the
user leaves it - another section, another project - and an Undo that races the
switch refuses in words. Every Undo that cannot apply says why in a toast
(`Can't undo: the pipeline was removed`); a toast that dismisses as if it
restored is the lie this rule exists to prevent.

**Undo is reachable without a mouse.** A removal toast stays 10 s (a fact toast
6 s), the clock holds while it is hovered or focused, `.toasts` is a polite
live region, and inside Settings - whose focus trap the toast sits outside -
**Ctrl+Z** runs the newest removal's Undo unless focus is in a text field,
which keeps its own Ctrl+Z. The toast says so to a screen reader and in the
Undo's tip. Only removal toasts answer the key; a closed pane's Undo does not.

**Every toast is operable from the keyboard.** Dismiss is a `button` named
"Dismiss" (it was a `span` with a click handler: no focus, no name). A "needs
you" toast's sentence is the button that opens the session, and its 8 s clock
holds under hover and focus like a removal toast's (`useToastClock`, which
tracks the two separately: the pointer leaving does not restart a clock that
focus is still holding). Only those
controls take the pointer cursor and the hover fill - a whole-toast hover made
"Removed snippet ... Undo" look clickable everywhere. Dismiss's hover is
`--text`: dismissing is not destructive, so it is never `--danger`.

### Smaller rules of honesty

- **A pairing claim follows the server, not the checkbox:** Remote's panel
  says "Scan the QR code above" and shows the pairing token (Show, Copy) only
  while the server is running. Regenerate is always there, remote on or off,
  server running or not: a leaked token must be replaceable before the server
  is exposed again. "Replaced. ..." is said only while nothing serves the new
  token (remote off, or the server known to be stopped), and clears once the
  server runs. Enabled but refused, it says
  "Server: not running", that there is no QR until it runs, and the refusal's
  own words. Not yet asked is "Server: checking…", never "stopped".
  `remotePairingView` (remoteBindView.ts) owns the copy.
- **A split's divider is a control:** `role="separator"` with an orientation,
  a value and a name, in the Tab order, moved by the arrows along its axis and
  by `Ctrl+Alt+Shift+arrows` from the focused pane (5% a step, never below the
  pane minimum). It draws the standard 2px accent ring, inset.

- **Pipeline bar stripe:** `--border-strong` by default; the accent only when
  the run is blocked on you (waiting or paused - "waiting for you").
- **Pipeline bar position:** above the whole deck (`--deck-h`), like the
  toasts - never a fixed offset that assumes the deck's height.
- **An asking tile shows what is asked about,** the lines above the question
  (`promptContext`), not the screen's last line, which for a menu is Deny. When
  main finds no context above the question it falls back to the last line. The
  context is capped at six lines and scrolls (`.is-prompt`), so one long command
  never stretches the idle tiles in its Mission row; the tip keeps its line
  breaks (`.tip` is `pre-line`).
- **Git missing is its own state:** "git not found", never "not a git
  repository" or "No uncommitted changes" - nobody could ask the folder. It is
  decided from git not being on PATH, never from a bare ENOENT, which a folder
  that no longer exists also raises: that project says "folder not found" and
  every other project reads normally. Mission says git is missing only when
  every project that answered says so (`gitMissingAcross`).
- **Port fields:** a draft that is not a usable port is refused **in words**
  ("isn't a port DevDeck can use. Kept 8787") and the stored port is kept -
  never clamped to a port nobody typed.
- **A long diff is cut out loud:** the Changes diff draws its first 2,000 rows
  and ends on a dashed rule that says how many lines are not shown, with Show
  2,000 more / Show all - never a silent end a reviewer could approve. A row
  with a queued comment is always drawn.
- **A run with no price reads "not priced"** - never `$0` and never a blank.
  It is left out of the total, and its tip says why.
- **The address field says where a load is going, and never misnames the
  page on screen.** From Enter until the load commits, fails, aborts or is
  stopped: where no page is committed, the field shows the requested URL at
  `--muted` with no security indicator; where one is, the field keeps that
  page's address and indicator (a page that stalls or vetoes the navigation
  stays under its own URL). After one second the page area says "Connecting to
  127.0.0.1:8765…" (or "Loading …" over a page); after ten, "No
  answer from … after n s" with Stop (`connectingNote`). It never gives up on
  its own - a dev server compiling its first page can take longer.
- **A send names where it goes.** The Browser's → Agent sends to the last
  agent you focused, which may be in another project's tab, so its tip, its
  accessible name and its confirmation say which: "Send 2 comments to fakea 1
  (saved as a file in .devdeck/feedback/)", "Sent to fakea 1" (with the project
  when it is not this one). **It also says that a file was written, and where**:
  the hand-over is a file, `<project>/.devdeck/feedback/feedback-<ms>.md` (the
  newest 20 kept, `.devdeck/` kept out of git), and the agent is typed one line
  naming it by its absolute path - an agent in a worktree or a subfolder has
  another working directory. The confirmation toast reads "Saved to
  .devdeck/feedback/feedback-<ms>.md and sent to fakea 1." and the sent list's
  header "A copy is in .devdeck/feedback/." A refusal reads "Not sent to fakea 1
  - <reason>. Your comments are still here.", the reason one lower-case clause
  with its instruction after a colon ("a permission prompt is waiting: answer
  it first"). The sent rows
  stay in the tray, note at `--muted` with "Sent to fakea 1" in words, until the
  next page load or Clear sent: the only other record of a send is text typed
  into a terminal in another view. A picked selector is `--muted`, not the
  accent - a fact nobody acts on. Console lines lose their `%c` styling and
  its CSS argument before they are sent (`stripConsoleFormat`).

## Do's and Don'ts

**Do**

- Let one accent carry the eye; keep semantic colors (ok/danger) separate.
- Change the *token*, then let the cascade apply it — don't tweak spacing or shape
  on one element.
- Match the existing system in `themes.ts` and `styles.css` before inventing a token.
- Show state in form (dot/pill/stripe) as well as color.

**Don't**

- No gratuitous gradients, no emoji as section markers, no everything-centered.
- Don't let decoration fight legibility — if a flourish costs scan-speed, cut it.
- Don't hard-code a color/size in a component when a token exists.
- Don't ship a disabled control that cannot say what it is and why it is off.
