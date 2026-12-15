import { useEffect, useState } from "react"
import type { IdeasStatus } from "../../shared/ideas"

/**
 * The Ideas run status, live. `null` until main has answered once: the More
 * menu and the modal must not claim "no report" or "not running" for the
 * length of an IPC round trip.
 *
 * A hook per caller rather than a store slice: two subscribers (the deck's More
 * button and the open modal) is cheaper than a store field every component
 * could select, and main pushes a complete status object on every change.
 */
export function useIdeasStatus(): IdeasStatus | null {
    const [status, setStatus] = useState<IdeasStatus | null>(null)
    useEffect(() => {
        const api = window.api?.ideas
        if (!api) return
        let live = true
        api.status()
            .then((s) => {
                if (live) setStatus(s)
            })
            .catch(() => undefined)
        const off = api.onChanged((s) => {
            if (live) setStatus(s)
        })
        return () => {
            live = false
            off()
        }
    }, [])
    return status
}
