# Browser panel: a dev-preview browser

Status: approved by the user 2026-12-16 (option C: waiting screen + "Start dev server").

## 1. Intent

The user mostly uses DevDeck's built-in browser to **preview the app they are
building**, next to its agent. Two things make it feel unprofessional today:

1. **The address bar forces `https://` onto anything typed.** Words become a broken
   address ("react hooks" → `https://react hooks`), and local dev names other than
   `localhost` and IP addresses (e.g. `myapp.test:3000`) get forced onto https.
2. **The dev server is often not running.** The panel then shows a dead Chromium
   error page, and the user has to start the server somewhere and press Reload.

Success: what the user types opens what they meant. A local address with nothing
listening shows a waiting screen that loads the page by itself the moment the server
answers. One click on that screen starts the project's dev server in a DevDeck
terminal.

## 2. Goals, non-goals, anti-goals

Goals
- A predictable address bar: local addresses open on http, real addresses open as
  typed, and words become a search. Recent addresses are suggested.
- A waiting screen for local addresses with auto reload, plus a **Start dev server**
  button.
- Browser basics: a loading bar and Stop, hard reload, DevTools, Ctrl+L, the page
  title, and a security indicator.

Non-goals (later): tabs, bookmarks, device-size presets, zoom, a search engine
setting (Google is fixed for now), and reloading when files change (dev servers do
that themselves with HMR).

Anti-goals (failure even if it "works")
- Loading `javascript:`, `data:` or `file:` from the address bar.
- Starting a dev server the user did not ask for, or a second copy of one that is
  already running in a DevDeck terminal.
- Probing anything other than the local address the user is waiting on. The waiting
  check is not a port scanner.
- Calling a local http page "Not secure" in alarm colours. Local is normal in
  development.
- Breaking the existing comment mode, the → Agent payload, or the console and network
  capture (`browserNet.ts`).

## 3. Constraints

- The panel is `src/renderer/src/components/BrowserPanel.tsx`, which uses an Electron
  `<webview>`. `main/index.ts applyNavigationGuards` already lets the webview navigate
  freely and denies popups (it opens http(s) popups externally). Keep both.
- Terminals: the store's
  `newTab(agentId, initialCommand?, label?, cwd?, shellKind?)` opens a terminal that
  runs a command.
- UI follows DESIGN.md: tokens only, one accent, state shown in form as well as
  colour. Tests run in vitest with the node env, no `.test.tsx`. `npm run typecheck`
  stays at 0.
- The panel keeps one URL per project (the existing `perProject` ref). Recent
  addresses are per project too.

## 4. Approaches considered (auto reload)

- A. Waiting screen that polls the address and loads it once the address answers.
- B. A, plus watching terminal output for a "ready on http://…" line.
- **C. A, plus a Start dev server button (chosen by the user).** The server usually
  isn't running because nobody started it, so one click removes that step. A covers
  restarts.

## 5. Design

### 5.1 Address bar: `resolveInput(text) → { kind: "url"; url } | { kind: "search"; url } | { kind: "blocked"; reason }`
A pure function in `src/shared/browserInput.ts`. The rules are applied in order.
1. Trim the input. Empty input does nothing.
2. **Explicit scheme.**
   - `http://` or `https://` → used exactly as typed (after `new URL` validation).
   - `about:blank` → allowed.
   - Any other `scheme:` followed by non-digits, such as `javascript:`, `data:`,
     `file:`, `vbscript:` or `chrome:` → **blocked**, with "DevDeck's browser only
     opens web addresses."
   - `localhost:3000` is not a scheme, because a port follows the colon.
3. **Contains whitespace** → search.
4. **Local host** (with an optional port and path) → `http://`. Local hosts are:
   - `localhost` and `*.localhost`
   - `127.0.0.0/8`, `0.0.0.0`, `[::1]`
   - the private IPv4 ranges `10/8`, `172.16/12`, `192.168/16`
   - names ending `.test`, `.local`, `.internal`, `.lan`, `.home.arpa`
   - a single-label name **with a port** (e.g. `myapp:8080`)
5. **Looks like a domain**: a dot, a final label of 2+ letters, and no spaces →
   `https://`.
6. Anything else → search (`https://www.google.com/search?q=<encoded>`).

### 5.2 Suggestions
- Each project keeps its last 50 distinct visited URLs, persisted with the workspace.
- While typing, show up to 6 matches by prefix or substring. Local addresses come
  first, then most recent. Arrow keys select and Enter opens. Esc closes the list.
- Suggestions never contain search-result pages.

### 5.3 The waiting screen
- **Trigger:** the webview's `did-fail-load` for the **main frame** to a **local
  host** (5.1 rule 4) with a connection-type error: -102 refused, -105 name not
  resolved, -106 internet disconnected, -109 address unreachable, -118 timed out,
  -324 empty response, or -7 timed out. The screen is a React overlay over the
  webview, not an injected page.
- **Screen:**
  - **Text:** "Waiting for localhost:3000…" (host:port as typed), and under it
    "Nothing is answering at this address yet. The page loads by itself when it
    does."
  - **Buttons:** **Start dev server** (§5.4) · Retry now · Stop waiting.
