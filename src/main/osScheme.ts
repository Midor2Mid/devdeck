import { execFile, spawnSync } from "node:child_process"
import { nativeTheme } from "electron"
import { regExePath } from "./gitBash"

/**
 * The OS light/dark setting, read independently of `nativeTheme.themeSource`.
 *
 * Why this exists: the title bar follows the active theme (Washi light,
 * Sumi/Slate dark), and on Windows the only handle Electron gives on a native
 * title bar's colour is `nativeTheme.themeSource`. Setting it also overrides
 * everything that USED to tell us the OS scheme - `shouldUseDarkColors` and the
 * renderer's `prefers-color-scheme` both report themeSource once it is "dark" or
 * "light" - so Match system would be reading back the value we just wrote, and
 * could never flip again. The registry value below is what Windows itself
 * writes when the user changes "Choose your app mode"; it does not care what
 * this process told Chromium.
 *
 * Off Windows there is no such value, and themeSource is never set there (see
 * `setTitleBarMode`), so `shouldUseDarkColors` still IS the OS scheme.
 */

export type TitleBarMode = "dark" | "light"

const PERSONALIZE = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"
const VALUE = "AppsUseLightTheme"

/**
 * OS dark from `reg query ... /v AppsUseLightTheme` output, or null when the
 * output does not carry the value. The value is a DWORD: 0 = apps dark, 1 =
 * apps light. A machine that has never touched the setting has no value at
 * all, and Windows treats that as light - but "absent" is returned as null so
 * the caller can choose its fallback rather than this parser guessing.
 */
export function parseOsDark(stdout: unknown): boolean | null {
    if (typeof stdout !== "string") return null
    const m = /^\s*AppsUseLightTheme\s+REG_DWORD\s+0x([0-9a-f]+)\s*$/im.exec(stdout)
    if (!m) return null
    return parseInt(m[1], 16) === 0
}

const regArgs = ["query", PERSONALIZE, "/v", VALUE]

/**
 * The value Windows uses when the registry has no answer. A fresh profile has
 * no `AppsUseLightTheme` and is light; reg.exe failing outright (blocked by the
 * AV, a stripped image) says nothing about the scheme, and light is what the
 * OS would paint for that same missing value.
 */
const WINDOWS_DEFAULT_DARK = false

/** Synchronous read, for the one moment that cannot wait: before the window exists. */
export function readOsDarkSync(platform: NodeJS.Platform = process.platform): boolean {
    if (platform !== "win32") return nativeTheme.shouldUseDarkColors
    const reg = regExePath()
    if (!reg) return WINDOWS_DEFAULT_DARK
    try {
        // reg.exe, not PowerShell: the AV on the author's machine kills
        // powershell.exe children, and this runs on the startup path.
        const r = spawnSync(reg.exe, regArgs, { cwd: reg.cwd, encoding: "utf8", windowsHide: true, timeout: 3000 })
        return parseOsDark(r.stdout) ?? WINDOWS_DEFAULT_DARK
    } catch {
        return WINDOWS_DEFAULT_DARK
    }
}

/** Asynchronous read, for polling: a blocking spawn every few seconds would stall main. */
export function readOsDark(platform: NodeJS.Platform = process.platform): Promise<boolean> {
    if (platform !== "win32") return Promise.resolve(nativeTheme.shouldUseDarkColors)
    const reg = regExePath()
    if (!reg) return Promise.resolve(WINDOWS_DEFAULT_DARK)
    return new Promise((resolve) => {
        try {
            execFile(reg.exe, regArgs, { cwd: reg.cwd, encoding: "utf8", windowsHide: true, timeout: 3000 }, (_err, stdout) => {
                // A missing value exits 1 with empty stdout: that is the
                // default, not an error worth surfacing.
                resolve(parseOsDark(stdout) ?? WINDOWS_DEFAULT_DARK)
            })
        } catch {
            resolve(WINDOWS_DEFAULT_DARK)
        }
    })
}

/** The title bar payload from the renderer, validated: anything else is refused. */
export function parseTitleBarRequest(v: unknown): { mode: TitleBarMode; followOs: boolean } | null {
    if (!v || typeof v !== "object") return null
    const { mode, followOs } = v as { mode?: unknown; followOs?: unknown }
    if (mode !== "dark" && mode !== "light") return null
    if (typeof followOs !== "boolean") return null
    return { mode, followOs }
}

/**
 * Paint the native title bar (and the native menu bar and dialogs, which take
 * the same switch) in this mode. Windows only: elsewhere themeSource is left at
 * "system", because there `shouldUseDarkColors` is the only OS-scheme source
 * and fixing themeSource would blind Match system.
 */
export function setTitleBarMode(mode: TitleBarMode, platform: NodeJS.Platform = process.platform): void {
    if (platform !== "win32") return
    if (nativeTheme.themeSource !== mode) nativeTheme.themeSource = mode
}

export interface OsSchemeWatchDeps {
    read: () => Promise<boolean>
    onChange: (osDark: boolean) => void
    intervalMs?: number
    setInterval?: (fn: () => void, ms: number) => unknown
    clearInterval?: (handle: unknown) => void
}

/**
 * Tells the renderer when the OS scheme changes, only while Match system is on.
 *
 * Polled, because nothing else is reliable once themeSource is fixed: Electron's
 * `updated` is about the values IT reports, which no longer move with the OS.
 * It is still wired in as a prompt (`poke`) alongside window focus - changing
 * the setting means visiting the Settings app, so the focus that brings the
 * user back is the moment worth checking - and the poll catches the rest
 * (a scheduled light/dark switch while DevDeck is in front). One async reg.exe
 * every few seconds, and none at all while Match system is off.
 *
 * `onChange` fires only on a real change from the last value seen, so the
 * renderer is not woken for every poll.
 */
export function createOsSchemeWatch(initial: boolean, deps: OsSchemeWatchDeps) {
    const every = deps.intervalMs ?? 5000
    const setI = deps.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms))
    const clearI = deps.clearInterval ?? ((h: unknown) => clearInterval(h as NodeJS.Timeout))
    let last = initial
    let timer: unknown = null
    let inFlight = false

    const poke = async (): Promise<void> => {
        if (timer === null || inFlight) return
        inFlight = true
        try {
            const now = await deps.read()
            // Match system may have been turned off while reg.exe ran.
            if (timer !== null && now !== last) {
                last = now
                deps.onChange(now)
            }
        } catch {
            /* a failed read keeps the last known value */
        } finally {
            inFlight = false
        }
    }

    return {
        /** Start or stop following the OS. Idempotent. */
        setActive(on: boolean): void {
            if (on && timer === null) {
                timer = setI(() => void poke(), every)
                void poke()
            } else if (!on && timer !== null) {
                clearI(timer)
                timer = null
            }
        },
        poke,
        current: (): boolean => last,
        active: (): boolean => timer !== null
    }
}
