/**
 * What the cross-project search says about its own result, beyond the hits.
 *
 * Three facts used to collapse into one: a project git could not search (a
 * timeout, a missing folder, no git) answered `[]`, and the modal rendered
 * "No matches." for it exactly as for a true zero; a project cut at its 50-hit
 * cap was cut silently (ux 2026-12-30 #6). The foot now names each.
 *
 * Pure; pinned by tests/searchView.test.ts.
 */
import type { SearchResult } from "../../preload/index"
import { projectList } from "./missionSentence"
import { SEARCH_PER_PROJECT, SEARCH_TOTAL } from "../../shared/searchCaps"

const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

function couldnt(r: SearchResult): string {
    return r.skipped.map((s) => `${s.name} (${s.reason})`).join(", ")
}

/**
 * The foot's status line, or "" when there is nothing to say beyond the
 * keyboard hints: `3 matches in 2 projects · couldn't search demo (git timed
 * out) · first 50 shown in api`.
 */
export function searchFoot(r: SearchResult): string {
    const parts: string[] = []
    if (r.hits.length) {
        const projects = new Set(r.hits.map((h) => h.projectId)).size
        parts.push(`${n(r.hits.length, "match", "matches")} in ${n(projects, "project", "projects")}`)
    }
    if (r.skipped.length) parts.push(`couldn't search ${couldnt(r)}`)
    if (r.capped.length) parts.push(`first ${SEARCH_PER_PROJECT} shown in ${projectList(r.capped)}`)
    if (r.totalCapped) parts.push(`showing the first ${SEARCH_TOTAL}`)
    return parts.join(" · ")
}

/** What the list says when it has no hits: a true zero, or a zero over the projects that could be read. */
export function searchEmpty(r: SearchResult): string {
    if (!r.skipped.length) return "No matches."
    // The foot names the skipped projects and why; saying it twice is noise.
    return "No matches in the projects that could be searched."
}

/**
 * Split a hit's text around every case-insensitive occurrence of the query,
 * for `<mark>`. The search is fixed-string and case-insensitive (`git grep -F
 * -i`), so this is the same match, found again in the line it returned.
 */
export function markParts(text: string, query: string): { text: string; hit: boolean }[] {
    const q = query.trim()
    if (!q) return [{ text, hit: false }]
    const lower = text.toLowerCase()
    const needle = q.toLowerCase()
    const out: { text: string; hit: boolean }[] = []
    let at = 0
    for (let i = lower.indexOf(needle); i !== -1; i = lower.indexOf(needle, i + needle.length)) {
        if (i > at) out.push({ text: text.slice(at, i), hit: false })
        out.push({ text: text.slice(i, i + needle.length), hit: true })
        at = i + needle.length
    }
    if (at < text.length) out.push({ text: text.slice(at), hit: false })
    return out
}
