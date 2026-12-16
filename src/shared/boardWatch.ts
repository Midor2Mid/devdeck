/**
 * The watch-list payload the renderer sends main for Task-board card activity.
 * In shared/ so preload and main type the same shape without a cross-layer edge.
 * Main treats every field as untrusted (see `parseWatchList` in main/boardActivity.ts).
 */
export interface WatchEntry {
    cardId: string
    termId: string
    /** Selects a transcript folder by Claude Code's encoding; never opened as a path. */
    cwd: string
    /** Epoch ms; transcript entries stamped earlier are not counted. */
    dispatchedAt: number
    /**
     * The card is in Doing. Outside Doing a card keeps the transcript it already
     * has and is never moved to another one: a `/clear` in a filed card's
     * still-open pane is unrelated work, not more of the card's.
     */
    doing: boolean
}
