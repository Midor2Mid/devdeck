# Browser preview: UI spec

Status: design, for the Browser panel tasks · 2026-12-16 · parent:
`2026-12-16-browser-preview-design.md` (§5.3 and §5.4 copy is binding, §7 decisions
apply).

Surface: the **desktop renderer** only (`components/BrowserPanel.tsx` and the
`/* Browser panel */` block in `styles.css`). The phone client (`CLIENT_HTML`) has
no browser and gets nothing.

Skins: DESIGN.md now ships **3 themes × 2 styles = 6 skins** (Slate, Sumi, Washi ×
Modern Pro, Wabi-sabi). Wabi-sabi is the base stylesheet, and Modern Pro overrides
it. Everything below is an existing token. **No new token.** It adds four icons
(§9), one keyframe (§4) and the class names given here.

## 1. What the panel must never do

- Show "Waiting…" while nothing is checking. See §5.6 and decision D2.
- Spend the accent on a fact. Loading, "Local", the title and "comment mode is on"
  are facts. The frame's **one fill** goes to the act the state is for:
  **Start dev server** on the waiting screen, and **→ Agent** when there are
  comments to send. Never both at once (§7).
- Colour "Not secure" or an error in `--danger`. Nothing here is destructive, and
  local http is normal.
- Show Chromium's own error page. A failed main frame is always covered by the
  waiting overlay (§5) or the error overlay (§6).
- Run anything without a click.

## 2. Toolbar

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ [←][→][↻]  ┌ Local │ localhost:3000/dashboard ──────────┐  Dashboard · Acme   [</>][✎]  [→ Agent (2)] │
└──────────────────────────────────────────────────────────────────────────────────┘
  ═══════════                                    ← 2px loading bar, only while loading
```

Left to right, in DOM order, which is also the tab order:

| Group | Element | Notes |
| --- | --- | --- |
| nav | Back · Forward · Reload/Stop | `.icon-action`, `Icon` size 14 |
| address | `.browser-address` (indicator + field) | `flex: 1; min-width: 200px` |
| title | `.browser-title` | `flex: 0 1 auto; min-width: 0; max-width: 28%` |
| tools | DevTools · Comment mode | `.icon-action`, `Icon` size 14 |
| act | → Agent | the one button with text |

- `.browser-bar`: keep `background: var(--bg)` and `border-bottom: 1px solid
  var(--border-soft)`. Change `padding` to `var(--sp-sm) var(--sp-md)` and `gap` to
  `var(--sp-sm)` between groups. Inside a group, `gap: var(--sp-xs)` (wrap each
  group in `.browser-group`, `display: flex; gap: var(--sp-xs)`).
  `position: relative`, which anchors the loading bar.
- **Remove the `Go` button.** Enter navigates, as in every browser. It was the
  loudest bordered control in the row and did nothing that Enter doesn't.
- **Replace the Unicode glyphs** `‹ › ↻` with `Icon`s (DESIGN.md: no Unicode
  glyphs in chrome): `arrowLeft`, `arrowRight`, `reload` (new, §9), `close` for Stop
  (exists), `code` for DevTools (exists), `pencil` for comment mode (exists).

At the 900px minimum window the fixed parts take about 300px (padding 24, five
28px icons 140, → Agent ~96, gaps ~40), which leaves ~600px for address and title.
The title caps at 28% (~250px) and gives way first: it is `flex-shrink: 1` with
ellipsis, and the address keeps its 200px floor. Nothing collapses at any reachable
width, so no media query.

### 2.1 Back, Forward

- Disabled when `canGoBack()` / `canGoForward()` is false, re-read on
  `did-navigate`, `did-navigate-in-page` and `did-stop-loading`.
- Use **`aria-disabled`, not `disabled`** (DESIGN.md §Disabled controls), with
  the handler guarded. `.icon-action[aria-disabled="true"]`: `opacity: 0.4;
  cursor: default`, and no hover colour change.
- Tips are in §10.

### 2.2 Reload / Stop

- At rest: `reload` icon. Click → `wv.reload()`. **Shift+click** →
  `wv.reloadIgnoringCache()`.
- While loading (between `did-start-loading` and `did-stop-loading`): the **same
  button** shows `close` and calls `wv.stop()`. The swap is the **static channel**
  that says "loading". The bar in §4 only adds to it, and it is the reason the bar
  may move at all.
- `aria-label` follows the icon: "Reload" or "Stop loading".

### 2.3 Address field

A composite, so the indicator can sit inside the field's frame:

```
.browser-address  (looks like an input)
 ├─ .browser-sec   "Local" | lock icon | "Not secure" | nothing
 └─ input.browser-url  (borderless, transparent)
