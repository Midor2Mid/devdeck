/**
 * Bounds and resolution for the Terminal settings (audit2 TERMINAL-3/4/10).
 * Pure, so the clamping and the Git Bash choice are tested without a store.
 */

export const FONT_SIZE_MIN = 8
export const FONT_SIZE_MAX = 28
/**
 * Lines of scrollback per pane. xterm's own default is 1000, which a single
 * `npm install` overruns; Windows Terminal keeps 9001. 10,000 rows of a
 * 200-column pane is a few MB per pane in xterm's packed buffer, so the
 * ceiling is a memory bound, not a taste.
 */
export const SCROLLBACK_DEFAULT = 10_000
export const SCROLLBACK_MIN = 1_000
export const SCROLLBACK_MAX = 100_000

/**
 * Renderer memory one pane holds once its scrollback is full, in whole MB.
 * Measured (perf-2027-01-03, ~81-column panes): ~123 MB at 100,000 lines,
 * ~12-15 MB at 10,000, linear in lines. Wider panes hold more per line, so
 * the Settings copy says "about"; it is an estimate, never a reading.
 */
export const SCROLLBACK_KB_PER_LINE = 1.23
export function scrollbackMbPerPane(lines: number): number {
    return Math.max(1, Math.round((lines * SCROLLBACK_KB_PER_LINE) / 1000))
}

/**
 * A whole number inside [min, max], or `fallback` when `value` is not a
 * number at all. A number outside the range is clamped rather than refused,
 * so 200 becomes 28 instead of silently keeping whatever was there.
 */
export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN
    if (!Number.isFinite(n)) return fallback
    return Math.min(max, Math.max(min, Math.round(n)))
}

/**
 * What a number field commits for a draft the user is still typing: the
 * value when it is already inside the range (so 14 applies as you type it),
 * else nothing. A draft of "0" or "1" on the way to "12" must never reach a
 * terminal - 0 blanked every pane and was saved.
 */
export function liveDraftValue(draft: string, min: number, max: number): number | null {
    const t = draft.trim()
    if (!/^\d+$/.test(t)) return null
    const n = Number(t)
    return n >= min && n <= max ? n : null
}

/** The terminal block as loaded, with every bounded number brought back in range. */
export function normalizeTerminalNumbers<T extends { fontSize: number; scrollback: number }>(t: T, defaults: T): T {
    return {
        ...t,
        fontSize: clampInt(t.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, defaults.fontSize),
        scrollback: clampInt(t.scrollback, SCROLLBACK_MIN, SCROLLBACK_MAX, defaults.scrollback)
    }
}

/** The editor's bounded numbers, the same repair: its font size shared the unbounded field. */
export function normalizeEditorNumbers<T extends { fontSize: number; tabSize: number }>(e: T, defaults: T): T {
    return {
        ...e,
        fontSize: clampInt(e.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, defaults.fontSize),
        tabSize: clampInt(e.tabSize, 1, 8, defaults.tabSize)
    }
}

/**
 * The Git Bash binary to launch: the path set in Settings when there is one,
 * else what main found on this machine.
 *
 * `detected` has three states and they mean different things: `undefined`
 * (main has not answered yet), `null` (main looked and found none) and a
 * path. Only the path launches; the other two return null and the caller
 * says why instead of trying a binary that is not there.
 */
export function gitBashFile(override: string, detected: string | null | undefined): string | null {
    const typed = override.trim()
    // A typed path launches only if it is on a local drive: spawning from a
    // UNC path would authenticate to that host (same rule as main/gitBash.ts).
    if (typed) return /^[a-z]:[\\/]/i.test(typed) ? typed : null
    return detected ?? null
}

/**
 * Whether the Git Bash entry can be offered as launchable, and the reason
 * when it cannot - for the shell menu, which used to offer a hard-coded path
 * that did not exist on the machine.
 */
export function gitBashAvailability(
    override: string,
    detected: string | null | undefined
): { ok: true } | { ok: false; why: string } {
    if (override.trim()) return { ok: true }
    if (detected === undefined) return { ok: false, why: "Looking for Git Bash…" }
    if (detected === null) return { ok: false, why: "Git Bash not found - set its path in Settings → Terminal" }
    return { ok: true }
}

/**
 * What a pane prints when its shell cannot be resolved. Named for the shell
 * the pane asked for - it used to say "Custom is selected in Settings" for a
 * Custom tab opened from the menu while the default was PowerShell, which
 * was not true (audit2 TERMINAL-17).
 */
export function noShellMessage(kind: string, detected: string | null | undefined): string {
    if (kind === "gitbash") {
        return detected === undefined
            ? "\r\nDevDeck was still looking for Git Bash. Try again in a moment.\r\n"
            : "\r\nGit Bash wasn't found on this computer.\r\n" +
                  "Set the path to its bash.exe in Settings → Terminal → Git Bash path.\r\n"
    }
    return "\r\nNo custom shell to start: no path is set.\r\nSet one in Settings → Terminal (Default shell → Custom shell), or pick another shell.\r\n"
}
