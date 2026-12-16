# Browser Dev-Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Browser panel into a dev-preview browser:
- a predictable address bar with suggestions
- a waiting screen for a local server that reloads by itself and can start the dev
  server
- the usual browser basics

**Architecture:**
- **Input rules:** a pure `src/shared/browserInput.ts` decides what typed text means.
- **Main process:** gains three things.
  - a TCP probe for a waited-on local address
  - a reader that finds a project's dev command by project id
  - a scheme guard for webview navigation
- **Store:** persists per-project browser state (URL, recents, dev command), tracks
  the dev-server terminal, and can open a terminal in the background.
- **UI:** `BrowserPanel.tsx` is rebuilt to a designer spec.

**Tech Stack:** Electron (`<webview>`), React, zustand, TypeScript, vitest (node env).

**Spec:** `docs/superpowers/specs/2026-12-16-browser-preview-design.md` (§7 holds the
binding decisions made after the builder check).

## Global Constraints

- The address bar never forces https. A local host gets `http://`, a domain-like
  input gets `https://`, anything else becomes
  `https://www.google.com/search?q=<encoded>`.
- Blocked from the address bar, and as webview top-level navigation: any scheme
  other than `http:`, `https:` and `about:blank`. The copy is "DevDeck's browser only
  opens web addresses."
- Local hosts:
  - `localhost`, `*.localhost`
  - `127.0.0.0/8`, `0.0.0.0`, `[::1]`
  - `10/8`, `172.16/12`, `192.168/16`
  - names ending `.test`, `.local`, `.internal`, `.lan`, `.home.arpa`
  - a single-label name with a port
- Waiting trigger: a main-frame `did-fail-load` to a local host with an error code in
  `[-7, -102, -105, -106, -109, -118, -324]`.
- Probe: a TCP connect only, no data sent. It times out after 1000 ms, runs every
  1500 ms, and gives up after 10 minutes (600000 ms). There is one target per
  webview. The name is resolved once and the probe connects to the resolved address,
  which must be loopback or private.
- Dev command: the first of the `dev`, `start` and `serve` scripts. The package
  manager comes from the lockfile: `pnpm-lock.yaml` → `pnpm run`, `yarn.lock` →
  `yarn`, `bun.lockb` or `bun.lock` → `bun run`, else `npm run`. `package.json` is at
  most 1 MB, and main looks up the project path by id. The button names the command
  ("Start dev server · npm run dev").
- `browserState` validation: http(s) URLs only, at most 50 recents, strings ≤ 2048
  chars, `devCommand` ≤ 500 chars with no control characters. A missing key gives
  `{}`.
- Nothing runs without a click. A live dev-server pane is shown, never duplicated.
- Keep comment mode, the → Agent payload and `browserNet.ts` capture working.
  Overlays switch comment mode off and keep unsent comments.
- UI: DESIGN.md tokens only, one accent, state shown in form as well as colour.
  "Local" is neutral, and "Not secure" is muted, not alarm-coloured. No `.test.tsx`.
  Selectors return stable slices. `npm run typecheck` stays at 0.

## Review Focus

1. **`localhost:3000` must not be read as a URL scheme**, and `user:pass@host`,
   `http://localhost:3000/path?q=a b` and IPv6 `[::1]:5173` must resolve correctly.
   (Task 1: `"scheme vs host:port"`, `"ipv6 bracket with port"`,
   `"userinfo is not a scheme"`.)
2. **A dev server that comes up, then dies and restarts.** The waiting screen must
   come back on the next failed load and reload again, with no double polling.
   (Task 2: `"second wait replaces the first probe for that webview"`.)
3. **A name like `myapp.test` that resolves to a public IP** must not be probed.
   (Task 2: `"public resolution is refused"`.)
4. **Pressing Start dev server twice quickly** must give one terminal.
   (Task 3: `"second start while one is starting or alive reuses it"`.)
5. **An old workspace file with no `browserState`, or a corrupt one**, must load,
   and bad entries must be dropped. (Task 3: `"restore tolerates missing and corrupt
   browserState"`.)

---

### Task 1: Address input rules (shared, pure)

**Files:**
- Create: `src/shared/browserInput.ts`
- Test: `tests/browserInput.test.ts`

**Interfaces:**
- Produces:
  - `type ResolvedInput = { kind: "url"; url: string } | { kind: "search"; url: string } | { kind: "blocked"; reason: string }`
  - `function resolveInput(text: string): ResolvedInput | null`, where `null` means
    empty input
  - `function isLocalHost(host: string): boolean`, where the host has no port and
    IPv6 is bracketed or bare
  - `function isLocalUrl(url: string): boolean`
  - `const SEARCH_URL = "https://www.google.com/search?q="`
  - `const BLOCKED_REASON = "DevDeck's browser only opens web addresses."`

