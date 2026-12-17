import { sameDir } from "../../shared/paths"

/**
 * The Board's collision warning: two running cards about to edit the same file.
 *
 * Never blocks anything. It is a sentence on the card ("Card "B" is editing
 * src/x.ts") so the user can decide before two agents overwrite each other.
 * Pure, so the overlap rule and the wording are pinned by
 * tests/collision.test.ts.
 */

export interface CardFiles {
    id: string
    title: string
    /** The folder the card's agent works in: its worktree, else the project root. */
    cwd: string
    /** Files that tree has touched; null = git could not tell us (unknown, not none). */
    files: string[] | null
}

export interface Collision {
    otherId: string
    otherTitle: string
    /** The files behind the warning, as git prints them (repo-relative). */
    files: string[]
    /**
     * Both cards run in the SAME folder. Then git cannot say which agent wrote
     * what - it is one working tree - so the sentence says "same folder"
     * rather than claiming the other card wrote these files.
     */
    sameFolder: boolean
}

/**
 * Every collision each card has with the other running cards of its project.
 *
 * For card X against another card Y:
 *  - Y has touched nothing (or we could not tell): no warning about Y.
 *  - Same folder: warn with Y's files - they are X's files too.
 *  - X's own files unknown: no warning. Unknown is not "fresh".
 *  - X has touched nothing yet (a card that just started): warn with every
 *    file Y is editing, because X is about to start work in the same repo.
 *  - Otherwise: warn with the files both have touched, if any.
 *
 * Callers pass cards of ONE project; files are repo-relative, so comparing
 * across repos would match `src/index.ts` in two unrelated projects.
 */
export function findCollisions(cards: CardFiles[]): Record<string, Collision[]> {
    const out: Record<string, Collision[]> = {}
    for (const x of cards) {
        const mine = x.files ? new Set(x.files) : null
        const hits: Collision[] = []
        for (const y of cards) {
            if (y.id === x.id || !y.files || y.files.length === 0) continue
            let files: string[]
            const sameFolder = sameDir(x.cwd, y.cwd)
            if (sameFolder) files = y.files
            else if (!mine) continue
            else if (mine.size === 0) files = y.files
            else files = y.files.filter((f) => mine.has(f))
            if (files.length) hits.push({ otherId: y.id, otherTitle: y.title, files, sameFolder })
        }
        if (hits.length) out[x.id] = hits
    }
    return out
}

const MAX_TITLE = 40

/** A card title short enough to sit inside a sentence on another card. */
export function shortTitle(title: string): string {
    const one = title.replace(/\s+/g, " ").trim()
    return one.length > MAX_TITLE ? one.slice(0, MAX_TITLE - 1).trimEnd() + "…" : one
}

/** The visible line for a card's collisions. Names the first card and file only. */
export function collisionText(hits: Collision[]): string {
    const [first, ...rest] = hits
    const file = first.files[0]
    const more = first.files.length - 1
    const moreFiles = more > 0 ? ` and ${more} more ${more === 1 ? "file" : "files"}` : ""
    const head = first.sameFolder
        ? `Card “${shortTitle(first.otherTitle)}” works in this same folder - ${file}${moreFiles} changed there`
        : `Card “${shortTitle(first.otherTitle)}” is editing ${file}${moreFiles}`
    const others = rest.length ? `; ${rest.length} more ${rest.length === 1 ? "card overlaps" : "cards overlap"}` : ""
    return head + others
}

/** The tooltip: every card and up to ten files each. */
export function collisionTip(hits: Collision[]): string {
    const lines = hits.map((h) => {
        const listed = h.files.slice(0, 10).join(", ")
        const extra = h.files.length > 10 ? ` and ${h.files.length - 10} more` : ""
        const verb = h.sameFolder ? "shares this folder; changed there:" : "is editing"
        return `“${shortTitle(h.otherTitle)}” ${verb} ${listed}${extra}`
    })
    return (
        lines.join("\n") +
        "\nTwo agents editing one file can overwrite each other. Nothing is blocked - this is a heads-up."
    )
}
