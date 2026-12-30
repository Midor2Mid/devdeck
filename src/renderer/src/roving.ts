/**
 * Keyboard movement for the app's `role="tablist"` strips and its file tree.
 *
 * `role="tab"` promises arrow keys; the terminal strip delivered none, so
 * eight tabs took sixteen Tab presses to cross (every tab and every close was
 * a stop), and the editor's tree, tabs and Markdown modes were not reachable
 * from the keyboard at all (ux 2026-12-30 #7, #11). Both now use a roving
 * tabindex - one stop per strip or tree - and these functions decide where a
 * key goes. Pure; the DOM half (`focusRoving`) only finds and focuses.
 */

export type StripMove = { kind: "focus"; index: number } | { kind: "close"; index: number } | null

/**
 * A key on item `index` of a strip of `count`: Left/Right move (wrapping),
 * Home/End jump, Delete closes. Anything else is not the strip's.
 */
export function stripKey(key: string, index: number, count: number): StripMove {
    if (count === 0 || index < 0) return null
    if (key === "ArrowRight") return { kind: "focus", index: (index + 1) % count }
    if (key === "ArrowLeft") return { kind: "focus", index: (index - 1 + count) % count }
    if (key === "Home") return { kind: "focus", index: 0 }
    if (key === "End") return { kind: "focus", index: count - 1 }
    if (key === "Delete") return { kind: "close", index }
    return null
}

/**
 * A key on item `index` of a vertical list of `count` (the Settings nav):
 * Up/Down move (wrapping), Home/End jump. Returns the index to move to, or
 * null when the key is not the list's. Nothing closes, so no Delete.
 */
export function listKey(key: string, index: number, count: number): number | null {
    if (count === 0 || index < 0) return null
    if (key === "ArrowDown") return (index + 1) % count
    if (key === "ArrowUp") return (index - 1 + count) % count
    if (key === "Home") return 0
    if (key === "End") return count - 1
    return null
}

/**
 * A key on option `index` of a `role="radiogroup"` of `count`: as a native
 * radio group, Down/Right go to the next option and Up/Left to the previous
 * (wrapping), Home/End jump. The caller both focuses AND chooses the option -
 * in a radio group the selection follows the focus. Null when the key is not
 * the group's.
 */
export function radioKey(key: string, index: number, count: number): number | null {
    if (count === 0 || index < 0) return null
    if (key === "ArrowDown" || key === "ArrowRight") return (index + 1) % count
    if (key === "ArrowUp" || key === "ArrowLeft") return (index - 1 + count) % count
    if (key === "Home") return 0
    if (key === "End") return count - 1
    return null
}

/**
 * What a key does in a radio group. `follow` is the native behaviour (the
 * arrow chooses as it moves). Without it the arrows move focus only and the
 * option is chosen by Space, Enter or click - which WAI-ARIA allows when
 * choosing has side effects: arrowing across Remote's Network cards used to
 * rebind the server to every interface on the way past "Local network".
 */
export function radioMove(key: string, index: number, count: number, follow: boolean): { index: number; choose: boolean } | null {
    const j = radioKey(key, index, count)
    return j === null ? null : { index: j, choose: follow }
}

/** One visible tree row: its depth (1 = top), and for a folder whether it is open. */
export interface TreeRow {
    level: number
    /** `undefined` for a file. */
    expanded?: boolean
}

export type TreeMove = { kind: "focus"; index: number } | { kind: "toggle"; index: number } | { kind: "open"; index: number } | null

/**
 * The WAI-ARIA tree keys over the rows on screen, in order: Up/Down move,
 * Home/End jump, Right opens a closed folder or steps into an open one, Left
 * closes an open folder or steps out to its parent, Enter/Space opens a file
 * or toggles a folder.
 */
export function treeKey(key: string, rows: TreeRow[], index: number): TreeMove {
    const row = rows[index]
    if (!row) return null
    const isDir = row.expanded !== undefined
    switch (key) {
        case "ArrowDown":
            return index + 1 < rows.length ? { kind: "focus", index: index + 1 } : null
        case "ArrowUp":
            return index > 0 ? { kind: "focus", index: index - 1 } : null
        case "Home":
            return { kind: "focus", index: 0 }
        case "End":
            return { kind: "focus", index: rows.length - 1 }
        case "ArrowRight":
            if (!isDir) return null
            if (!row.expanded) return { kind: "toggle", index }
            return rows[index + 1]?.level > row.level ? { kind: "focus", index: index + 1 } : null
        case "ArrowLeft": {
            if (isDir && row.expanded) return { kind: "toggle", index }
            for (let i = index - 1; i >= 0; i--) if (rows[i].level < row.level) return { kind: "focus", index: i }
            return null
        }
        case "Enter":
        case " ":
            return isDir ? { kind: "toggle", index } : { kind: "open", index }
        default:
            return null
    }
}

/**
 * Move the roving stop to `items[index]`: it alone takes `tabIndex 0`, and
 * focus. Done on the DOM rather than in React state because the items belong
 * to components (recursive tree levels, per-tab rows) that do not share one.
 */
export function focusRoving(items: HTMLElement[], index: number): void {
    const target = items[index]
    if (!target) return
    for (const el of items) el.tabIndex = el === target ? 0 : -1
    target.focus()
}
