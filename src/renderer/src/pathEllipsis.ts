/**
 * Split a folder path so its END survives truncation.
 *
 * The palette's project rows used to ellipsise a path at the end, so three
 * sibling projects all read `C:/Users/Admin/AppData/Local/Temp/...`: the part
 * that tells same-named projects apart was the part that was cut. Rendered as
 * two runs - a `head` that gives up characters first and a `tail` that keeps
 * the parent folder and the leaf - the row becomes a middle ellipsis in CSS
 * alone, without measuring text.
 *
 * Separators are kept as typed (either `/` or `\`), and a trailing separator is
 * dropped so `C:/x/proj/` and `C:/x/proj` split the same way. A path with no
 * more segments than the tail asks for is all tail.
 */
export function splitPathTail(path: string, tailSegments = 2): { head: string; tail: string } {
    const trimmed = path.replace(/[\\/]+$/, "") || path
    let cut = trimmed.length
    for (let i = 0; i < tailSegments; i++) {
        const j = Math.max(trimmed.lastIndexOf("/", cut - 1), trimmed.lastIndexOf("\\", cut - 1))
        // No separator left, or only a leading root one ("/home"): there is
        // nothing worth hiding, so the whole path is the tail.
        if (j <= 0) return { head: "", tail: trimmed }
        cut = j
    }
    return { head: trimmed.slice(0, cut + 1), tail: trimmed.slice(cut + 1) }
}

/**
 * A palette project row's path as three runs: `head` (gives way first),
 * `parent`, and `leaf`. The leaf is the project's own folder, which is almost
 * always the project's name again - and the title already says it. Repeated,
 * it was cut hard at its end on a long name (`billing-service-with-a-lc`), so
 * when it matches the name (case aside) it is dropped (`leaf: null`) and the
 * parent loses its trailing separator, giving the row back to the part that
 * tells siblings apart. Pure.
 */
export function projectPathRuns(path: string, name: string): { head: string; parent: string; leaf: string | null } {
    const outer = splitPathTail(path)
    const inner = splitPathTail(outer.tail, 1)
    if (inner.head && inner.tail.toLowerCase() === name.trim().toLowerCase())
        return { head: outer.head, parent: inner.head.replace(/[\\/]+$/, ""), leaf: null }
    return { head: outer.head, parent: inner.head, leaf: inner.tail }
}
