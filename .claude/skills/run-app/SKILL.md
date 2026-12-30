---
name: run-app
description: Launch and drive the DevDeck Electron app on Windows to verify a change in the real UI — opens the built app, attaches to the renderer over the DevTools Protocol, clicks/types/evaluates/screenshots, and looks at the result. Use when asked to run the app, try a feature, screenshot the UI, or confirm a change works in the real window (not just tests).
---

# Running DevDeck

DevDeck runs **natively on Windows** (no xvfb, no Playwright). `cdp.js` next to
this file launches the built app and drives its renderer over the DevTools Protocol.

## 1. Build first (always)

The harness loads `out/` of **the checkout `cdp.js` sits in**, so build and require
it from the worktree you are changing. Join every step before the run with `&&`: a
failed step followed by `;` or a newline leaves the old build in place, and the run
then tests old code.

```bash
cd "<checkout>" && npx electron-vite build && node "<scratchpad>/scenario.js"
```

## 2. Write a scenario

Put it in the scratchpad, not the repo. Finish by saving a PNG and **Read-ing it**.

```js
const { withApp } = require("<checkout>/.claude/skills/run-app/cdp")

withApp(async (cdp) => {
    await cdp.openTerminal()
    await cdp.key("F1")
    console.log(await cdp.state()) // { view, windows, focus }
    await cdp.screenshot("<scratchpad>/shot.png")
}, { debugPort: 9731, seed: {}, strictBuild: true })
    .then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
```

Options:

- `seed: {}` opens a throwaway project in a throwaway profile and deletes both
  afterwards. `{ name, git: true, files: { "src/a.ts": "..." } }` fills it;
  its path is `cdp.projectDir`.
- `userDataDir` instead of `seed` when you manage the profile yourself, for example
  to launch twice on the same data. With neither, the run uses the **user's real
  profile**, and exits at launch if their DevDeck is open.
- `strictBuild: true` refuses to run when `out/` is older than `src/`. Without it
  the run only warns.
- `debugPort` must be unique among concurrent runs.

Helpers on `cdp`:

| Call | Does |
| --- | --- |
| `key("Ctrl+Shift+F")` | Real key press. Names: letters, digits, `F1`, `Escape`, `Tab`, `Enter`, `ArrowUp`... |
| `type("text")` | Real keystrokes into whatever has focus; refuses newlines |
| `openTerminal()` | Terminal view, a plain shell (reused if one is open), focused, prompt shown |
| `view("Mission")` | Switches the main view |
| `state()` | The view, the windows open over it, and where typing goes |
| `clickButton("New terminal")` | Clicks by exact text, aria-label or tooltip, or a RegExp; throws listing the labels on screen |
| `click(selector)` | Clicks a selector; returns `false` when nothing matched, so check it |
| `waitFor(js)` | Polls until the expression is truthy |
| `reload()` | Reloads and waits until the app is ready |
| `evalu(js, awaitPromise)`, `text(selector)`, `screenshot(file)`, `send(method, params)` | The basics |

## Traffic for the capture proxy

The renderer's `window.api.http.send` uses the main process's fetch and does **not** go
through the capture proxy. Start it with `window.api.proxy.start(8899)` and send requests
from the Node side through it (`http.request({ host: "127.0.0.1", port: 8899, path: "http://..." })`),
ideally to a throwaway local server so the run is offline and repeatable.

## Gotchas

- **Agent sessions cost money.** `Ctrl+Shift+Enter`, `Ctrl+Alt+\`, "Start a … session" and
  "+ Claude" start one. Use `openTerminal()` when you only need a terminal.
- **Set the starting point for every case.** The app reopens the last view, also
  after `reload()`, and the same chord can differ by view: `Ctrl+Shift+F` is find in
  Terminal and project search elsewhere. Call `view()` or `openTerminal()` first.
- **After `reload()`**, `window` globals and listeners you added are gone, and focus
  starts over.
- **Print `state()` after a key** before trusting what follows. A chord the app does
  not have does nothing, silently (there is no `Ctrl+,`, for one).
- **React re-render race.** Read the DOM in a **separate** `evalu` after a short
  `sleep`, not in the same expression as the click.
- **HTML5 drag-and-drop** cannot be simulated; verify it by hand.
- **Timeouts and teardown are handled.** Each CDP call rejects after 15s, and the
  whole Electron process tree is force-killed at the end.
