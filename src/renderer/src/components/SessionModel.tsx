import { useSettings } from "../settings"
import { modelWords, readsModel, useObservedModel } from "../observedModels"

/**
 * The model a session actually ran, as words for a line that already exists
 * (Mission's project line). A component so a tile inside a `.map` can hold the
 * hook. Renders nothing for a non-Claude session or before the first answer.
 */
export function SessionModel({
    termId,
    agentId,
    status
}: {
    termId: string
    agentId: string
    status: string
}): JSX.Element | null {
    const agents = useSettings((s) => s.agents)
    const words = modelWords(useObservedModel(termId, status, readsModel(agents, agentId)))
    if (!words) return null
    return (
        <span
            className="mission-tile-model"
            data-tip="Read from the session's own transcript - the model that answered, not the one requested"
        >
            {" · "}
            {words}
        </span>
    )
}
