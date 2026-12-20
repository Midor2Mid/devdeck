import { useSettings } from "../settings"
import { useStore } from "../store"
import { modelTipLine, modelWords, readsModel, useObservedModel } from "../observedModels"

/**
 * The model a session actually ran, appended to Mission's project line. A
 * component so a tile inside a `.map` can hold the hook, and the surface that
 * owns the poll (it is on screen; the deck key only asks on hover).
 *
 * Only a REPORTED model is printed on the tile. The no-model states (not yet,
 * or not visible with signals off) live in the deck key's tooltip: on every
 * tile they would be a standing phrase that changes nothing you do, and a
 * line that grows when a model arrives would shift the tile's height.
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
    const resumedId = useStore((s) => s.resumedThisRun[termId])
    const v = useObservedModel(termId, { enabled: readsModel(agents, agentId), poll: true, status, resumedId })
    const words = modelWords(v)
    if (!words) return null
    return (
        <span
            className="mission-tile-model"
            data-tip={`${modelTipLine(v)} - read from the session's own transcript: the model that answered, not the one requested`}
        >
            {" · "}
            {words}
        </span>
    )
}
