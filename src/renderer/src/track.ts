import type { UsageEventName } from "../../shared/usageEvents"
import { isUsageEvent } from "../../shared/usageEvents"

/**
 * Record one use of a feature in the local usage log. Fire-and-forget and
 * never throws: instrumentation must not be able to break the action it
 * observes (a missing preload namespace, a closed channel).
 *
 * The name type is the branded `UsageEventName`, so a call site cannot pass a
 * free string; build one with `usageEvent` below.
 */
export function track(name: UsageEventName, n?: number): void {
    try {
        window.api?.usageLog?.track(name, n)
    } catch {
        // Deliberately silent: there is nothing useful to do with the failure.
    }
}

/**
 * Track `<family>:<id>` only if it is on the allow-list; otherwise do nothing.
 * For ids that are sometimes open-set (palette rows) -- a dynamic id is skipped
 * rather than logged under a fallback name.
 */
export function trackIfAllowed(name: string, n?: number): void {
    if (isUsageEvent(name)) track(name, n)
}