```

- `.browser-address`: `display: flex; align-items: center; position: relative;
  background: var(--bg-3); border: 1px solid var(--border-strong);
  border-radius: 6px; padding: 0 var(--sp-sm); height: 28px`. These are the
  global `input` values, so the field matches every other field in both styles.
- `:focus-within`: `border-color: var(--accent)`. Add `.browser-address` to the
  `[data-style="modern"]` radius list (7px), and add
  `[data-style="modern"] .browser-address:focus-within` to the Modern focus-ring
  rule (`box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent)`).
- `input.browser-url`: `flex: 1; min-width: 0; border: none; background:
  transparent; padding: 0; font-family: var(--font-mono); font-size: var(--fs-sm)`.
  `:focus` gets no border of its own (the wrapper carries focus) and no
  `box-shadow`. A URL is a value, so it is set in mono (DESIGN.md: sans for names,
  mono for values).
- Placeholder: `Search or enter an address` (`--faint`, the global placeholder).

**What the field shows**

| Field state | Text |
| --- | --- |
| not focused, http(s) page | the URL without its scheme when the scheme is the one the indicator already states (http with "Local" or "Not secure", https with the lock), and without the trailing `/` of a bare origin: `localhost:3000`, `github.com/foo/bar` |
| not focused, `about:blank` | empty (the placeholder shows) |
| focused | the full `href`, exactly |
| user editing | what they typed, untouched by navigation events until Enter or Esc |

Focusing the field by a click selects all on that first click, as Ctrl+L does.
Later clicks place the caret.

**Indicator** (`.browser-sec`), shown only when the field is **not** focused,
because it describes the loaded page and not the typed text:

| Loaded page | Indicator | Form |
| --- | --- | --- |
| local host (parent §5.1 rule 4), http or https | `Local` | word, `--muted` |
| https, not local | `lock` icon, size 12 | glyph, `--muted` |
| http, not local | `Not secure` | word, `--muted` |
| `about:blank`, nothing loaded yet, or the URL cannot be parsed | nothing | no element and no divider |

- `.browser-sec`: `flex: none; display: inline-flex; align-items: center;
  font-family: var(--font-ui); font-size: var(--fs-label); font-weight: 500;
  color: var(--muted); padding-right: var(--sp-sm); margin-right: var(--sp-sm);
  border-right: 1px solid var(--border-soft)`.
- "Local" and "Not secure" share one ink on purpose. They are told apart by the
  **word**, and neither may be alarm-coloured (parent §2). The lock is told apart by
  being a glyph. `--muted` on `--bg-3` clears the 4.5 text floor in all three
  themes. `--faint` is not used, because it misses that floor on `--bg-2` and is
  too close to it here.
- A local https page shows `Local`, not the lock. Local is the more useful fact,
  and it means the indicator never contradicts the waiting screen's idea of
  "local".
- It is not a control: no cursor, no click. It does carry a `data-tip` (§10).

### 2.4 Title

- `.browser-title`: `font-size: var(--fs-sm); color: var(--muted); white-space:
  nowrap; overflow: hidden; text-overflow: ellipsis`. It has a `data-tip` with the
  full title only when it is truncated.
- From `page-title-updated`. **Not rendered** when the title is empty, when it
  equals the displayed URL text, or while the waiting or error overlay is up.
  Chromium's error page has a title, and showing it would describe a page the user
  cannot see.
- Cleared on `did-start-navigation` for the main frame, so a stale title never
  sits beside a new address.

### 2.5 DevTools

- `.icon-action` with `code`. Click toggles `wv.openDevTools()` /
  `wv.closeDevTools()`.
- Its pressed state comes from the webview's `devtools-opened` /
  `devtools-closed` events, **not** from the click, because the user can close the
  DevTools window by itself. While open it gets `.on` and `aria-pressed="true"`.
  `.icon-action.on` is today's toggle marker (ink only), a gap DESIGN.md already
  records. `aria-pressed` is the non-visual channel, and the tip's wording is the
  second visible one.

### 2.6 Comment mode

- Unchanged behaviour. Add `aria-pressed`.
- While the waiting or error overlay is up: switched off (parent §7.7) and made
  `aria-disabled="true"` (not `disabled`, so its tip still explains why). Unsent
  comments and the comment list stay.
- **The comment hint stops spending the accent.** "Comment mode is on" is a fact,
  not an act, and it currently takes a full accent fill (`.comment-hint {
  background: var(--accent) }`) in the same frame as → Agent's fill. New values:
  `background: var(--bg-2); color: var(--text); border: 1px solid
  var(--border-strong); box-shadow: var(--elev-2); border-radius: var(--radius,
  8px)`, with a leading `Icon pencil` size 12 in `--muted` and `gap: var(--sp-sm)`
  (`display: inline-flex; align-items: center`). Its position and z-index don't
  change.

### 2.7 → Agent

| Condition | Label | Form | Tip |
| --- | --- | --- | --- |
| ≥1 comment, an agent session exists, no overlay | `→ Agent (n)` | `button.accent` (the fill) | Send n comments to the agent |
| ≥1 comment, an agent session exists, overlay up | `→ Agent (n)` | plain `button` (ghost), still works | Send n comments to the agent |
| no comments | `→ Agent` | ghost, `aria-disabled` | Add a comment first: turn on comment mode and click an element |
| comments, no agent session | `→ Agent (n)` | ghost, `aria-disabled` | No agent session yet. Start one to send comments |
| just sent (1500 ms) | `Sent` + `Icon check` size 12 | ghost | — |
| send refused (`sendToAgent` returned false) | unchanged, comments kept | — | — |

- The count only adds: at zero the label is `→ Agent`, never `→ Agent (0)`.
- A disabled control never keeps the fill. A fill at 40% opacity still reads as
  "the thing to press".
- `→` stays in the label. It is the control's established name, the user asked for
  it, and it is text rather than an icon.

## 3. Suggestions

```
┌ Local │ local█──────────────────────────────┐
├─────────────────────────────────────────────┤
│▌localhost:3000/dashboard              Local │  ← selected (stripe + --bg-3)
│ localhost:5173                        Local │
│ myapp.test:8080/login                 Local │
│ docs.local-first.dev/guide                  │
└─────────────────────────────────────────────┘
```

- `.browser-suggest`, a child of `.browser-address`: `position: absolute; top:
  calc(100% + var(--sp-xs)); left: -1px; right: -1px; z-index: 20; background:
  var(--bg-2); border: 1px solid var(--border); border-radius: var(--radius, 8px);
  box-shadow: var(--elev-2); padding: var(--sp-xs) 0; animation: dd-menu-in 0.13s
  var(--ease-out); transform-origin: top`. Under `prefers-reduced-motion: reduce`
  set `animation: none` in the panel's own reduced-motion block, because there is
  no global kill rule.
- `.browser-suggest-item`: `display: flex; align-items: center; gap:
  var(--sp-sm); min-height: 28px; padding: var(--sp-xs) var(--sp-md); cursor:
  default`.
  - URL: `flex: 1; min-width: 0; font-family: var(--font-mono); font-size:
    var(--fs-sm); color: var(--muted); white-space: nowrap; overflow: hidden;
    text-overflow: ellipsis`. The matched run is `<mark>`, with `background: none;
    color: var(--text); font-weight: 600`. A match is shown by **weight**, never by
    accent.
  - The scheme is dropped by the same rule as the field (§2.3), so two entries that
    differ only by scheme still show their scheme.
  - Local rows end with `Local` in `.browser-sec`'s type (`--fs-label`, 500,
    `--muted`, no divider). Other rows end with nothing.
- Selected row (keyboard) **and** hovered row share one rule (DESIGN.md: a
  transient cursor shares `:hover`): `background: var(--bg-3); box-shadow: inset
  2px 0 0 var(--accent)`. This is the `.palette-item.sel` idiom, a Tier-2 "where
  you are" stripe.

**When it shows**

| Condition | List |
| --- | --- |
| field focused, nothing typed since focus | closed. Focus alone never opens it |
| ≥1 character typed and ≥1 match | open, up to 6 rows (parent §5.2 order: local first, then most recent) |
| typed, no match | closed. No "no results" row, because Enter still does something |
| the blocked message is showing | closed (§8 takes its place) |
| field blurred, Esc, Enter, a row clicked | closed |

Recents are empty for a new project, so the list never opens. That is the right
empty state: there is nothing to suggest.

**Accessibility**: the input is `role="combobox"` with `aria-expanded`,
`aria-controls="browser-suggest"`, `aria-autocomplete="list"` and
`aria-activedescendant` naming the selected row. The list is `role="listbox"`, and
rows are `role="option"` with `aria-selected`. Rows take the mouse on `mousedown`
with `preventDefault()`, so the field keeps focus until navigation.

## 4. Loading bar

- `.browser-loading`: `position: absolute; left: 0; right: 0; bottom: -1px; height:
  2px; overflow: hidden; pointer-events: none`, rendered inside `.browser-bar`
  only while loading. It sits over the bar's 1px bottom border, so nothing shifts
  when it appears.
- `::before`: `content: ""; position: absolute; top: 0; bottom: 0; width: 30%;
  background: var(--muted); animation: browser-load 1.1s var(--ease) infinite`.
- `@keyframes browser-load { from { transform: translateX(-100%) } to {
  transform: translateX(340%) } }`.
- Reduced motion: `animation: none; width: 100%; opacity: 0.5`, a still line the
  full width. The Stop icon already says "loading" without motion (§2.2), so the
  still line only repeats it.
- **Indeterminate, on purpose.** The webview reports start and stop, not progress.
  A bar that creeps to 80% would be inventing a number.
- `--muted`, not accent: loading is not something the user can act on, and the
  Stop button is where the act is.
- The waiting probe never shows the bar, because probing doesn't load the
  webview. Retry now does, while its reload is in flight.

## 5. Waiting overlay (the hero)

### 5.1 Container

`.browser-overlay` is a child of `.browser-stage`, above the webview: `position:
absolute; inset: 0; z-index: 4; background: var(--bg-2); display: flex;
align-items: center; justify-content: center; padding: var(--sp-2xl); overflow-y:
auto`. The ground is opaque, so Chromium's error page never shows through, and
`--bg-2` keeps it calm against the theme rather than the stage's white.

`.browser-wait` is one column: `width: min(460px, 100%); display: flex;
flex-direction: column; align-items: flex-start; text-align: left`. The block sits
centred on the void, and its text is left-aligned. One object on a void is the
documented exception to "no everything-centred", but a left edge is what makes a
command and three buttons scan.

There is no ensō watermark, card border, illustration, spinner or motion. **No
motion at all**: what moves is a fact changing, and nothing here changes until the
server answers, at which point the overlay is gone. The heading's ellipsis and the
check line carry "still trying" in a still frame.

```
                Waiting for localhost:3000…
                Nothing is answering at this address yet. The page loads
                by itself when it does.

                [ Start dev server · npm run dev ]  [ Retry now ]   Stop waiting

                Checks every 1.5 seconds for up to 10 minutes · Change command
