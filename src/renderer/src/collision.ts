import { sameDir } from "../../shared/paths"

/**
 * The Board's collision line: a running card's folder and another running
 * card's folder both have changes to the same file.
 *
 * Never blocks anything. Claims only what the data shows. The file lists come
 * from `git status` plus the branch diff of each card's FOLDER - which can
 * include the user's own hand edits, commits from before the card started, and
 * work an agent finished long ago. So the line says "also changed in Card B's
 * folder", never "Card B is editing".
 *
 * Deliberately NOT shown:
 *  - for a card that has not changed anything yet - a warning needs a shared
 *    file, and a prediction on every fresh card is how a line stops being read;
 *  - for two cards in the same folder - git cannot separate their edits, and
 *    Mission's ownership warning already covers two agents in one tree.
 *
 * Pure, so the rule and the wording are pinned by tests/collision.test.ts.
 */

export interface CardFiles {
    id: string
    title: string
    /** The folder the card's agent works in: its worktree, else the project root. */
    cwd: string
    /** Files that folder has changed; null = git could not tell us (unknown, not none). */
    files: string[] | null
    /** The list hit main's ceiling, so a shared file past it would be missed. */
    clipped?: boolean
}

export interface Collision {
    otherId: string
    otherTitle: string
    /** Files changed in both folders, as git prints them (repo-relative). */
    files: string[]
    /** Either folder's list was clipped, so this list may be incomplete. */
    incomplete?: boolean
}

/**
 * Every collision each card has with the other running cards of its project:
 * the files both folders have changed, for folders that differ. Unknown or
 * empty on either side is no collision.
 *
 * Callers pass cards of ONE project; files are repo-relative, so comparing
 * across repos would match `src/index.ts` in two unrelated projects.
 */
export function findCollisions(cards: CardFiles[]): Record<string, Collision[]> {
    const out: Record<string, Collision[]> = {}
    for (const x of cards) {
        if (!x.files || x.files.length === 0) continue
        const mine = new Set(x.files)
        const hits: Collision[] = []
        for (const y of cards) {
            if (y.id === x.id || !y.files || sameDir(x.cwd, y.cwd)) continue
            const files = y.files.filter((f) => mine.has(f))
            if (!files.length) continue
            const incomplete = !!(x.clipped || y.clipped)
            hits.push({ otherId: y.id, otherTitle: y.title, files, ...(incomplete ? { incomplete } : {}) })
        }
        if (hits.length) out[x.id] = hits
    }
    return out
}

/** A card title short enough to sit inside a sentence on another card. */
export function shortTitle(title: string, max = 40): string {
    const one = title.replace(/\s+/g, " ").trim()
    return one.length > max ? one.slice(0, max - 1).trimEnd() + "…" : one
}

/**
 * The visible line, in parts so the file can be set in mono, FILE FIRST:
 * `src/x.ts` + ` +2` + ` also changed in Card “B”'s folder`. The line is one
 * row and ellipsised, so whatever comes last is what gets cut - and the file
 * is the part worth reading. The title is shortened harder here than in the
 * tip, which has everything.
 */
export function collisionParts(hits: Collision[]): { file: string; more: string; rest: string } {
    const [first, ...rest] = hits
    const extra = first.files.length - 1 + rest.length
    return {
        file: first.files[0],
        more: extra > 0 ? ` +${extra}` : "",
        rest: ` also changed in Card “${shortTitle(first.otherTitle, 24)}”'s folder`
    }
}

/** The whole line as plain text (aria-label, tests). */
export function collisionText(hits: Collision[]): string {
    const p = collisionParts(hits)
    return p.file + p.more + p.rest
}

/**
 * The tooltip. Every line ends with a full stop: the tooltip layer collapses
 * newlines, and without one two lines read as one run-on sentence.
 */
export function collisionTip(hits: Collision[]): string {
    const lines = hits.map((h) => {
        const listed = h.files.slice(0, 10).join(", ")
        const extra = h.files.length > 10 ? ` and ${h.files.length - 10} more` : ""
        return `Also changed in Card “${shortTitle(h.otherTitle)}”'s folder: ${listed}${extra}.`
    })
    const partial = hits.some((h) => h.incomplete)
        ? "\nOne of these folders has so many changed files that DevDeck stopped listing them, so this list may be incomplete."
        : ""
    return (
        lines.join("\n") +
        partial +
        "\nChanges in either folder may be yours or an agent's. Two agents changing one file can overwrite each other when merged. Nothing is blocked."
    )
}
