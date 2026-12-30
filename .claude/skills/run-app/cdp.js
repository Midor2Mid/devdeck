// Reusable harness to launch the built DevDeck Electron app and drive its
// renderer over the Chrome DevTools Protocol. Windows-native (no xvfb).
//
// Usage (see SKILL.md for the full recipe):
//   const { withApp, sleep } = require("./cdp")
//   withApp(async (cdp) => {
//       await cdp.openTerminal()
//       await cdp.key("Ctrl+Shift+F")
//       console.log(await cdp.state())
//       await cdp.screenshot("C:/path/to/shot.png")
//   }, { debugPort: 9731, seed: {}, strictBuild: true })
const { spawn, execFileSync } = require("child_process")
const http = require("http")
const fs = require("fs")
const os = require("os")
const path = require("path")

// repo root = <repo>/.claude/skills/run-app/ -> ../../..
const PROJ = path.resolve(__dirname, "../../..")
// The bundled deps must be required by absolute path (this file runs from .claude).
const WebSocket = require(path.join(PROJ, "node_modules/ws"))
const electronPath = require(path.join(PROJ, "node_modules/electron"))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// GET JSON with a hard timeout so a stalled CDP endpoint can't hang the run.
function getJson(url, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, (res) => {
            let b = ""
            res.on("data", (d) => (b += d))
            res.on("end", () => {
                try {
                    resolve(JSON.parse(b))
                } catch (e) {
                    reject(e)
                }
            })
        })
        req.on("error", reject)
        req.setTimeout(timeoutMs, () => req.destroy(new Error("getJson timeout")))
    })
}

// Physical keys on a US layout: name -> [code, virtual key code, text, shifted text].
// The app matches some chords on `code` and others on `key`, so both must be right.
const KEYS = {
    Enter: ["Enter", 13, "\r", "\r"],
    Escape: ["Escape", 27],
    Tab: ["Tab", 9],
    Backspace: ["Backspace", 8],
    Delete: ["Delete", 46],
    Home: ["Home", 36],
    End: ["End", 35],
    PageUp: ["PageUp", 33],
    PageDown: ["PageDown", 34],
    ArrowLeft: ["ArrowLeft", 37],
    ArrowUp: ["ArrowUp", 38],
    ArrowRight: ["ArrowRight", 39],
    ArrowDown: ["ArrowDown", 40],
    " ": ["Space", 32, " ", " "],
    ",": ["Comma", 188, ",", "<"],
    ".": ["Period", 190, ".", ">"],
    "/": ["Slash", 191, "/", "?"],
    ";": ["Semicolon", 186, ";", ":"],
    "'": ["Quote", 222, "'", "\""],
    "[": ["BracketLeft", 219, "[", "{"],
    "]": ["BracketRight", 221, "]", "}"],
    "\\": ["Backslash", 220, "\\", "|"],
    "-": ["Minus", 189, "-", "_"],
    "=": ["Equal", 187, "=", "+"],
    "`": ["Backquote", 192, "`", "~"]
}
for (let i = 0; i < 26; i++) {
    const c = String.fromCharCode(97 + i)
    KEYS[c] = ["Key" + c.toUpperCase(), 65 + i, c, c.toUpperCase()]
}
for (let i = 0; i < 10; i++) KEYS[i] = ["Digit" + i, 48 + i, String(i), ")!@#$%^&*("[i]]
for (let i = 1; i <= 12; i++) KEYS["F" + i] = ["F" + i, 111 + i]
const KEY_ALIASES = { Esc: "Escape", Space: " " }
const MODIFIERS = { alt: 1, ctrl: 2, shift: 8 }

// "Ctrl+Shift+F" -> the Input.dispatchKeyEvent fields for it.
function parseChord(chord) {
    const parts = chord.split("+")
    const last = parts.pop()
    let modifiers = 0
    for (const p of parts) {
        const bit = MODIFIERS[p.toLowerCase()]
        if (!bit) throw new Error(`unknown modifier "${p}" in "${chord}"`)
        modifiers |= bit
    }
    const name = KEY_ALIASES[last] || (last.length === 1 ? last.toLowerCase() : last)
    if (!Object.hasOwn(KEYS, name)) throw new Error(`unknown key "${last}" in "${chord}"`)
    const [code, vk, plain, shifted] = KEYS[name]
    const text = modifiers & MODIFIERS.shift ? shifted : plain
    const key = text && name !== "Enter" ? text : name
    // Ctrl and Alt chords produce no character.
    const types = text && !(modifiers & (MODIFIERS.ctrl | MODIFIERS.alt))
    return { event: { key, code, windowsVirtualKeyCode: vk, modifiers }, text: types ? text : undefined }
}

