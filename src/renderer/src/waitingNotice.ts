/**
 * When an agent that finished its turn should reach you on the desktop.
 *
 * Only when the DevDeck window is not focused: inside the window the deck-key
 * ring and inbox already carry it. And once per session per absence: an agent
 * that finishes three turns while you are at lunch is one "come back", not
 * three. Focusing the window ends the absence and re-arms every session.
 */
export class WaitingNotices {
    private notified = new Set<string>()

    /** True if this session should raise a desktop notification now. */
    shouldNotify(termId: string, enabled: boolean, windowFocused: boolean): boolean {
        if (!enabled || windowFocused || this.notified.has(termId)) return false
        this.notified.add(termId)
        return true
    }

    /** The user is back: the next finish of any session may notify again. */
    reset(): void {
        this.notified.clear()
    }
}

/** The toast body: which agent, and that it is waiting on you. */
export function waitingText(label: string): string {
    return `${label} finished and is waiting for you`
}
