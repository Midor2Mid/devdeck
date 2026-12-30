import { useEffect, useRef, useState } from "react"
import { Modal } from "./Modal"
import { useStore } from "../store"
import { DEFAULT_LENSES, lensesFor } from "../reviewLenses"
import { useFolderStates } from "../folderStates"
import { locateProject } from "./FolderNotice"
import { useToasts } from "../toast"

/**
 * Fan the active project's uncommitted changes out to a panel of agent reviewers,
 * one per selected lens (correctness / security / .NET / …), shown in the grid.
 * Opened with Ctrl+Shift+R.
 */
export function ReviewPanel(): JSX.Element {
    const close = useStore((s) => s.setReviewOpen)
    const activeProject = useStore((s) => s.projects.find((p) => p.id === s.activeId))
    const startReview = useStore((s) => s.startReview)

    // A folder the probe found missing has no tree to review: two agent
    // sessions would start in a directory that does not exist.
    const folderMissing = useFolderStates((s) => (activeProject ? s.states[activeProject.id] === "missing" : false))
    const [selected, setSelected] = useState<Set<string>>(() => new Set(DEFAULT_LENSES))
    // `null` means "we do not know" — no project, or a read that failed. The
    // nullable type was already here and then collapsed at both ends: the
    // producer caught to 0 and the consumer read `?? 0`, so an unreadable tree
    // rendered "No uncommitted changes to review" and greyed out the button.
    const [changes, setChanges] = useState<number | null>(null)
    // Loading is NOT failure. Without this the panel claims "couldn't check" for
    // the moment before the first read resolves - which is the same conflation
    // this whole change exists to remove, reintroduced one line lower down.
    const [loading, setLoading] = useState(true)
    // Which files changed, to offer only the lenses that apply. `undefined`
    // while reading, `null` when the read failed (every lens is then offered).
    const [paths, setPaths] = useState<string[] | null | undefined>(undefined)

    useEffect(() => {
        if (activeProject && !folderMissing) {
            setLoading(true)
            window.api.git
                .status(activeProject.path)
                // See MissionControl: main already distinguishes 0 from unknown, and
                // the ternary discarded the null for a folder that is not there.
                .then((g) => setChanges(g.changes))
                .catch(() => setChanges(null))
                .finally(() => setLoading(false))
            window.api.git
                .changes(activeProject.path)
                .then((files) => setPaths(files.map((f) => f.path)))
                .catch(() => setPaths(null))
        } else {
            setChanges(null)
            setLoading(false)
        }
    }, [activeProject, folderMissing])

    const toggle = (id: string): void =>
        setSelected((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })

    // A lens hidden for this change set must not start a session it no longer shows.
    const offered = lensesFor(paths ?? null).map((l) => l.id)
    const picked = offered.filter((id) => selected.has(id)).length
    const unknown = !!activeProject && !loading && changes === null
    const hasChanges = changes !== null && changes > 0
    // An unknown count must NOT disable the button. Acting is precisely what the
    // user should still be allowed to do when the app does not know — the
    // reviewers read the tree themselves, and refusing to start on the strength
    // of a failed `git status` is the app blocking work on evidence it lacks.
    const canStart = !!activeProject && !folderMissing && (hasChanges || unknown) && picked > 0
    // Why Start is off, per DESIGN.md's disabled-controls rule (null = on).
    const startOff = !activeProject
        ? "No project selected"
        : folderMissing
          ? "The project's folder isn't there - Locate it first"
          : loading || paths === undefined
            ? "Reading the working tree…"
            : !hasChanges && !unknown
              ? "No uncommitted changes to review"
              : picked === 0
                ? "Pick at least one lens"
                : null
    const bodyRef = useRef<HTMLDivElement>(null)
    // A refused Start still answers (DESIGN.md, Disabled controls): with no lens
    // picked the fix is on screen, so go to it; otherwise say why.
    const start = (): void => {
        if (canStart) startReview(offered.filter((id) => selected.has(id)))
        else if (startOff === "Pick at least one lens")
            bodyRef.current?.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus()
        else if (startOff) useToasts.getState().push({ text: startOff, key: "review-refused" })
    }

    return (
        // Focus goes to the window, not a button: the lenses arrive after the first read,
        // and a stray Enter or space must not start sessions.
        <Modal
            onClose={() => close(false)}
            className="review-panel"
            backdrop="switcher"
            initialFocus="dialog"
            labelledBy="review-panel-title"
        >
            <div className="review-head">
                <span id="review-panel-title" className="review-title">Review with agents</span>
                <span className="muted small">{activeProject ? activeProject.name : "No project"}</span>
            </div>
            <div className="review-body" ref={bodyRef}>
                {!activeProject ? (
                    <div className="muted switcher-empty">No project selected.</div>
                ) : folderMissing ? (
                    <div className="muted switcher-empty">
                        DevDeck can&rsquo;t find this folder: <code className="gone-path">{activeProject.path}</code>. Locate it
                        before starting a review.{" "}
                        <button className="btn-min" onClick={() => void locateProject(activeProject.id)}>
                            Locate&hellip;
                        </button>
                    </div>
                ) : loading || paths === undefined ? (
                    <div className="muted switcher-empty">Reading the working tree…</div>
                ) : !hasChanges && !unknown ? (
                    <div className="muted switcher-empty">No uncommitted changes to review.</div>
                ) : (
                    <>
                        <div className="review-sub muted small">
                            {unknown
                                ? "Couldn't check for uncommitted changes · the reviewers will read the tree themselves"
                                : `${changes} changed file${changes === 1 ? "" : "s"} · one agent session per lens`}
                        </div>
                        {lensesFor(paths ?? null).map((l) => (
                            <label key={l.id} className="review-lens">
                                <input
                                    type="checkbox"
                                    checked={selected.has(l.id)}
                                    onChange={() => toggle(l.id)}
                                />
                                <span className="review-lens-label">{l.label}</span>
                                <span className="review-lens-focus muted small">{l.focus}</span>
                            </label>
                        ))}
                    </>
                )}
            </div>
            <div className="review-foot">
                <span className="muted small">
                    {folderMissing
                        ? "Starts nothing until the folder is found"
                        : `Starts ${picked} agent session${picked === 1 ? "" : "s"} on your plan · read each in the grid`}
                </span>
                <div className="review-actions">
                    <button onClick={() => close(false)}>Cancel</button>
                    <button
                        className="accent"
                        onClick={start}
                        aria-disabled={!canStart}
                        data-tip={startOff ?? undefined}
                    >
                        Start review ▸
                    </button>
                </div>
            </div>
        </Modal>
    )
}