```

| Part | Class | Tokens |
| --- | --- | --- |
| heading | `.browser-wait-title` (`h2`) | `font-size: var(--fs-title); font-weight: 600; letter-spacing: var(--ls-title); color: var(--text); margin: 0` |
| host:port in the heading | `code` | `font-family: var(--font-mono); font-size: var(--fs-title); font-weight: 500` |
| body | `.browser-wait-body` | `font-size: var(--fs-body); line-height: var(--lh-body); color: var(--muted); margin: var(--sp-sm) 0 0; max-width: 52ch` |
| actions | `.browser-wait-actions` | `display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-sm); margin-top: var(--sp-lg)` |
| primary | `button.accent` (or plain, per state) | the command part in `<code class="browser-wait-cmd">`: `font-family: var(--font-mono); font-size: var(--fs-sm); max-width: 28ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-block; vertical-align: bottom` |
| Retry now | plain `button` | global ghost |
| Stop waiting | `.browser-wait-quiet` | `border-color: transparent; color: var(--muted)`; hover `color: var(--text); background: var(--bg-hover); border-color: transparent` |
| meta | `.browser-wait-meta` | `font-size: var(--fs-sm); color: var(--muted); margin-top: var(--sp-md); display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-xs)` |
| Change command | `.browser-wait-quiet` at `font-size: var(--fs-sm)`, `padding: 0 var(--sp-xs)` | — |
| status line (§5.3) | `.browser-wait-note` | `font-size: var(--fs-sm); color: var(--text); margin-top: var(--sp-md)` |

The meta line is `--muted`, not `--faint`. `--faint` on `--bg-2` is 4.25 / 4.25 /
4.13, under the text floor (DESIGN.md, Badge tiers).

The `·` in the primary label is literal text: `Start dev server · ` then the
`<code>` command. The full command is always in the tip, so truncation never hides
it.

### 5.2 Trigger and lifetime

Shown on a main-frame `did-fail-load` to a local host with a code in `[-7, -102,
-105, -106, -109, -118, -324]` (global constraints). `-3` (aborted) never shows any
overlay.

| Event | Result |
| --- | --- |
| probe reports the address up | `wv.loadURL(url)`. The overlay stays until that load's main frame commits (`did-navigate`), then closes. If the load fails again, the trigger fires again |
| Retry now | `wv.loadURL(url)`. The button reads `Checking…` and is `aria-disabled` until `did-stop-loading` or `did-fail-load`. A repeated failure re-arms a **fresh** wait (10 minutes from now) |
| user navigates elsewhere (address bar, Back, Forward) | overlay closes, probe stops |
| project switch | overlay closes, probe stops (§7.6). Coming back shows the page, and a new failure gives a new wait |
| Stop waiting | probe stops → state S2 |
| 10 minutes | probe stops → state S1 |

Don't close the overlay on `did-finish-load` alone. Chromium's error page
finishes loading too.

### 5.3 States

The dev-server half (primary button, note line) and the waiting half (heading,
body, meta) vary independently. **Waiting half:**

| State | Heading | Body | Buttons after the primary | Meta line |
| --- | --- | --- | --- | --- |
| **W** waiting | Waiting for `localhost:3000`… | Nothing is answering at this address yet. The page loads by itself when it does. | Retry now · Stop waiting | Checks every 1.5 seconds for up to 10 minutes · Change command* |
| **S1** stopped by timeout | Stopped waiting for `localhost:3000` | Stopped waiting after 10 minutes. Nothing answered at this address. | Retry now | Change command* |
| **S2** stopped by the user | Stopped waiting for `localhost:3000` | Nothing was answering at this address. Retry now loads it again and waits if it's still down. | Retry now | Change command* |
| **U** can't check (§5.6) | Can't check `myapp.test:3000` from here | `myapp.test` doesn't resolve to this computer or your local network, so DevDeck can't tell when it starts answering. Retry now once it's running. | Retry now | Change command* |
| **U′** probe request failed | Can't check `localhost:3000` from here | DevDeck couldn't start checking this address. Retry now once it's running. | Retry now | Change command* |

\* "Change command" shows only when a command exists (detected or saved) and the
inline field (§5.5) is closed.

`localhost:3000` stands for host:port **as typed** (parent §5.3). If the URL has
no explicit port, it is the host alone (`Waiting for myapp.test…`).

**Dev-server half (the primary button):**

| State | Primary | Form | Note line under the meta |
| --- | --- | --- | --- |
| **D0** reading the command (until `readDevCommand` resolves) | `Start dev server` | plain `button`, `aria-disabled` (a disabled control never keeps the fill, §2.7) | — |
| **D1** command known (saved, else detected) | `Start dev server · npm run dev` | `button.accent` | — |
| **D2** no command | `Set dev server command…` | `button.accent` | — |
| **D3** started by this button and alive (§7.4) | `Show dev server terminal` | plain `button` | `npm run dev` is running in a terminal. |
| **D4** the recorded terminal's pane exists but its pty is not live | `Start dev server · npm run dev` | `button.accent` | The dev server terminal has exited. Its output is still in the terminal. + `Show terminal` (`.browser-wait-quiet`) |

- In **D3** the frame has **no fill**. The act is done, and what is left is
  waiting, which is not the user's move. So the screen goes quieter the moment the
  user has done their part.
- D4 names what survived: the output, which is usually why it died (a port
  collision, missing deps). The pane is the dead-pane lifecycle's own Start gate,
  and this screen doesn't duplicate it.
- If the recorded pane was **closed**, that is D1, with no note. There is nothing
  left to name.
- A read failure, an unknown project or no `package.json` is D2 (parent §7.2). The
  user is never told "couldn't read package.json". They are offered the fix.
- D0 is normally invisible (a local `stat` and read). It exists so the button
  never flashes `Set dev server command…` and then turns into the right label.

Clicking D1/D4 runs `newTab(SHELL, command, "dev server", projectPath, {
background: true })` and moves to D3. Clicking D3 focuses the pane, which switches
the main view to Terminal, and the tip says so. Clicking D2 opens §5.5.

### 5.4 Focus and announcements

- The heading's container is `role="status"` (`aria-live="polite"`), so W → S1, W
  → U and D1 → D3 are announced once each.
- When the overlay appears, focus moves to the primary button **only if** focus was
  on the webview or `body`. If the user is in the address field, the overlay never
  takes focus away.
- Tab order: primary → Retry now → Stop waiting → Change command → Show terminal.

### 5.5 Inline command field

It replaces `.browser-wait-actions` **and** the meta line in place, the same
column at the same left edge. It never opens a modal.

```
                Dev server command
                ┌──────────────────────────────────────────┐
                │ dotnet watch run                         │
                └──────────────────────────────────────────┘
                Runs in a new terminal in this project's folder. Saved for this project.

                [ Save and start ]  [ Cancel ]
