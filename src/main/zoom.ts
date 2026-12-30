/**
 * The interface zoom steps, for View > Zoom In / Out / Actual Size. Pure (no
 * electron), so the stepping and the clamp are tested without a window.
 *
 * Chrome text is 10-13px by contract (DESIGN.md typography), so a user who
 * wants it larger had only the OS scale and the terminal's own font size.
 * Clamped to 0.8-1.5. At 1.5 the minimum 900x600 window leaves about 589x374
 * CSS px of page. Measured there (0.27.1 review, CDP viewport override):
 * Mission and Terminal lay out without page overflow, the deck's keys scroll,
 * and the status word at the deck's right edge is clipped. Usable, not roomy.
 */
export const ZOOM_STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5] as const

export type ZoomStep = -1 | 0 | 1

/** The next zoom factor from `current`: 0 resets to 100%, ±1 moves one step. */
export function nextZoom(current: number, step: ZoomStep): number {
    if (step === 0) return 1
    const at = clampZoom(current)
    if (step > 0) return ZOOM_STEPS.find((z) => z > at + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
    return [...ZOOM_STEPS].reverse().find((z) => z < at - 0.001) ?? ZOOM_STEPS[0]
}

/** A stored or reported factor made safe to apply: anything unusable is 100%. */
export function clampZoom(v: unknown): number {
    if (typeof v !== "number" || !Number.isFinite(v)) return 1
    return Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], Math.max(ZOOM_STEPS[0], v))
}

/** Whether an IPC argument is a step this module accepts. */
export function isZoomStep(v: unknown): v is ZoomStep {
    return v === -1 || v === 0 || v === 1
}
