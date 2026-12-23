/**
 * What main does with renderer-held state when the renderer stops answering.
 *
 * Two pieces of main state are fed only by the renderer: the Editor's unsaved
 * file list (`editor:unsaved`) and the only way to cancel an "Install when
 * agents are done" wait (Settings > About, a button in the renderer). A
 * crashed renderer cannot send `[]`, and a hung one cannot show the button.
 *
 * - `gone` (crashed, OOM-killed): the buffers died with it, so the list is
 *   cleared; a ghost list would put "1 file has unsaved changes" in the close
 *   dialog about edits that no longer exist.
 * - `unresponsive` (hung): the buffers may come back, so the list is kept and
 *   the close dialog still offers to discard them.
 *
 * In both cases a waiting install is ENDED, not left running: the user can no
 * longer see it or cancel it, and an install firing behind a dead window is
 * exactly the unasked restart the wait exists to prevent. Pressing Restart &
 * install again asks afresh. Imports nothing, so it is tested directly.
 */
export type RendererLoss = "gone" | "unresponsive"

export interface LossAction {
    clearUnsaved: boolean
    cancelWait: boolean
}

export function onRendererLoss(kind: RendererLoss, waiting: boolean): LossAction {
    return { clearUnsaved: kind === "gone", cancelWait: waiting }
}