// True once the workspace has loaded with a project open (view keys are inert without one).
const PROJECT_READY = `!!document.querySelector(".deck-view:not([aria-disabled])")`
// The visible pane's hidden input: where xterm.js receives keystrokes.
const TERMINAL_INPUT = `[...document.querySelectorAll(".xterm-helper-textarea")].find((e) => e.offsetParent)`

class CDP {
    constructor(ws) {
        this.ws = ws
        this.id = 0
        this.pending = new Map()
        ws.on("message", (raw) => {
            let m
            try {
                m = JSON.parse(raw)
            } catch {
                return
            }
            if (m.id && this.pending.has(m.id)) {
                this.pending.get(m.id)(m)
                this.pending.delete(m.id)
            }
        })
    }
    // Every command rejects after timeoutMs so one stuck call can't wedge the run.
    send(method, params = {}, timeoutMs = 15000) {
        const id = ++this.id
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id)
                reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`))
            }, timeoutMs)
            this.pending.set(id, (m) => {
                clearTimeout(timer)
                resolve(m)
            })
            try {
                this.ws.send(JSON.stringify({ id, method, params }))
            } catch (e) {
                clearTimeout(timer)
                this.pending.delete(id)
                reject(e)
            }
        })
    }
    // Evaluate JS in the renderer. Set awaitPromise for `window.api.*` calls.
    async evalu(expression, awaitPromise = false) {
        const r = await this.send("Runtime.evaluate", {
            expression,
            awaitPromise,
            returnByValue: true
        })
        if (r.result && r.result.exceptionDetails) {
            throw new Error(JSON.stringify(r.result.exceptionDetails))
        }
        return r.result && r.result.result ? r.result.result.value : undefined
    }
    // Click the first element matching a CSS selector; returns whether it existed.
    click(selector) {
        return this.evalu(
            `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.click(); return !!el; })()`
        )
    }
    text(selector) {
        return this.evalu(
            `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? el.textContent.trim() : null; })()`
        )
    }
    // Poll a JS expression until it is truthy and return its value.
    async waitFor(expression, timeoutMs = 10000) {
        const end = Date.now() + timeoutMs
        for (;;) {
            const value = await this.evalu(expression)
            if (value) return value
            if (Date.now() > end) throw new Error(`waitFor timed out after ${timeoutMs}ms: ${expression}`)
            await sleep(100)
        }
    }
    // Press a real key or chord: "Escape", "F1", "Ctrl+Shift+F".
    async key(chord, settleMs = 200) {
        const { event, text } = parseChord(chord)
        const down = { type: text ? "keyDown" : "rawKeyDown", ...event, ...(text ? { text } : {}) }
        for (const params of [down, { type: "keyUp", ...event }]) {
            const r = await this.send("Input.dispatchKeyEvent", params)
            if (r.error) throw new Error(`key "${chord}": ${r.error.message}`)
        }
        await sleep(settleMs)
    }
    // Type printable US-layout text into whatever has focus, one real keystroke per
    // character. Refuses newlines: in a terminal they would run the command.
    async type(text) {
        for (const ch of text) {
            const name = Object.keys(KEYS).find((k) => k.length === 1 && KEYS[k].indexOf(ch, 2) >= 2)
            if (!name) throw new Error(`type() cannot type ${JSON.stringify(ch)}`)
            await this.key(KEYS[name][2] === ch ? name : `Shift+${name}`, 0)
        }
        await sleep(100)
    }
    // Click a visible button by its text, aria-label or tooltip (exact string, or a
    // RegExp). Throws with the labels on screen, so a wrong guess is not a silent no-op.
    async clickButton(label) {
        const test =
            label instanceof RegExp
                ? `(s) => new RegExp(${JSON.stringify(label.source)}, ${JSON.stringify(label.flags.replace(/[gy]/g, ""))}).test(s)`
                : `(s) => s === ${JSON.stringify(label)}`
        const seen = await this.evalu(`(() => {
            const test = ${test}
            const names = (b) => [b.textContent, b.getAttribute("aria-label"), b.dataset.tip].filter(Boolean).map((s) => s.trim())
            const all = [...document.querySelectorAll("button")].filter((b) => b.offsetParent)
            const hit = all.find((b) => names(b).some(test))
            if (hit) hit.click()
            return hit ? null : all.map((b) => names(b)[0])
        })()`)
        if (seen) throw new Error(`no visible button matches ${label}; on screen: ${JSON.stringify(seen)}`)
        await sleep(200)
    }
    // Which view is showing, which windows are open over it, and where typing goes.
    state() {
        return this.evalu(`(() => {
            const label = (e) => e.getAttribute("aria-label") || e.className || e.tagName
            const windows = [...document.querySelectorAll(".switcher-backdrop, .modal-backdrop")].map((b) => b.firstElementChild)
            const a = document.activeElement
            const inside = windows.find((w) => w.contains(a))
            const view = document.querySelector(".deck-view[aria-selected=true] .deck-view-name")
            return {
                view: view ? view.textContent : null,
                windows: windows.map(label),
                focus: a.closest(".xterm") ? "terminal" : (inside ? label(inside) + " > " : "") + (a.placeholder || label(a))
            }
        })()`)
    }
    // Switch the main view by its name on the deck bar, e.g. "Mission" or "Terminal".
    async view(name) {
        const find = `[...document.querySelectorAll(".deck-view")].find((b) => b.querySelector(".deck-view-name").textContent === ${JSON.stringify(name)})`
        if (!(await this.evalu(PROJECT_READY))) throw new Error("views need an open project: pass `seed` to withApp")
        if (!(await this.evalu(`(() => { const b = ${find}; if (b) b.click(); return !!b })()`))) {
            throw new Error(`no view named "${name}"`)
        }
        await this.waitFor(`${find}.getAttribute("aria-selected") === "true"`)
    }
    // Show the Terminal view with a plain shell in it (reusing one if open) and focus it.
    async openTerminal() {
        await this.view("Terminal")
        await sleep(300) // an existing pane mounts after the view key lights
        if (!(await this.evalu(`!!${TERMINAL_INPUT}`))) await this.key("Ctrl+Shift+T")
        await this.waitFor(`!!${TERMINAL_INPUT}`)
        // Keys sent before the prompt can vanish. A pane that stays blank means the
        // shell did not start, so fail rather than test an empty box.
        await this.waitFor(`${TERMINAL_INPUT}.closest(".xterm").querySelector(".xterm-rows").textContent.trim() !== ""`, 15000)
        await sleep(500)
        await this.evalu(`${TERMINAL_INPUT}.focus()`)
        await this.waitFor(`document.activeElement === ${TERMINAL_INPUT}`, 2000)
    }
    // Reload the page and wait for it to come back. `window` globals and focus do not survive.
    async reload() {
        const hadProject = await this.evalu(PROJECT_READY)
        await this.evalu("window.__beforeReload = true")
        await this.send("Page.reload")
        const ready = hadProject ? PROJECT_READY : `!!document.querySelector(".deck-view")`
        await this.waitFor(`!window.__beforeReload && ${ready}`)
        await sleep(500) // let effects bind the key handlers
    }
    async screenshot(file) {
        const shot = await this.send("Page.captureScreenshot", { format: "png" })
        if (shot.result && shot.result.data) {
            fs.writeFileSync(file, Buffer.from(shot.result.data, "base64"))
            return file
        }
        throw new Error("captureScreenshot returned no data")
    }
}

// Force-kill the Electron process *tree*. On Windows `proc.kill()` only signals
// the launcher; Electron's GPU/renderer/utility children survive and keep Node's
// child handle open, so the run never exits. taskkill /T /F reaps the whole tree.
function killTree(proc) {
    if (proc.pid) {
        try {
            execFileSync("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore" })
            return
        } catch {
            /* fall through to a plain kill */
        }
    }
    try {
        proc.kill("SIGKILL")
    } catch {
        /* already gone */
    }
}

// Newest modification time under a file or folder.
function newestMtime(target) {
    const stat = fs.statSync(target)
    if (!stat.isDirectory()) return stat.mtimeMs
    return Math.max(0, ...fs.readdirSync(target).map((name) => newestMtime(path.join(target, name))))
}

// Why out/ does not match the source, or null when it is current. Each part is checked
// because a build that fails halfway leaves new and old parts side by side.
function staleBuild(root = PROJ) {
    const source = Math.max(...["src", "electron.vite.config.ts"].map((p) => newestMtime(path.join(root, p))))
    for (const part of ["out/main/index.js", "out/preload/index.js", "out/renderer/index.html"]) {
        const file = path.join(root, part)
        if (!fs.existsSync(file)) return `${file} is missing`
        const built = fs.statSync(file).mtimeMs
        if (built < source) {
            return `${file} was built ${new Date(built).toLocaleString()}, but the source changed ${new Date(source).toLocaleString()}`
        }
    }
    return null
}

// A throwaway profile holding one open project. `files` maps relative path -> text.
function seedProject({ name = "probe", git = false, files = {} } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "devdeck-run-"))
    const userDataDir = path.join(root, "profile")
    const projectDir = path.join(root, name)
    fs.mkdirSync(userDataDir)
    fs.mkdirSync(projectDir)
    for (const [rel, text] of Object.entries(files)) {
        const file = path.join(projectDir, rel)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, text)
    }
    if (git) execFileSync("git", ["init", "-q"], { cwd: projectDir })
    // main/projects.ts reads any other shape (a bare array, say) as "no projects".
    const store = { projects: [{ id: "p1", name, path: projectDir, addedAt: Date.now() }], activeId: "p1" }
    fs.writeFileSync(path.join(userDataDir, "projects.json"), JSON.stringify(store))
    return { root, userDataDir, projectDir }
}

// Launch the built app, attach to the renderer, run `fn(cdp)`, then tear down
// hard so Node exits promptly. Requires a current build (`npx electron-vite build`).
// `userDataDir` points app.getPath("userData") at a scratch dir instead of the
// real one - required for not touching real user state, and because DevDeck allows
// one instance per userData: with the user's own DevDeck open, a launch without it
// quits at once.
// `seed` ({} or { name, git, files }) makes a throwaway userData with one project
// open, sets cdp.projectDir, and deletes both afterwards.
// `strictBuild` refuses to run when out/ is older than the source; without it the
// run only warns.
async function withApp(
    fn,
    { debugPort = 9222, userDataDir = null, extraArgs = [], seed = null, strictBuild = false } = {}
) {
    if (seed && userDataDir) throw new Error("pass `seed` or `userDataDir`, not both")
    const stale = staleBuild()
    if (stale && strictBuild) throw new Error(`stale build: ${stale}`)
    const warnStale = () => stale && console.error(`[run-app] WARNING, stale build: ${stale}`)
    warnStale()
    const seeded = seed ? seedProject(seed) : null
    if (seeded) userDataDir = seeded.userDataDir
    // Windows marks a fully covered window hidden, and Chromium then paints nothing:
    // terminals stay blank and openTerminal() times out because of what is in front.
    const args = [
        ".",
        `--remote-debugging-port=${debugPort}`,
        "--disable-backgrounding-occluded-windows",
        "--disable-features=CalculateNativeWinOcclusion"
    ]
    if (userDataDir) args.push(`--user-data-dir=${userDataDir}`)
    const proc = spawn(electronPath, [...args, ...extraArgs], {
        cwd: PROJ,
        env: process.env,
        stdio: "ignore"
    })
    proc.on("error", () => {}) // don't let a spawn error become unhandled
    let exited = false
    proc.on("exit", () => (exited = true))
    let ws = null
    const cleanup = () => {
        if (ws) {
            try {
                ws.removeAllListeners()
                ws.terminate() // immediate close - don't wait on a handshake from a dying process
            } catch {
                /* ignore */
            }
            ws = null
        }
        killTree(proc)
        try {
            proc.unref()
        } catch {
            /* ignore */
        }
        if (seeded) {
            try {
                // Retries: Windows holds the files for a moment after the kill.
                fs.rmSync(seeded.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
            } catch (e) {
                console.error(`[run-app] could not delete ${seeded.root}: ${e.message}`)
            }
        }
        warnStale() // again, where the end of the output is what gets read
    }
    try {
        let page = null
        for (let i = 0; i < 40 && !page; i++) {
            await sleep(500)
            if (exited) {
                throw new Error("DevDeck exited at launch - is another instance using this userDataDir?")
            }
            try {
                const list = await getJson(`http://127.0.0.1:${debugPort}/json/list`)
                page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl)
            } catch {
                /* renderer not up yet */
            }
        }
        if (!page) throw new Error("renderer target never appeared (is the app built?)")

        ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false })
        await new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error("ws open timed out")), 10000)
            ws.once("open", () => {
                clearTimeout(t)
                resolve()
            })
            ws.once("error", (e) => {
                clearTimeout(t)
                reject(e)
            })
        })

        const cdp = new CDP(ws)
        await cdp.send("Runtime.enable")
        await cdp.send("Page.enable")
        await sleep(1500) // let React mount
        if (seeded) {
            cdp.projectDir = seeded.projectDir
            await cdp.waitFor(PROJECT_READY)
        }
        await fn(cdp)
    } finally {
        cleanup()
    }
}

module.exports = { withApp, sleep, PROJ, killTree, seedProject, staleBuild }