```

| Part | Tokens |
| --- | --- |
| label (`<label for>`) | `font-size: var(--fs-sm); font-weight: 600; color: var(--text); margin-top: var(--sp-lg)` |
| input | global `input`, plus `width: 100%; font-family: var(--font-mono); font-size: var(--fs-sm); margin-top: var(--sp-xs)`, `maxLength={500}` |
| hint | `font-size: var(--fs-sm); color: var(--muted); margin-top: var(--sp-xs)` |
| error | same as the hint but `color: var(--text)`; the input gets `aria-invalid="true"` and `aria-describedby` pointing at the error |
| actions | `.browser-wait-actions` |

| Opened from | Prefill | Placeholder | Primary | Empty input |
| --- | --- | --- | --- | --- |
| `Set dev server command…` (D2) | empty | `e.g. dotnet watch run` | `Save and start` (`button.accent`) | primary `aria-disabled`, tip "Type a command first" |
| `Change command`, no live dev server terminal | the current command | `e.g. dotnet watch run` | `Save and start` (`button.accent`) | allowed only when a script was detected: clears the saved command and goes back to the detected one |
| `Change command`, live dev server terminal (D3) | the current command | `e.g. dotnet watch run` | `Save` (`button.accent`) | as above |

Hints:
- Default: `Runs in a new terminal in this project's folder. Saved for this
  project.`
- When a script was detected and the field is empty: `Leave empty to use npm run
  dev from package.json.` (the detected command).
- In D3: `Saved for this project. Used the next time the dev server starts.` A
  running server is never restarted behind the user's back.

Errors (checked on submit and on paste):
- A control character or line break: `The command can't contain line breaks or
  control characters.`
- Over 500 characters (only a paste can do this, because of `maxLength`): `Keep
  the command under 500 characters.`

Keys: autofocus with the text selected. **Enter** = primary. **Esc** = Cancel, and
the Esc doesn't propagate (it must not also close a list or exit anything). Cancel
returns focus to the control that opened the field. After `Save and start`, the
field closes and the state goes to D3.

### 5.6 The "can't check" state

`browserProbe.ts` today **stops silently** when a name doesn't resolve or resolves
to any public address ("The renderer's own 10-minute screen still tells the user it
stopped"). The screen would then say "Waiting for myapp.test…" and "Checks every
1.5 seconds" for ten minutes while nothing checks. That is the lie this spec exists
to prevent, and `myapp.test` with no hosts entry (`-105`) is the common case that
hits it.

State **U** needs main to tell the renderer that the wait ended without probing,
with a reason (`unresolved` or `not-local`). Both reasons take the same copy above.
**U′** covers the IPC call itself throwing, or `startWait` returning `{ ok: false
}`. See decision D2.

## 6. Error overlay (non-local, or a local failure that isn't a waiting code)

Same `.browser-overlay` and `.browser-wait` column, so a failure looks like a
sibling of waiting rather than a different app.

```
                This page couldn't load (ERR_NAME_NOT_RESOLVED)
                https://api.example.com/v2/health

                [ Retry ]
