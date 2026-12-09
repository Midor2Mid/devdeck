import type { ConfirmOptions } from "./confirm"

/**
 * What removing a worktree would destroy, as far as we could find out.
 *
 * `files === null` means `git status` did not answer. That is NOT "clean": a
 * failed read rendered as zero is how the remove button came to delete
 * uncommitted work in one click.
 */
export interface RemovalRisk {
    branch: string
    files: string[] | null
    /** Open terminal panes whose working directory is inside the worktree. */
    panes: number
}

const MAX_LISTED = 5

/**
 * The confirmation to show before removing a worktree, or `null` when nothing
 * would be lost: the folder is clean, nothing runs in it, and the branch is
 * kept either way. Pure, so the wording and the "when to ask" rule are tested.
 */
export function removalPrompt(risk: RemovalRisk): ConfirmOptions | null {
    const { branch, files, panes } = risk
    if (files !== null && files.length === 0 && panes === 0) return null

    const lines: string[] = []
    if (files === null) {
        lines.push("DevDeck couldn't read this worktree's git status, so it can't tell whether uncommitted work would be lost.")
    } else if (files.length > 0) {
        const listed = files.slice(0, MAX_LISTED).map((f) => "• " + f)
        const more = files.length - listed.length
        if (more > 0) listed.push(`• …and ${more} more`)
        lines.push(
            `${files.length} uncommitted ${files.length === 1 ? "file" : "files"} will be deleted for good:`,
            ...listed
        )
    }
    if (panes > 0) {
        lines.push(`${panes} open ${panes === 1 ? "terminal is" : "terminals are"} working in this folder and will lose it.`)
    }
    lines.push(`The branch "${branch}" is kept, so committed work is safe.`)

    return {
        title: "Remove this worktree?",
        message: lines.join("\n"),
        confirmLabel: "Delete folder and changes",
        cancelLabel: "Keep worktree",
        danger: true
    }
}
