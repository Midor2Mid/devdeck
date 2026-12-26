import { useState } from "react"
import { useStore } from "../store"
import { PALETTE, PALETTE_KEYS, swatchState } from "../projectIdentity"
import { ProjectChip } from "./ProjectChip"
import { Modal, ModalBoundary } from "./Modal"

/** Edit a project's optional emoji/color identity overrides. Opened from the
 *  project context menu via store.identityEditorProject (mirrors ProjectEnvModal). */
export function ProjectIdentityModal(): JSX.Element | null {
    const close = useStore((s) => s.setIdentityEditorProject)
    return (
        <ModalBoundary
            title="The project identity window hit an error"
            description="Nothing was saved: this project's emoji and colour are exactly as they were. Your sessions are still running."
            onClose={() => close(null)}
        >
            <ProjectIdentityBody />
        </ModalBoundary>
    )
}

function ProjectIdentityBody(): JSX.Element | null {
    const projectId = useStore((s) => s.identityEditorProject)
    const project = useStore((s) => s.projects.find((p) => p.id === projectId))
    const setMeta = useStore((s) => s.setProjectMeta)
    const close = useStore((s) => s.setIdentityEditorProject)
    const [emoji, setEmoji] = useState(project?.emoji ?? "")

    if (!project) return null

    return (
        <Modal onClose={() => close(null)} className="identity-modal" backdrop="switcher" labelledBy="identity-modal-title">
            <div className="modal-head">
                <ProjectChip project={project} size="md" />
                <h3 id="identity-modal-title">{project.name}</h3>
                <button className="btn-min" aria-label="Close" data-tip="Close (Esc)" onClick={() => close(null)}>
                    ×
                </button>
            </div>
            <label className="identity-row">
                <span>Emoji</span>
                <input
                    className="identity-emoji-input"
                    value={emoji}
                    maxLength={4}
                    placeholder="e.g. 🚀 (blank = auto)"
                    onChange={(e) => setEmoji(e.target.value)}
                    onBlur={() => setMeta(project.id, { emoji })}
                />
            </label>
            <div className="identity-row">
                <span>Color</span>
                <div className="identity-swatches">
                    {PALETTE_KEYS.map((k) => {
                        // Chosen = a solid --text ring; picked automatically =
                        // the same ring dashed, the house "qualified" idiom. The
                        // auto colour is real (it is the chip above), but it was
                        // not a choice, and a solid ring would claim one.
                        const st = swatchState(project, k)
                        const name = k[0].toUpperCase() + k.slice(1)
                        const label = st === "chosen" ? `${name} (chosen)` : st === "auto" ? `${name} (automatic)` : name
                        return (
                            <button
                                key={k}
                                className={"identity-swatch" + (st === "chosen" ? " sel" : st === "auto" ? " auto" : "")}
                                style={{ background: PALETTE[k].bg }}
                                data-tip={label}
                                aria-label={label}
                                aria-pressed={st === "chosen"}
                                onClick={() => setMeta(project.id, { color: k })}
                            />
                        )
                    })}
                </div>
            </div>
            <button
                className="identity-reset"
                onClick={() => {
                    setEmoji("")
                    setMeta(project.id, { emoji: "", color: undefined })
                }}
            >
                Reset to auto
            </button>
        </Modal>
    )
}