```

- Shown on any main-frame `did-fail-load` that is not `-3` and not a waiting
  trigger. That covers non-local hosts and local ones with other codes, such as a
  certificate error on local https or too many redirects.
- Heading (`.browser-wait-title`): `This page couldn't load (` + `<code>ERR_NAME_NOT_RESOLVED</code>` + `)`.
  The name is the event's `errorDescription`. If that is empty: `(error -105)`, the
  code itself. Nothing is invented beyond what Chromium reported.
- URL line: `<code>`, `font-family: var(--font-mono); font-size: var(--fs-sm);
  color: var(--muted); word-break: break-all; margin-top: var(--sp-sm)`.
- `Retry`: a **plain** `button`, not a fill. A site that's down is not an act
  waiting on the user, so the frame keeps its quiet, and → Agent stays ghost while
  this is up (§2.7).
- While Retry's reload is in flight: `Checking…`, `aria-disabled`.
- No polling, no dev-server button, no Change command.
- Closes on any successful main-frame navigation, or when the user navigates
  elsewhere.

## 7. The frame's fill, all cases

| Frame | Fill |
| --- | --- |
| page shown, comments pending, agent exists | → Agent |
| page shown, otherwise | none |
| waiting / stopped / can't check, D1, D2, D4 | the primary dev-server button |
| waiting / stopped / can't check, D0 or D3 | none |
| inline field open | `Save and start` / `Save` |
| error overlay | none |

