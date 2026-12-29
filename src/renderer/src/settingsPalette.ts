import { SECTIONS, SETTINGS, sectionLabel, type Section } from "./settingsIndex"
import { matchTier, rankByTier, TIER_SUBSEQUENCE } from "./paletteMatch"

/** One Settings row of the command palette, before it becomes a palette Row. */
export interface PaletteSetting {
    /** Unique among palette rows: `settings:<section>` or `setting:<dom id>`. */
    id: string
    title: string
    /**
     * Right of the title: the section it lives in. Null on a section's own row.
     * Just the name - the palette's Settings group heading already says Settings.
     */
    meta: string | null
    /** What the matcher reads: the title first, so a prefix match is on what is shown. */
    hay: string
    section: Section
    /** The control to focus and mark once the section is open, or undefined for a section row. */
    focusId?: string
}

/**
 * The palette's Settings rows, sections first (in nav order), then every
 * registered setting (in registry order - the order they appear in the modal).
 * Both come from settingsIndex.ts, so a section or setting added there is
 * findable with no edit here.
 */
export function paletteSettingRows(windows: boolean): PaletteSetting[] {
    const sections: PaletteSetting[] = SECTIONS.map((s) => ({
        id: "settings:" + s.key,
        title: "Settings: " + s.label,
        meta: null,
        hay: "Settings: " + s.label,
        section: s.key
    }))
    const settings: PaletteSetting[] = SETTINGS.filter((s) => windows || !s.windowsOnly).map((s) => {
        const title = s.title ?? s.label
        const where = sectionLabel(s.section)
        return {
            id: "setting:" + s.id,
            title,
            meta: where,
            // The section name is searchable too ("notifications sound"),
            // after the title so it never decides a prefix match.
            hay: [title, where, s.keywords].filter(Boolean).join(" "),
            section: s.section,
            focusId: s.id
        }
    })
    return [...sections, ...settings]
}

/**
 * The Settings rows a query lists: ranked by match strength like COMMANDS, and
 * then - unlike COMMANDS - scattered-letter matches are dropped whenever any
 * row matched properly. Settings labels are long sentences, so `font` reached
 * "Default agent" and three notification rows through f..o..n..t; listed under
 * the one row that starts with the word, they were noise. With no proper match
 * at all the scattered ones stay, which is how `tfs` still finds a setting.
 */
export function rankSettingRows<T extends { hay: string }>(rows: readonly T[], q: string, cap: number): T[] {
    const ranked = rankByTier(rows, q, (r) => r.hay)
    const proper = ranked.filter((r) => (matchTier(r.hay, q) ?? TIER_SUBSEQUENCE) < TIER_SUBSEQUENCE)
    return (proper.length ? proper : ranked).slice(0, cap)
}
