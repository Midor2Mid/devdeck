import { cleanLine, cleanText } from "../../shared/safeText"
import type { PickedElement } from "../../shared/browserPick"

// The "→ Agent" feedback from the Browser panel. Main writes it to a file in
// the project and types only a fixed line naming that file, once it has
// probed that an agent is there (main/agentSend.ts). Almost all of it is written by
// the page: picked fields, console messages, request URLs and methods. A page
// that runs console.error("\x1b[Z") would otherwise type Shift+Tab (Claude
// Code's permission-mode cycle) into the agent, and a "\r" inside a message
// would submit half a prompt (review I2). So every item is cleaned to one line
// (cleanLine: no C0/C1, no ESC, no bidi or zero-width controls) and capped,
// and the whole prompt is capped, before anything is composed.

export interface FeedbackComment extends PickedElement {
    note: string
}

export interface FeedbackInput {
    comments: FeedbackComment[]
    console: { level: number; message: string }[]
    /** null when network capture is unavailable. */
    net: { method: string; url: string; status: number; failed: boolean }[] | null
    screenshot: string | null
}

/** Characters per item, and for the prompt before the screenshot line. */
export const FEEDBACK_CAP = { line: 300, url: 500, note: 1000, method: 16, total: 8000 } as const

/** How many console problems and failed requests are listed (the most recent). */
const RECENT = 15

/** Cut to `n` characters without splitting a surrogate pair. */
function cap(s: string, n: number): string {
    if (s.length <= n) return s
    const code = s.charCodeAt(n - 1)
    return s.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n)
}

const one = (s: string, n: number): string => cap(cleanLine(String(s)), n)

/**
 * A picked element's text as one quotable line. `innerText` keeps the page's
 * block boundaries as newlines, and a `<p>` collapsed them to spaces, so a card
 * quoted as "Widget A very useful widget. Buy now". The boundaries stay
 * visible as " / ". Pure.
 */
export function quotedText(text: string): string {
    return text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" / ")
}

/**
 * The page a comment-tray row belongs to, shown only when it is not the page
 * on screen - the tray outlives a navigation, and a row from the last page
 * looked like a comment on this one. Path (and query) on the same host; host
 * and path on another. `null` when it is the current page. Pure.
 */
export function commentPageLabel(url: string, currentUrl: string): string | null {
    if (url === currentUrl) return null
    try {
        const u = new URL(url)
        const cur = currentUrl ? new URL(currentUrl) : null
        const path = u.pathname + u.search
        return cur && cur.host === u.host ? path : u.host + path
    } catch {
        return url || null
    }
}

// One CSS argument as Chromium joins it into a console line: declarations that
// each end in ";" (lowercase property names, so "Error: x;" prose is not one),
// optionally closed by one unterminated single-token declaration - or that
// single declaration alone, but only for a property name nobody writes as prose.
const DECL = String.raw`[a-z][a-z-]*\s*:\s*[^;:]*?;`
const LAST = String.raw`[a-z][a-z-]*\s*:\s*[^\s;:]+`
const LONE = String.raw`(?:color|background(?:-color)?|font-(?:weight|size|style|family)|padding|margin|border(?:-[a-z]+)?|text-[a-z]+)\s*:\s*[^\s;:]+`
const CSS_ARG = new RegExp(String.raw`(?<!\S)(?:(?:${DECL}\s*)+(?:${LAST})?|${LONE})`)

/**
 * A console line without its `%c` styling: the directives and as many CSS
 * arguments as there were directives. Electron's own security warning reached
 * the agent as "%cElectron Security Warning ... font-weight: bold; ...", the
 * format string and its style argument joined into the text. A line with no
 * `%c` is returned as it was. Pure.
 */
export function stripConsoleFormat(message: string): string {
    const directives = message.split("%c").length - 1
    if (directives === 0) return message
    let out = message.split("%c").join("")
    for (let i = 0; i < directives; i++) {
        const m = CSS_ARG.exec(out)
        if (!m) break
        out = out.slice(0, m.index) + out.slice(m.index + m[0].length)
    }
    return out.replace(/\s{2,}/g, " ").trim()
}