There is never more than one fill, and → Agent drops to ghost whenever an overlay is
up.

## 8. Blocked input

When `resolveInput` returns `blocked`:

- Don't navigate. Keep the typed text in the field, focused, so it can be fixed.
- Show `.browser-addr-msg` in the suggestion list's place, with the same anchor and
  surface (`--bg-2`, `--border`, `--elev-2`, radius), plus `border-left: 2px solid
  var(--border-strong)` (the notice-bar idiom: form, not colour) and `padding:
  var(--sp-sm) var(--sp-md); font-size: var(--fs-sm); color: var(--text)`. It is
  `role="alert"`, and the input gets `aria-invalid="true"` and `aria-describedby`.
- Copy (binding): `DevDeck's browser only opens web addresses.`
- It stays until the next edit, Esc or blur. No timeout: the condition is still
  true until the text changes.

If main reports a top-level navigation it blocked from inside the page (parent
§7.3), the same element shows under the field with `A link on this page tried to
open a non-web address. DevDeck's browser only opens web addresses.` This needs a
main → renderer event. Without one, the click simply does nothing, which is
acceptable and is not designed further.

## 9. Icons

Add four Lucide-derived icons to `Icon.tsx` (24 grid, 1.75 stroke,
`currentColor`):

| Name | Lucide source | Use |
| --- | --- | --- |
| `arrowLeft` | `arrow-left` | Back |
| `arrowRight` | `arrow-right` | Forward |
| `reload` | `rotate-cw` | Reload. The existing `restart` is counter-clockwise, which reads as "undo" |
| `lock` | `lock` | the https indicator |

