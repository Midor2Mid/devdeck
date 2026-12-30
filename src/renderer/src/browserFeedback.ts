import { cleanLine, cleanText } from "../../shared/safeText"
import type { PickedElement } from "../../shared/browserPick"

// The "→ Agent" prompt from the Browser panel. sendToAgent types it straight
// into the agent's pty (store.ts writePty), and almost all of it is written by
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
        for (const l of problems) text += `  - ${one(l.message, FEEDBACK_CAP.line)}\n`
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
