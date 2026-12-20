import { MODEL_ID_RE } from "../../shared/observedModel"

/**
 * "Models you use": the short, user-edited list a launch picks its model from.
 *
 * A model is a launch choice, not a preset. One Claude preset plus this list
 * replaces a preset per model (the retired `claude-opus` starter), and the list
 * is typed by the user rather than read from the CLI - a catalogue would be
 * more code to track than a list nobody needs to be longer than a handful.
 */

/**
 * Claude Code's own aliases, which follow the newest model of each family -
 * so the starter list does not go stale the way a pinned id does. A fresh
 * install starts here; an existing one also keeps every model its presets name.
 */
export const DEFAULT_MODELS = ["opus", "sonnet"]

/** Enough for every model anyone actually switches between; the picker stays short. */
export const MAX_MODELS = 12

/** A model id DevDeck will put in a launch env var. Same shape the display accepts. */
export function isModelId(v: unknown): v is string {
    return typeof v === "string" && MODEL_ID_RE.test(v)
}

/** Trimmed, valid, de-duplicated (first wins), capped. Anything else from disk is dropped. */
export function normalizeModels(raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    const out: string[] = []
    for (const v of raw) {
        const id = typeof v === "string" ? v.trim() : ""
        if (isModelId(id) && !out.includes(id)) out.push(id)
        if (out.length >= MAX_MODELS) break
    }
    return out
}

/**
 * The list a settings file gets on load. Additive only: a list already on disk
 * is kept as the user left it (an empty one included - that was a choice), and
 * a file from before the list existed is seeded with the defaults plus every
 * model its presets already name, so an existing `claude-opus` preset's
 * `claude-opus-4-8` is offered at launch without that preset being touched.
 */
export function modelsOnLoad(raw: unknown, presets: Array<{ model?: unknown }> | unknown): string[] {
    if (Array.isArray(raw)) return normalizeModels(raw)
    // A hand-edited settings file can hold anything here; a throw would abort
    // the whole load, so a non-array or a non-string model contributes nothing.
    const named = Array.isArray(presets)
        ? presets.map((p) => (p && typeof p.model === "string" ? p.model.trim() : ""))
        : []
    return normalizeModels([...DEFAULT_MODELS, ...named])
}

/**
 * The label for "DevDeck passes no model". Not "CLI default": a project or
 * system env can still set the model env var, and then that decides - DevDeck
 * can only say what IT does.
 */
export const NO_MODEL_LABEL = "Not set by DevDeck"

/** One option in the launch popover's Model select. `""` is "DevDeck passes none". */
export interface ModelOption {
    value: string
    label: string
}

/**
 * The launch picker's options for one preset: NO_MODEL_LABEL, then the list,
 * then the preset's own default if the list no longer has it - a preset must
 * always be launchable the way it is configured.
 */
export function launchModelOptions(presetModel: string, models: string[]): ModelOption[] {
    const opts: ModelOption[] = [{ value: "", label: NO_MODEL_LABEL }]
    for (const m of models) opts.push({ value: m, label: m })
    const own = presetModel.trim()
    if (own && !models.includes(own)) opts.push({ value: own, label: `${own} (this agent's default)` })
    return opts
}

/**
 * The model a spawn passes on. A per-launch choice (`""` included: "pass none"
 * on purpose) wins over the preset's default; a choice that is not a model id -
 * a hand-edited workspace file - is ignored rather than put into an env var.
 */
export function spawnModel(presetModel: string | undefined, chosen: string | undefined): string {
    if (chosen !== undefined && (chosen === "" || isModelId(chosen))) return chosen
    return presetModel ?? ""
}

/**
 * Per-pane launch choices read back from workspace.json. Each value must be a
 * model id or `""`; anything else is dropped, so the pane falls back to its
 * preset's default rather than carrying a hand-edited value into an env var.
 */
export function restoreTermModels(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out
    for (const [termId, v] of Object.entries(raw as Record<string, unknown>)) {
        if (v === "" || isModelId(v)) out[termId] = v as string
    }
    return out
}