Reused: `close` (Stop), `code` (DevTools), `pencil` (comment mode and its hint),
`check` (Sent).

## 10. Keyboard and focus

| Key | Where | Does |
| --- | --- | --- |
| Ctrl+L | the Browser view is showing, focus anywhere in it **including inside the page** | focuses the address field and selects all |
| Ctrl+Shift+R | same | `reloadIgnoringCache()` (see decision D1) |
| Enter | address field | opens the selected suggestion if there is one, else `resolveInput(text)` |
| ↓ / ↑ | address field, list open | moves the selection. ↓ from the field selects the first row. ↑ from the first row returns to the field (no selection). No wrap |
| ↓ | address field, list closed, text typed | opens the list if there are matches |
| Esc | list open | closes the list, and the text stays |
| Esc | list closed, field focused | reverts the text to the current page's URL and keeps focus |
| Esc | inline command field | Cancel (§5.5) |
| Tab | address field | closes the list and moves focus on as normal. Tab never accepts a suggestion |

Arrow selection does **not** rewrite the field text. What the user typed stays
visible, and the highlighted row says what Enter will open. That's one fewer thing
moving under the caret.

**Inside the page.** Keystrokes in the guest page never reach the renderer's
`keydown`. Ctrl+L and Ctrl+Shift+R have to be caught on the webview's
`webContents` (`before-input-event` in main, forwarded to the renderer), or they
work only while focus is on the toolbar, which is when they're least needed. The
implementer must cover both paths.

**Gating.** Both chords act only while `view === "browser"`. While the inline
command field or the comment modal has focus, Ctrl+L still moves to the address
field, which is how a user leaves those. Ctrl+Shift+R is ignored there.

