/**
 * When an agent that finished its turn should reach you on the desktop.
 *
 * Only when the DevDeck window is not focused: inside the window the deck-key
 * ring and inbox already carry it. And once per session per absence: an agent
 * that finishes three turns while you are at lunch is one "come back", not
 * three. Focusing the window ends the absence and re-arms every session.
 *
 * With one exception: a turn that ended with a command still running was not
 * necessarily the finish. If something that was running then is gone now, the
 * agent has come back from it, and that is news - otherwise the notice about
 * starting a test run would use up the one about its result. A dev server that
 * stays up never repeats it, and a turn that ended with nothing running is the
 * last word for this absence.
 */
export class WaitingNotices {
    /** What was still running at each session's last hand-back this absence. */
    private running = new Map<string, readonly string[]>()

    /** True if this session should raise a desktop notification now. */
    shouldNotify(termId: string, enabled: boolean, windowFocused: boolean, running: readonly string[] = []): boolean {
        if (!enabled || windowFocused) return false
        const before = this.running.get(termId)
        if (before?.length === 0) return false
        this.running.set(termId, running)
        // Only a pure shrink: a command that ended while another began is a
        // chain still going, and one notice per link would be a nag.
        return !before || (running.length < before.length && running.every((id) => before.includes(id)))
    }

    /** The user is back: the next finish of any session may notify again. */
    reset(): void {
        this.running.clear()
    }
}

/**
 * The toast body: which agent, and that it is waiting on you. With tasks still
 * running it does not say "finished": DevDeck cannot know whether they end.
 */
export function waitingText(label: string, running = 0): string {
    if (running > 0) return `${label} ended its turn - ${running} task${running === 1 ? "" : "s"} still running`
    return `${label} finished and is waiting for you`
}