/** The prompt text, ending in a newline. */
export function composeFeedback(input: FeedbackInput): string {
    const byUrl = new Map<string, FeedbackComment[]>()
    for (const c of input.comments) {
        const url = one(c.url, FEEDBACK_CAP.url)
        byUrl.set(url, [...(byUrl.get(url) ?? []), c])
    }
    let text = "Feedback from the browser:\n"
    for (const [url, list] of byUrl) {
        // Page fields are JSON strings: a quote or backslash the page put in
        // an id or a text is escaped, so it cannot close the field early and
        // pass the rest off as the user's note (review M2). The note is the
        // user's own words and stays bare, after a label.
        text += `\nPage: ${JSON.stringify(url)}\n`
        list.forEach((c, i) => {
            const note = one(c.note, FEEDBACK_CAP.note)
            const sel = JSON.stringify(one(c.selector, FEEDBACK_CAP.line))
            const said = JSON.stringify(one(c.text, FEEDBACK_CAP.line))
            text += `  ${i + 1}. element ${sel} text ${said}${note ? " - note: " + note : ""}\n`
        })
    }

    // Recent console errors/warnings (level >= 2).
    const problems = input.console.filter((l) => l.level >= 2).slice(-RECENT)
    if (problems.length) {
        text += "\nConsole errors/warnings:\n"
        for (const l of problems) text += `  - ${one(stripConsoleFormat(l.message), FEEDBACK_CAP.line)}\n`
    }

    // Network: summary + any failed / non-2xx requests.
    if (input.net?.length) {
        const bad = input.net.filter((r) => r.failed || r.status >= 400)
        text += `\nNetwork: ${input.net.length} requests, ${bad.length} failed/4xx/5xx\n`
        for (const r of bad.slice(-RECENT)) {
            const status = r.failed ? "FAILED" : String(Math.trunc(Number(r.status)) || 0)
            text += `  - ${one(r.method, FEEDBACK_CAP.method)} ${status} ${one(r.url, FEEDBACK_CAP.url)}\n`
        }
    }

    if (text.length > FEEDBACK_CAP.total) text = cap(text, FEEDBACK_CAP.total) + "\n[truncated]\n"
    if (input.screenshot) text += `\nScreenshot: ${one(input.screenshot, FEEDBACK_CAP.url)}\n`
    // Every piece was cleaned above; this is the last line of defence for
    // anything a future edit adds without cleaning.
    return cleanText(text) + "\n"
}

/** A tray row: sent rows stay, marked with where they went, until the next page load or Clear. */
export interface TrayRow {
    /** The session it was sent to, by name; absent while unsent. */
    sentTo?: string
}

/** The rows → Agent would send: the ones not sent yet. Pure. */
export function unsent<T extends TrayRow>(rows: T[]): T[] {
    return rows.filter((r) => !r.sentTo)
}

/** Mark every unsent row as sent to `target`. Pure. */
export function markSent<T extends TrayRow>(rows: T[], target: string): T[] {
    return rows.map((r) => (r.sentTo ? r : { ...r, sentTo: target }))
}

/** Drop the sent rows - the same array when there are none, so a no-op set stays a no-op. Pure. */
export function dropSent<T extends TrayRow>(rows: T[]): T[] {
    return rows.some((r) => r.sentTo) ? rows.filter((r) => !r.sentTo) : rows
}

/**
 * The → Agent button's words. The send goes to the last agent you focused,
 * which can be in another project's tab, so the tip, the accessible name and
 * the confirmation all name it. `target` is null when there is no agent. Pure.
 */
export function sendCopy(
    n: number,
    target: string | null
): { tip: string; label: string } {
    const comments = `${n} comment${n === 1 ? "" : "s"}`
    if (n === 0) {
        const tip = "Add a comment first: turn on comment mode and click an element"
        return { tip, label: `Send comments to the agent. Unavailable: ${tip}` }
    }
    if (!target) {
        const tip = "No agent session yet. Start one to send comments"
        return { tip, label: `Send comments to the agent. Unavailable: ${tip}` }
    }
    return { tip: `Send ${comments} to ${target}`, label: `Send ${comments} to ${target}` }
}

/** Which project's tab holds `termId`, or undefined when no tab does (closed). Pure. */
export function projectOfTerm(
    tabsByProject: Readonly<Record<string, readonly { root: unknown }[]>>,
    termId: string,
    hasLeaf: (root: never, termId: string) => boolean
): string | undefined {
    return Object.keys(tabsByProject).find((pid) =>
        tabsByProject[pid].some((t) => hasLeaf(t.root as never, termId))
    )
}

/** Why a bound send was not made, in the words its toast uses. */
export type SendRefusal = "gone" | "moved" | "project-changed"

export const SEND_REFUSED: Record<SendRefusal, string> = {
    gone: "that session has closed",
    moved: "that session is no longer where it was when you clicked",
    "project-changed": "you switched project while it was being prepared"
}

/**
 * May a send bound at click time still go? The click named one session; the
 * capture (network, screenshot) takes real time, in which the session can
 * close or the user can switch project. Resolving the target again at send
 * time would type the comments into whichever agent was focused LAST, not the
 * one the button named. Pure.
 */
export function checkBoundSend(
    bound: { termProject: string; activeProject: string },
    now: { termProject: string | undefined; activeProject: string }
): SendRefusal | null {
    if (now.activeProject !== bound.activeProject) return "project-changed"
    if (now.termProject === undefined) return "gone"
    if (now.termProject !== bound.termProject) return "moved"
    return null
}

/** Mark as sent only the rows whose ids went out. Pure. */
export function markSentIds<T extends TrayRow & { id: string }>(rows: T[], ids: ReadonlySet<string>, target: string): T[] {
    return rows.map((r) => (ids.has(r.id) && !r.sentTo ? { ...r, sentTo: target } : r))
}