Add both chords to `shortcuts.ts` and the F1 overlay under Browser.

## 11. Copy

Tips use `data-tip`. `aria-label` is permanent and doesn't depend on being enabled.

| Element | `aria-label` | Tip |
| --- | --- | --- |
| Back | Back | enabled: `Back`. Disabled: `Back — no earlier page` |
| Forward | Forward | enabled: `Forward`. Disabled: `Forward — no later page` |
| Reload | Reload | `Reload — Shift+click to reload without the cache` |
| Stop | Stop loading | `Stop loading` |
| Address field | Address | — |
| Indicator `Local` | — | `Local address, opened over http` (or `…over https`, to match the URL) |
| Indicator lock | Loaded over https | `Loaded over https` |
| Indicator `Not secure` | — | `This page is not using https` |
| DevTools | DevTools | closed: `Open DevTools`. Open: `Close DevTools` |
| Comment mode | Comment mode | off: `Comment mode — click an element on the page to annotate it`. On: `Turn off comment mode`. Overlay up: `Comment mode — unavailable until the page loads` |
| → Agent | Send comments to the agent | per §2.7 |
| Start dev server (D1/D4) | Start dev server | `Runs npm run dev in a new terminal in this project. The browser stays here.` |
| Start dev server (D0) | Start dev server | `Looking for a dev script in package.json…` |
| Set dev server command… | Set dev server command | `Choose the command that starts this project's dev server` |
| Show dev server terminal | Show dev server terminal | `Switches to the Terminal view` |
| Retry now | Retry now | `Load this address again now` |
| Stop waiting | Stop waiting | `Stop checking this address` |
| Change command | Change dev server command | — |
| Show terminal (D4) | Show dev server terminal | `Switches to the Terminal view` |
| Retry (error) | Retry | `Load this address again` |

Screen text, verbatim, also appears in §2.6 (hint), §5.3, §5.5, §6 and §8. Comment
hint: `Comment mode on — click any element on the page to annotate it.`

## 12. Deliberately not designed

- **A "Search Google for …" row** in the suggestions. Enter already searches, and
  the list stays a list of places.
- **Removing a recent** (Shift+Delete). Fifty entries roll off by themselves.
- **Ctrl+R, F5, F12 and Alt+←/→.** None is in the parent spec. Ctrl+Shift+I is
  already the composer, and adding browser chords one at a time collides with app
  chords (D1 is that collision). This is a later, single pass over browser
  shortcuts.
- **Progress percentages, a spinner on the waiting screen, "Ready" toasts.** See
  §4 and §5.1: no fact needs them.
- **A status line in the page for a dev server that's starting.** DevDeck can't
  know when the server will answer. It knows only that it hasn't yet, which is
  what W already says.
- **The page-highlight colour.** `INJECT`'s `#b8895c` (Sumi's accent, hard-coded
  into the guest page) ignores the theme and a user-picked accent. Fixing it means
  passing the resolved `--accent` into the injected script, which is a separate,
  small change.
- **`.browser-stage { background: #fff }`.** That is the blank page a browser
  shows before paint, kept as it is. The overlays paint their own `--bg-2`.
- **`.comment-sel`'s `--accent-soft` ink.** A selector is a value, not an act, and
  it should be `--muted` mono. It is outside this feature's frames and is left for
  an accent-budget pass.
- **The phone client.** It has no browser.

## 13. Decisions for the controller

- **D1: Ctrl+Shift+R is already taken.** `App.tsx` binds it globally to *Review
  with agents* (`setReviewOpen`), and the palette lists it. The recommendation is
  that the Browser view owns it, with `App.tsx` returning early when
  `view === "browser"`. That is the Ctrl+Shift+F precedent: find-in-terminal owns
  the chord in Terminal view. Review stays reachable from the palette. The
  alternative is to ship hard reload as Shift+click only.
- **D2: the probe must report "can't check".** `startWait` resolves the name and,
  when it is unresolvable or public, stops without telling anyone. State U needs an
  event (for example `browser:probeEnded { reason: "unresolved" | "not-local" |
  "timeout" }`). Sending `timeout` the same way also lets S1 come from main's clock
  rather than a second renderer timer that can drift from it. Without this, the
  renderer has to show W for 10 minutes over a probe that never ran.
- **D3: shortcuts inside the page** need main-side `before-input-event` forwarding
  (§10). This is main-process work, so the backend task must own it.
