import { useEffect, useState } from "react"
import { useSettings, primaryAgentPreset, type AgentPreset } from "../settings"
import { isModelId, launchModelOptions, MAX_MODELS, NO_MODEL_LABEL } from "../models"

/**
 * The model and key controls that used to be Settings' separate "AI" tab, now
 * on the Agents page: the list a launch picks from, and per preset the default
 * model, the env var it travels in and the stored key - each on the preset row
 * it configures instead of on a second page under a second heading.
 */

/** "Models you use": the launch popover's Model choices. Typed by the user, validated, short. */
export function ModelsYouUse(): JSX.Element {
    const models = useSettings((s) => s.models)
    const setModels = useSettings((s) => s.setModels)
    const [draft, setDraft] = useState("")
    // The button's real label, not "Claude": it reads the first agent's name.
    // Derived outside the selector - the selector returns the stable array.
    const agents = useSettings((s) => s.agents)
    const firstAgentName = primaryAgentPreset(agents)?.name ?? "agent"
    const id = draft.trim()
    const dup = models.includes(id)
    const full = models.length >= MAX_MODELS
    // Said only once there is something typed: an empty field is not an error.
    const problem = !id
        ? ""
        : dup
          ? "Already in the list."
          : !isModelId(id)
            ? "Letters, digits and . - _ : @ / [ ] only, no spaces."
            : full
              ? `The list holds ${MAX_MODELS}; remove one first.`
              : ""
    const add = (): void => {
        if (!id || problem) return
        setModels([...models, id])
        setDraft("")
    }
    return (
        <div className="models-you-use">
            <h3>Models you use</h3>
            <p className="settings-hint" style={{ marginTop: -4 }}>
                The choices in a launch&apos;s <b>Model</b> menu: the chevron beside the terminal
                bar&apos;s <b>+ {firstAgentName}</b>, or the deck&apos;s <b>+</b>. Any id or alias your CLI accepts, e.g.{" "}
                <code>opus</code> or <code>claude-opus-4-8</code>. What a session actually ran is
                read from its transcript and shown on its deck key and Mission tile.
            </p>
            <div className="models-list">
                {models.length === 0 && (
                    <span className="muted small">None - launches use each agent&apos;s default.</span>
                )}
                {models.map((m) => (
                    <span key={m} className="model-item">
                        <code>{m}</code>
                        <button
                            className="row-remove"
                            aria-label={`Remove ${m}`}
                            data-tip="Remove from the list (agents that default to it keep it)"
                            onClick={() => setModels(models.filter((x) => x !== m))}
                        >
                            ×
                        </button>
                    </span>
                ))}
            </div>
            <div className="models-add">
                <input
                    value={draft}
                    placeholder="model id or alias"
                    aria-label="Model to add"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") add()
                    }}
                />
                <button disabled={!id || !!problem} onClick={add}>
                    Add
                </button>
            </div>
            {problem && <p className="agent-note">{problem}</p>}
        </div>
    )
}

/**
 * Default model + its env var, as two label/input pairs for the preset card's
 * four-column grid (an even count, see `.cmd-edit-grid`). The default is picked
 * from the list rather than typed, so it is always an id the list validated.
 */
export function PresetModelFields({
    preset,
    onPatch
}: {
    preset: AgentPreset
    onPatch: (patch: Partial<AgentPreset>) => void
}): JSX.Element {
    const models = useSettings((s) => s.models)
    return (
        <>
            <label
                data-tip={`Used when a launch doesn't pick one. "${NO_MODEL_LABEL}" = DevDeck passes no model of its own; your environment or the CLI decides.`}
            >
                Default model
            </label>
            {preset.modelEnv ? (
                <select
                    aria-label="Default model"
                    value={preset.model}
                    onChange={(e) => onPatch({ model: e.target.value })}
                >
                    {launchModelOptions(preset.model, models).map((o) => (
                        <option key={o.value} value={o.value}>
                            {o.label}
                        </option>
                    ))}
                </select>
            ) : (
                // Said in the control itself, not only in another label's tip:
                // with no env var there is nothing to pass a model in.
                <select disabled value="" aria-label="Default model (needs a model env var)">
                    <option value="">Needs a model env var</option>
                </select>
            )}
            <label data-tip="The env var the model is passed in. Blank = this CLI takes no model from DevDeck.">
                Model env var
            </label>
            <input
                aria-label="Model env var"
                value={preset.modelEnv}
                placeholder="blank = none"
                onChange={(e) => onPatch({ modelEnv: e.target.value.trim() })}
            />
        </>
    )
}

/** Which presets have a stored key. Asked on mount and after every change. */
export function useStoredKeys(): { stored: Record<string, boolean>; refresh: () => void } {
    const [stored, setStored] = useState<Record<string, boolean>>({})
    const refresh = (): void => {
        window.api.ai
            .status()
            .then(setStored)
            .catch(() => void 0)
    }
    useEffect(refresh, [])
    return { stored, refresh }
}

/**
 * The stored API key for one preset. Encrypted on disk (DPAPI) and injected at
 * launch into the preset's key env var; it never reaches settings.json and is
 * never sent back here - only whether one exists.
 */
export function PresetKeyRow({
    preset,
    stored,
    onChanged
}: {
    preset: AgentPreset
    stored: boolean
    onChanged: () => void
}): JSX.Element {
    const [draft, setDraft] = useState("")
    const save = async (): Promise<void> => {
        const key = draft.trim()
        if (!key) return
        await window.api.ai.setKey(preset.id, key)
        setDraft("")
        onChanged()
    }
    const clear = async (): Promise<void> => {
        await window.api.ai.clearKey(preset.id)
        onChanged()
    }
    return (
        <>
            <div className="cmd-key-row">
                <span className="cmd-key-label">Stored API key</span>
                {stored ? (
                    <span className="ai-key-set">
                        <span className="ai-key-dot" /> stored
                        <button className="ai-key-clear" onClick={clear}>
                            Clear
                        </button>
                    </span>
                ) : (
                    <span className="ai-key-input">
                        <input
                            type="password"
                            aria-label={`API key for ${preset.name || "this agent"}`}
                            value={draft}
                            placeholder={preset.apiKeyEnv ? "paste key… (optional)" : "set a key env var first"}
                            disabled={!preset.apiKeyEnv}
                            onChange={(e) => setDraft(e.target.value)}
                        />
                        <button disabled={!preset.apiKeyEnv || !draft.trim()} onClick={save}>
                            Save
                        </button>
                    </span>
                )}
            </div>
            {stored && (
                <div className="agent-warn">
                    ⚠ A stored key makes <b>{preset.name}</b> bill <b>pay-as-you-go API usage</b> instead
                    of a subscription login. Clear it to fall back to the CLI&apos;s own auth.
                </div>
            )}
        </>
    )
}
