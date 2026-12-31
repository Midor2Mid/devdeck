export {
    composeFeedback,
    FEEDBACK_CAP,
    FEEDBACK_HEADER,
    feedbackInputFrom,
    stripConsoleFormat,
    safeUrl,
    stripUrlsIn,
    boundField,
    type FeedbackComment,
    type FeedbackInput
} from "../../shared/browserFeedbackFile"

// The Browser panel's comment tray and its → Agent copy. The feedback itself
// is composed in shared/browserFeedbackFile.ts - main composes the file the
// agent reads from the same function, with its own redaction.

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
    // The hand-over is a file in the project, not text in the terminal: said
    // where the user acts, not only in the line the agent is typed.
    const tip = `Send ${comments} to ${target} (saved as a file in .devdeck/feedback/)`
    return { tip, label: tip }
}

/** The confirmation after a send: what was written where, and who was asked to read it. Pure. */
export function savedCopy(file: string, target: string): string {
    return `Saved to ${file} and sent to ${target}.`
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