- [ ] **Step 1: Write the failing tests.** These are table tests with exact
  expectations.
  - `localhost:3000` → `url http://localhost:3000`
  - `myapp.test:3000/x` → `http://myapp.test:3000/x`
  - `api.localhost` → `http://api.localhost`
  - `127.0.0.1:8080` → `http://127.0.0.1:8080`
  - `[::1]:5173` → `http://[::1]:5173`
  - `192.168.1.20:3000` → `http`
  - `172.20.0.5` → `http`
  - `172.32.0.1` → `https` (not private)
  - `myapp:8080` → `http://myapp:8080`
  - `example.com` → `https://example.com`
  - `https://x.dev/a?b=c` → unchanged
  - `http://example.com` → unchanged, with no https upgrade
  - `react hooks` → `search …q=react%20hooks`
  - `todo` → search
  - `javascript:alert(1)`, `data:text/html,x`, `file:///c:/x`, `vbscript:x`,
    `chrome://settings` → each blocked, with `BLOCKED_REASON`
  - `about:blank` → url
  - `  ` → `null`
  - `user:pass@example.com` → https, not a scheme
  - `localhost:3000/path?q=a b` → url, not search, because a URL path may hold an
    encoded space: whitespace only triggers search when there is no host-like prefix
  - `isLocalHost` covers each local host form in the Global Constraints, and gives
    false for `example.com` and `10.example.com`.
