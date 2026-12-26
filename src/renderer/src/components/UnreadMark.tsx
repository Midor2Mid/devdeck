import { unreadLabel } from "../projectUnread"

/**
 * The other-project unread marker: a filled accent dot and the count beside it.
 *
 * One component on three surfaces (the topbar project button, a palette project
 * row, an MRU overlay row) so they cannot come to say one fact three ways. The
 * dot is the form - it has no halo, which is what keeps it apart from a single
 * session's `attention` dot - and the number is `--text`, so the marker reads
 * in every skin and without hue. Renders nothing at zero: the marker only adds.
 */
export function UnreadMark({ count, scope }: { count: number; scope: "project" | "others" }): JSX.Element | null {
    const label = unreadLabel(count, scope)
    if (!label) return null
    return (
        <span className="proj-unread" role="img" aria-label={label} data-tip={label} data-tip-pos="bottom">
            <span className="proj-unread-dot" aria-hidden="true" />
            <span className="proj-unread-n" aria-hidden="true">
                {count}
            </span>
        </span>
    )
}
