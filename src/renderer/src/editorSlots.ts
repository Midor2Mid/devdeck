/**
 * The Editor's open files, kept per project.
 *
 * One app-wide list made project A's files stay open beside project B's tree
 * after a switch. Keyed by project id instead, so each project gets its own
 * tabs back, unsaved edits included, when you return to it.
 */
export interface EditorSlot<F> {
    files: F[]
    activePath: string | null
}

export type EditorSlots<F> = Record<string, EditorSlot<F>>

/** The slot for one project; an empty one when it has none yet. Pure. */
export function slotOf<F>(slots: EditorSlots<F>, projectId: string): EditorSlot<F> {
    return slots[projectId] ?? { files: [], activePath: null }
}

/** A new map with one project's slot replaced by `fn(slot)`. Pure. */
export function updateSlot<F>(
    slots: EditorSlots<F>,
    projectId: string,
    fn: (slot: EditorSlot<F>) => EditorSlot<F>
): EditorSlots<F> {
    return { ...slots, [projectId]: fn(slotOf(slots, projectId)) }
}

/**
 * Names of every unsaved file, across ALL projects' slots - a quit discards
 * project B's edits as surely as the visible project's. In slot order, one
 * entry per file (two dirty `index.ts` are two files). Pure.
 */
export function unsavedNames<F extends { name: string; dirty: boolean }>(slots: EditorSlots<F>): string[] {
    return Object.values(slots).flatMap((s) => s.files.filter((f) => f.dirty).map((f) => f.name))
}

/**
 * Every path open in ANY project's slot, sorted - the set of files whose Monaco
 * models must survive. A file still open in project B keeps its model (and its
 * undo history) while you look at project A. Pure.
 */
export function openPaths<F extends { path: string }>(slots: EditorSlots<F>): string[] {
    const all = new Set(Object.values(slots).flatMap((s) => s.files.map((f) => f.path)))
    return [...all].sort()
}

/**
 * The models to dispose: those whose uri is neither an open file's nor the one
 * the editor is showing right now. @monaco-editor/react creates a model per
 * `path` and never disposes one when the path changes, so without this every
 * file ever opened (and its TypeScript worker state) stayed in memory. Pure:
 * `uriOf` is Monaco's `Uri.parse(path).toString()`, injected for tests.
 */
export function staleModels<M extends { uri: string }>(
    models: M[],
    open: string[],
    uriOf: (path: string) => string,
    current?: string | null
): M[] {
    const keep = new Set(open.map(uriOf))
    if (current) keep.add(current)
    return models.filter((m) => !keep.has(m.uri))
}

/** Above this many characters a script, .css or .json opens without its language worker. */
export const BIG_SCRIPT_CHARS = 400_000

/**
 * Whether a file is a TS/JS script, .css or .json large enough that its
 * language worker costs more than it gives. 1.9 MB measured: .ts ~170 MB in
 * the TypeScript worker, .css +210-216 MB (the CSS worker), .json +70-81 MB;
 * a .log of the same size 3 MB (perf-2027-01-02, perf-2027-01-04). Syntax
 * colours do not depend on the worker. Pure.
 */
export function isBigScript(name: string, chars: number): boolean {
    return chars > BIG_SCRIPT_CHARS && /\.((m|c)?(t|j)sx?|css|scss|less|json)$/i.test(name)
}

/**
 * Whether a file just read (opened, or reloaded from disk) takes its
 * colour-only language. Decided then and kept on the tab, never per
 * keystroke: typing across 400 KB would otherwise swap the model's language,
 * restarting a worker or dropping validation mid-edit. Pure.
 */
export function bigAtRead(name: string, image: boolean, chars: number): boolean {
    return !image && isBigScript(name, chars)
}

/**
 * Language ids whose models feed Monaco's TypeScript worker. The colour-only
 * big-script ids (LARGE_TS / LARGE_JS) never reach it, so they do not count.
 */
export const WORKER_LANGS: ReadonlySet<string> = new Set(["typescript", "javascript"])

/** How long the TS/JS worker outlives the last script model (perf-2027-01-02). */
export const SCRIPT_WORKER_IDLE_MS = 60_000

/**
 * Whether to stop the TS/JS worker now: true only on the step from "some model
 * uses it" to "none does", so a run of closes with no script among them does
 * not keep restarting nothing. `live` is what to remember for the next call. Pure.
 */
export function scriptWorkerStep(wasLive: boolean, languages: string[]): { live: boolean; stop: boolean } {
    const live = languages.some((l) => WORKER_LANGS.has(l))
    return { live, stop: wasLive && !live }
}
