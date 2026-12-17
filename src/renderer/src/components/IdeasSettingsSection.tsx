import { useState } from "react"
import { useSettings } from "../settings"
import { confirm } from "../confirm"
import type { IdeaModel } from "../../../shared/ideas"

const MODELS: { value: IdeaModel; label: string }[] = [
    { value: "sonnet", label: "Sonnet (default)" },
    { value: "opus", label: "Opus" },
    { value: "haiku", label: "Haiku" }
]

/**
 * Settings -> Ideas (ideas-screen-ui.md §10). No section-level disabled state:
 * every toggle works without claude. The closing statement is the truthful one
 * - raw prompts DO reach Claude (the brief agent), so it must not say "nothing
 * leaves the machine except the brief".
 */
export function IdeasSettingsSection(): JSX.Element {
    const ideas = useSettings((s) => s.ideas)
    const setIdeas = useSettings((s) => s.setIdeas)
    const [cleared, setCleared] = useState<"ok" | "fail" | null>(null)

    const clearLog = async (): Promise<void> => {
        const ok = await confirm({
            title: "Delete the usage log?",
            message: "This removes every recorded count and the daily roll-ups. Reports already made keep their ideas.",
            confirmLabel: "Delete",
            danger: true
        })
        if (!ok) return
        try {
            await window.api.usageLog.clear()
            setCleared("ok")
        } catch {
            setCleared("fail")
        }
    }

    return (
        <div className="settings-section">
            <h3>Ideas</h3>
            <p className="settings-hint" style={{ marginTop: 0 }}>
                DevDeck suggests what to build next from how you use it. Reports are under More → Ideas.
            </p>
            <div className="ideas-setting">
                <div className="setting-row">
                    <label htmlFor="ideas-enabled">Generate automatically</label>
                    <input
                        id="ideas-enabled"
                        type="checkbox"
                        className="checkbox"
                        checked={ideas.auto}
                        onChange={(e) => setIdeas({ auto: e.target.checked })}
                    />
                </div>
                <p className="settings-hint">
                    Off unless you turn it on. When on: about once a day, 3 minutes after DevDeck starts, if the last run is over
                    20 hours old. The first one waits until DevDeck has 3 days of usage to read, unless you press Generate now
                    before then. A run uses up to 8 Claude sessions on your own plan. Generate now works either way.
                </p>
            </div>
            <div className="ideas-setting">
                <div className="setting-row">
                    <label htmlFor="ideas-model">Model</label>
                    <select
                        id="ideas-model"
                        value={ideas.model}
                        onChange={(e) => setIdeas({ model: e.target.value as IdeaModel })}
                    >
                        {MODELS.map((m) => (
                            <option key={m.value} value={m.value}>
                                {m.label}
                            </option>
                        ))}
                    </select>
                </div>
                <p className="settings-hint">
                    Every agent in a run uses this model. Opus uses more of your Claude plan's limits; Haiku less.
                </p>
            </div>
            <div className="ideas-setting">
                <div className="setting-row">
                    <label htmlFor="ideas-conv">Include my agent conversations</label>
                    <input
                        id="ideas-conv"
                        type="checkbox"
                        className="checkbox"
                        checked={ideas.includeConversations}
                        onChange={(e) => setIdeas({ includeConversations: e.target.checked })}
                    />
                </div>
                <p className="settings-hint">
                    Your own prompts from the last 7 days, across all projects, are sent to Claude to write the anonymised
                    brief. Off: transcripts aren't opened, and the repeated-work lens is skipped.
                </p>
            </div>
            <div className="ideas-setting">
                <div className="setting-row">
                    <label htmlFor="ideas-web">Include web research</label>
                    <input
                        id="ideas-web"
                        type="checkbox"
                        className="checkbox"
                        checked={ideas.includeWeb}
                        onChange={(e) => setIdeas({ includeWeb: e.target.checked })}
                    />
                </div>
                <p className="settings-hint">
                    One agent searches the web for competitor and trend ideas. It sees only the usage half of the brief and
                    your reasons for dismissing earlier market ideas — never your conversations. Off: that lens is skipped.
                </p>
            </div>
            <div className="setting-row">
                <label>Usage log</label>
                <div>
                    <button type="button" className="board-btn ideas-delete-log" onClick={() => void clearLog()}>
                        Delete usage log
                    </button>
                </div>
            </div>
            {cleared && (
                <p className="settings-hint" role="status">
                    {cleared === "ok" ? "Usage log deleted." : "Couldn't delete the usage log."}
                </p>
            )}
            <p className="settings-hint ideas-privacy">
                What's recorded: counts of which views, panels and commands you open — no text, file names or project
                names — in a file on this machine. What leaves it: a run sends that summary, crash messages and, if on,
                your recent prompts to Claude through your own sign-in to write an anonymised brief. The other agents
                get only that brief, plus the titles of ideas you've decided on and your reasons for dismissing them —
                reasons for market ideas also reach the web-research agent.
            </p>
        </div>
    )
}