- **Polling:** main checks the address with a plain TCP connect to the host:port every
  1500 ms. This is `net.connect` with a 1000 ms timeout and **no data sent**. The
  first time the connect succeeds, the webview reloads the URL and the overlay closes.
  Polling stops when the user navigates elsewhere, presses Stop waiting, switches
  project, or after 10 minutes. After 10 minutes the screen keeps a Retry button and
  says "Stopped waiting after 10 minutes."
- **Probe limits:** main probes only a host that passes the 5.1 local-host test,
  re-checked in main, and only one target per webview at a time. A name such as
  `myapp.test` is resolved first, and probed only if it resolves to a loopback or
  private address.
- **Non-local failures** (a real site that is down) get a plain error overlay: "This
  page couldn't load (<error name>)" with Retry. There is no polling.

### 5.4 Start dev server
- **Which command:**
  - Main reads the project's `package.json` (`<project path>/package.json`, max
    1 MB, parsed as JSON) and picks the first script present out of `dev`, `start`,
    `serve`.
  - It detects the package manager from the lockfile: `pnpm-lock.yaml` → `pnpm run`,
    `yarn.lock` → `yarn`, `bun.lockb` or `bun.lock` → `bun run`, else `npm run`.
  - The button names the command: "Start dev server · npm run dev".
- **No script found:** the button reads "Set dev server command…" and opens a small
  inline field. The user types a command once (e.g. `dotnet watch run`), and it is
  saved per project in the workspace. Once saved, the button uses it. "Change
  command" is available from the waiting screen.
- **Running it:** `newTab(defaultShellAgent, command, "dev server", projectPath)`. The
  terminal is visible like any other, and the browser stays in front.
- **Already running:** if a live DevDeck terminal in this project was started by this
  button (tracked by its term id) and is still alive, the button reads "Show dev
  server terminal" and focuses it instead of starting another.
- The button never runs anything without the user pressing it.

### 5.5 Browser basics
- **Loading bar:** a 2px line under the toolbar, driven by `did-start-loading` and
  `did-stop-loading`. While loading, Reload becomes Stop (`wv.stop()`).
- **Hard reload:** Shift+click Reload, or Ctrl+Shift+R while the panel has focus
  (`reloadIgnoringCache`).
- **DevTools:** a toolbar button (`wv.openDevTools()`), toggled.
- **Ctrl+L:** focuses the address bar and selects all, while the panel has focus.
- **Title and indicator:**
  - The page title (`page-title-updated`) shows in the toolbar, as a muted ellipsis.
  - The address bar shows a small indicator: "Local" (neutral) for a local host, a
    lock for https, and "Not secure" (muted, not alarm-coloured) for http on a
    non-local host.
  - While the field has focus, the full URL shows.

## 6. Left to the builder and designer
- The visual design of the toolbar, the suggestion list, the waiting and error
  overlays, and the loading bar, across themes and styles. The designer writes a UI
  spec before code.
- IPC channel names (probe start/stop, dev-command read/save) and where recent URLs
  sit in the workspace file.
- Keyboard focus details inside the suggestion list.

## 7. Decisions after the builder check (controller's calls)

1. **Per-project browser state moves into the store and persists.** A new
   `browserState: Record<projectId, { url?: string; recents: string[]; devCommand?: string }>`
   is saved in the workspace and restored with validation:
   - only http(s) URLs, max 50 recents, strings ≤ 2048
   - `devCommand` ≤ 500 chars with no control characters
   - an older file without the key reads as `{}`

   The `perProject` ref goes away, so the last URL now survives a restart. That is an
   intended improvement.
2. **Main trusts its own project registry.** The renderer sends a project id. Main
   looks the path up in `projects.ts` and reads only `<path>/package.json` (≤ 1 MB)
   and the four lockfile names, with `stat` only. An unknown id, a non-local path, or
   no `package.json` gives "no script", so the button offers "Set dev server command…".
3. **Main also blocks bad schemes for the webview.** Top-level webview navigation
   (`will-navigate`, and the webview's `will-attach-webview` / `did-start-navigation`
   for the main frame) to anything other than `http:`, `https:` or `about:blank` is
   prevented. Subframes are unaffected. This closes `javascript:`, `file:` and `data:`
   reached by in-page links, not only from the address bar.
4. **Dev server terminal tracking.**
   - The store keeps `devServerTerm: Record<projectId, termId>` in memory only.
   - "Alive" means the pane exists and its pty is live (the store's existing liveness
     signal). When it is alive, the button reads "Show dev server terminal" and
     focuses that pane.
   - Otherwise, including after a restart where the restored pane is not live, the
     button starts it again. If a live pane in the project already has
     `termInit === command` (the existing `runCommand` dedupe), it adopts that pane
     instead.
   - The agent is the plain shell (`SHELL`), using the user's default shell kind.
5. **Background start.** `newTab` gains an optional `{ background: true }`. It
   spawns the pane without changing the main view or the active tab, so the browser
   stays in front.
6. **Probing.**
   - Main resolves the name once and connects to the resolved address, never
     re-resolving between the check and the connect.
   - Both -7 (`ERR_TIMED_OUT`) and -118 (`ERR_CONNECTION_TIMED_OUT`) are real and both
     stay in the list.
   - A project switch stops polling. Coming back to the project starts a fresh wait
     only if its page fails again.
7. **Overlays and comment mode.** While the waiting or error overlay is up, comment
   mode is switched off and its button disabled. Unsent comments are kept through the
   reload, and the user turns comment mode back on.