- [ ] **Step 2:** Run `npx vitest run tests/browserInput.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement.** Validate with `new URL`. Detect a scheme as
  `^[a-z][a-z0-9+.-]*:` and treat it as a host:port instead when digits (and an
  optional path) follow the colon. Do the IPv4 range checks by parsing the octets.
- [ ] **Step 4:** Run the test. Expect PASS. Run `npm run typecheck`. Expect 0.
- [ ] **Step 5: Commit:** `feat(browser): predictable address bar input rules`.

### Task 2: Main process: probe, dev command, scheme guard

**Files:**
- Create: `src/main/browserProbe.ts`, `src/main/devCommand.ts`
- Modify: `src/main/index.ts` (the webview top-level scheme guard in
  `applyNavigationGuards`, the IPC, and stopping probes on quit),
  `src/preload/index.ts` (the `browser` namespace additions)
- Test: `tests/browserProbe.test.ts`, `tests/devCommand.test.ts`

**Interfaces:**
- Consumes: Task 1's `isLocalHost`, `isLocalUrl`.
- Produces:
  - `startWait(webContentsId: number, url: string, onUp: () => void, opts?: { now?, connect?, lookup? }): { ok: true } | { ok: false; reason: "not-local" | "bad-url" }`
  - `stopWait(webContentsId: number): void`
  - `stopAllWaits(): void`
  - `readDevCommand(projectId: string): Promise<{ script: string; command: string } | null>`,
    where `command` is e.g. `"npm run dev"`
  - `isAllowedTopLevel(url: string): boolean`, true for http, https and about:blank
    only
  - IPC:
    - `browser:waitStart (wcId, url)` → result
    - `browser:waitStop (wcId)`
    - push `browser:waitUp (wcId)` to the sender
    - `browser:devCommand (projectId)` → result
  - Preload: `browser.waitStart(wcId, url)`, `browser.waitStop(wcId)`,
    `browser.onWaitUp(cb): () => void`, `browser.devCommand(projectId)`

- [ ] **Step 1: Write the failing tests.** Inject `connect` and `lookup`.
  - `"connects every 1500 ms with 1000 ms timeout and fires onUp once on first success"`
  - `"gives up after 600000 ms"`
  - `"public resolution is refused"`: a `.test` name that resolves to `8.8.8.8` gives
    no connect.
  - `"connects to the resolved address, not the name"`
  - `"second wait replaces the first probe for that webview"`
  - `"stopWait and stopAllWaits clear timers"`
  - `"non-local url is refused"`
  - devCommand:
    - picks `dev` over `start` over `serve`
    - each lockfile maps to its manager
    - an unknown project id gives `null`
    - a `package.json` over 1 MB gives `null`
    - malformed JSON gives `null`
    - non-string scripts are ignored
    - only `<path>/package.json` is read (spy on fs)
  - `isAllowedTopLevel`: javascript, file, data and chrome give false; http, https
    and about:blank give true.
- [ ] **Step 2:** Run the tests. Expect FAIL.
- [ ] **Step 3: Implement.**
  - Use `net.connect({ host: resolvedIp, port })` and destroy the socket when it
    connects. `dns.promises.lookup(name, { all: true })`: every address must be
    loopback or private.
  - The guard covers `will-navigate` for webview contents, and `did-start-navigation`
    for the main frame with `event.preventDefault()` / `stop()`.
- [ ] **Step 4:** Run the focused tests, then `npm run typecheck`. Expect PASS and 0.
- [ ] **Step 5: Commit:** `feat(browser): local server probe, dev command lookup, webview scheme guard`.

### Task 3: Store: browser state, dev-server terminal, background tabs

**Files:**
- Modify: `src/renderer/src/store.ts` (and a small helper module
  `src/renderer/src/browserState.ts` for validation, plus the restore/persist hooks)
- Test: `tests/browserState.test.ts` (stubbed `window.api`, as in
  `tests/paneHold.test.ts`)

**Interfaces:**
- Consumes: Task 2's preload `browser.devCommand`.
- Produces:
  - `browserState: Record<string, { url?: string; recents: string[]; devCommand?: string }>`
    (persisted)
  - `setBrowserUrl(projectId: string, url: string): void`: sets `url`, and moves it
    to the front of `recents`, deduped and capped at 50. Search-result URLs (starting
    with `SEARCH_URL`) are not added to recents.
  - `setDevCommand(projectId: string, command: string): void`, validated
  - `devServerTerm: Record<string, string>` (memory only)
  - `devServerAlive(projectId: string): string | null`: the live term id, else
    `null`. A live pane in the project with `termInit === command` is adopted.
  - `startDevServer(projectId: string, command: string): string | null`: if a pane
    is alive it returns that id and does not spawn. Otherwise it calls
    `newTab(SHELL, command, "dev server", projectPath, undefined, { background: true })`,
    records the term id and returns it. A second call while starting or alive returns
    the same id.
  - `newTab(..., opts?: { background?: boolean })`: with `background`, it spawns
    without changing the view or the active tab.
  - `restoreBrowserState(raw: unknown)`, which validates per the Global Constraints
- [ ] **Step 1: Write the failing tests:**
  - `"restore tolerates missing and corrupt browserState"`
  - `"recents dedupe, cap 50, skip search urls"`
  - `"second start while one is starting or alive reuses it"`
  - `"background newTab leaves view and active tab unchanged"`
  - `"adopts a live pane already running the command"`
  - `"setDevCommand rejects control chars and > 500 chars"`
- [ ] **Step 2:** Run the tests. Expect FAIL.
- [ ] **Step 3: Implement** as specified. Persist `browserState` with the workspace
  alongside the existing keys.
- [ ] **Step 4:** Run `npm test` and `npm run typecheck`. Expect all green and 0.
- [ ] **Step 5: Commit:** `feat(browser): persisted per-project browser state and dev-server terminal`.

### Task 4: Browser UI spec (designer)

**Files:**
- Create: `docs/superpowers/specs/2026-12-16-browser-preview-ui.md`

- [ ] **Step 1:** The designer reads DESIGN.md, the current `BrowserPanel.tsx` and its
  CSS, and the spec. It writes:
  - the toolbar layout: Back, Forward, Reload/Stop, address field with the
    indicator, title, DevTools, comment mode, → Agent
  - the suggestion list
  - the loading bar
  - the waiting overlay: text, the three buttons, the "Set dev server command…"
    inline field and "Change command", and the 10-minute stopped state
  - the non-local error overlay
  - the blocked-input message
  - focus and keyboard behaviour (Ctrl+L, Ctrl+Shift+R, arrows and Esc in
    suggestions)
  - the exact tokens and exact copy

  Copy given in the spec (§5.3, §5.4) is binding.
- [ ] **Step 2: Commit:** `docs(spec): browser preview UI`.

### Task 5: BrowserPanel UI

**Files:**
- Modify: `src/renderer/src/components/BrowserPanel.tsx`, `src/renderer/src/styles.css`
- Create: `src/renderer/src/components/BrowserOverlays.tsx` (the waiting and error
  overlays) and `src/renderer/src/browserView.ts` (pure helpers: the indicator kind,
  error-code classification, suggestion ranking, the overlay text)
- Test: `tests/browserView.test.ts`

**Interfaces:**
- Consumes: Task 1 (`resolveInput`, `isLocalUrl`), Task 2's preload
  (`waitStart`/`waitStop`/`onWaitUp`/`devCommand`), the Task 3 store API, and the
  Task 4 UI spec (the authority for copy and tokens).
- [ ] **Step 1: Write failing tests** for `browserView.ts`:
  - the indicator: local, secure or not-secure
  - `isWaitError` for each listed code, and false for -3 (aborted)
  - suggestion ranking: local first, then recency, max 6, prefix before substring
  - the overlay text with host:port
- [ ] **Step 2:** Run it. Expect FAIL.
- [ ] **Step 3: Implement.**
  - **Load and wait:** Enter goes through `resolveInput`. Blocked input shows the
    message and does not load. `did-fail-load` triggers the waiting overlay and
    `waitStart`, and `onWaitUp` reloads the page.
  - **State and navigation:** `did-navigate` calls `setBrowserUrl`. A project switch
    loads `browserState[pid].url ?? START_URL` and calls `waitStop`.
  - **Basics:** the loading bar, Stop, hard reload, DevTools, Ctrl+L, the title and
    the indicator.
  - **Comment mode:** it is off and disabled while an overlay is up. Comments are
    kept.
- [ ] **Step 4:** Run `npm test`, `npm run typecheck` and `npx electron-vite build`.
  Then do a run-app pass with a scratch userDataDir:
  - type each Task 1 example into the address bar and check where it goes
  - point at a closed local port, see the waiting overlay, start a server, and watch
    the page load by itself (any `npx http-server`-style static server in a temp
    folder works)
  - check Start dev server against a scratch project with a `dev` script, including
    the second-click reuse
  - check the suggestions, DevTools and the loading bar

  Take screenshots in two themes.
- [ ] **Step 5: Commit:** `feat(browser): dev-preview toolbar, suggestions and waiting screen`.
