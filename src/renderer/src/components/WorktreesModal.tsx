import { useEffect, useState } from "react"
import { useStore, SHELL } from "../store"
import { useSettings } from "../settings"
import { Modal, ModalBoundary } from "./Modal"
import { blockedReason, confirmBlockedReason, formatBytes, mergeWords } from "../../../shared/worktreeRules"
import type { WorktreeInfo, WorktreeReport, WorktreeSize } from "../../../preload/index"

/**
 * Manage git worktrees for the active project. Spin up an agent (or shell) in a
 * fresh worktree so parallel sessions on one repo don't collide, review a
 * worktree's changes, see what each one costs on disk, and remove one once its
 * work is merged.
 *
 * The body is private and the export is its boundary — see ModalBoundary for
 * why the wrapper has to be a separate component. This window is the one a
 * reviewer produced a whole-window whitescreen from on purpose, by removing the
 * project it renders while it was open.
 */
export function WorktreesModal(): JSX.Element {
    const close = useStore((s) => s.setWorktreesOpen)
    return (
        <ModalBoundary
            title="The Worktrees window hit an error"
            description="No worktree was created or removed, your terminals and agent sessions are still running, and every view behind this window still works."
            onClose={() => close(false)}
        >
            <WorktreesBody />
        </ModalBoundary>
    )
}

function WorktreesBody(): JSX.Element {
    const close = useStore((s) => s.setWorktreesOpen)
    const project = useStore((s) => s.activeProject())
    const newAgentInWorktree = useStore((s) => s.newAgentInWorktree)
    const newTab = useStore((s) => s.newTab)
    const noteWorktreeInclude = useStore((s) => s.noteWorktreeInclude)
    const openChanges = useStore((s) => s.openChanges)
    const agents = useSettings((s) => s.agents)

    // THREE states, and `null` is the fourth: nobody has asked yet.
    //
    // This was `Worktree[]` seeded to `[]`, which said "this project has no
    // worktrees" before the first read had come back and again forever if the
    // read failed - `listWorktrees` resolved `[]` for a git failure too. Two
    // different unknowns and one genuine zero, rendered identically as an empty
    // list. Same defect class as `listChanges` resolving a failed `git status`
    // as a clean tree, fixed there for the same reason.
    const [read, setRead] = useState<WorktreeReport | null>(null)
    // Sizes arrive separately and later: main walks the folders in a worker,
    // and the list must not wait on a walk through someone's node_modules.
    // `null` = not asked yet; an absent key = asked and could not measure.
    const [sizes, setSizes] = useState<Record<string, WorktreeSize> | null>(null)
    const [sizing, setSizing] = useState(false)
    const [branch, setBranch] = useState("")
    const [agentId, setAgentId] = useState(agents[0]?.id ?? "claude")
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState("")

    const refresh = (): void => {
        if (!project) return
        // The bridge itself going is the same answer as git failing: we asked
        // and could not find out. Without the catch a rejection left the last
        // list on screen, presented as current.
        window.api.git
            .worktreeReport(project.path)
            .then(setRead)
            .catch(() => setRead({ ok: false, defaultBranch: null, list: [] }))
    }
    const measure = (fresh: boolean): void => {
        if (!project) return
        setSizing(true)
        window.api.git
            .worktreeSizes(project.path, fresh)
            .then(setSizes)
            .catch(() => setSizes({}))
            .finally(() => setSizing(false))
    }
    useEffect(() => {
        refresh()
        measure(false)
    }, [project?.path])

    if (!project) {
        return (
            <Modal onClose={() => close(false)} labelledBy="worktrees-modal-title">
                <div className="modal-head"><span id="worktrees-modal-title">Worktrees</span>
                    <button className="btn-min" aria-label="Close" data-tip="Close (Esc)" onClick={() => close(false)}>×</button>
                </div>
                <div className="modal-body"><p className="muted">No project selected.</p></div>
            </Modal>
        )
    }

    const create = async (mode: "agent" | "shell"): Promise<void> => {
        if (!branch.trim() || busy) return
        setBusy(true)
        setErr("")
        if (mode === "agent") {
            const id = await newAgentInWorktree(agentId, branch.trim())
            if (!id) setErr("Couldn't create the worktree (does the branch already have one?).")
            else return // modal closes on success
        } else {
            const res = await window.api.git.worktreeAdd(project.path, branch.trim())
            if (!res.ok || !res.path) setErr(res.error || "git worktree add failed")
            else {
                const termId = newTab(SHELL, undefined, res.branch, res.path)
                noteWorktreeInclude(termId ?? "", res.include)
                close(false)
                return
            }
        }
        setBusy(false)
        refresh()
    }

    // Two doors. `quick`: one click, no confirm - only live when nothing ahead
    // of the default branch, no changes, no untracked or ignored files and no
    // terminal, and the branch is kept. Otherwise `confirmed`: main shows its
    // own dialog naming what will be lost. Main re-checks everything either
    // way and says why if the row changed since this window last looked.
    const remove = async (wt: WorktreeInfo, mode: "quick" | "confirmed"): Promise<void> => {
        setBusy(true)
        setErr("")
        try {
            const res =
                mode === "quick"
                    ? await window.api.git.worktreeRemoveMerged(project.path, wt.path)
                    : await window.api.git.worktreeRemoveConfirmed(project.path, wt.path)
            if (!res.ok && !("cancelled" in res && res.cancelled)) setErr(res.error || "git worktree remove failed")
        } catch {
            setErr("Couldn't remove the worktree.")
        }
        setBusy(false)
        refresh()
    }

    const sizeText = (wt: WorktreeInfo): string => {
        const s = sizes?.[wt.path]
        if (s) return (s.partial ? "at least " : "") + formatBytes(s.bytes)
        return sizes === null || sizing ? "measuring size…" : "size unknown"
    }
    const sizeTip = (wt: WorktreeInfo): string | undefined => {
        const s = sizes?.[wt.path]
        if (!s) return undefined
        const when = `Measured at ${new Date(s.at).toLocaleTimeString()}`
        // Links and junctions are not followed, so a shared node_modules is
        // not billed to every worktree that points at it.
        return s.partial ? `${when}. Some folders couldn't be read or the walk stopped early, so this is a floor.` : when
    }

    return (
        <Modal onClose={() => close(false)} className="worktrees-modal" labelledBy="worktrees-modal-title">
            <div className="modal-head">
                <span id="worktrees-modal-title">Worktrees · {project.name}</span>
                <button className="btn-min" aria-label="Close" data-tip="Close (Esc)" onClick={() => close(false)}>×</button>
            </div>

            <div className="modal-body">
                <div className="wt-new">
                    <input
                        className="wt-branch"
                        value={branch}
                        placeholder="new branch, e.g. fix/JIRA-1423"
                        onChange={(e) => setBranch(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && create("agent")}
                    />
                    <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                        {agents.map((a) => (
                            <option key={a.id} value={a.id}>{a.name}</option>
                        ))}
                    </select>
                    <button className="accent" disabled={!branch.trim() || busy} onClick={() => create("agent")}>
                        + Agent in worktree
                    </button>
                    <button disabled={!branch.trim() || busy} onClick={() => create("shell")}>
                        Shell only
                    </button>
                </div>
                {err && <p className="wt-err">{err}</p>}

                {/* Three states, three sentences. `read === null` is the
                    fourth and renders nothing at all: the first read has not
                    landed, and a modal that has not asked yet may not answer.
                    A marker only ever adds. */}
                {read && !read.ok && (
                    <div className="wt-unknown">
                        <p className="muted">Couldn&apos;t read this project&apos;s worktrees.</p>
                        {/* A ghost, not the accent. Re-reading is not the act
                            this window exists for - `+ Agent in worktree` is,
                            and it keeps the fill. */}
                        <button className="btn-min" onClick={refresh}>
                            Retry
                        </button>
                    </div>
                )}
                {read?.ok && read.list.filter((w) => !w.main).length === 0 && (
                    <p className="muted wt-only-main">
                        Only the main working tree. Name a branch above to give an agent its
                        own copy.
                    </p>
                )}
                <div className="wt-list">
                    {(read?.ok && read.list.some((w) => !w.main) ? read.list : []).map((wt) => {
                        const base = read?.defaultBranch ?? null
                        const why = wt.main ? null : blockedReason(wt, base)
                        // Blocked for one click but holding work a dialog can
                        // name: offer the confirmed door instead of a dead button.
                        const canConfirm = !!why && confirmBlockedReason(wt) === null
                        return (
                            <div key={wt.path} className="wt-row">
                                <span className="wt-icon">{wt.main ? "★" : "⑂"}</span>
                                <div className="wt-info">
                                    <div className="wt-name">
                                        {wt.branch || "(detached)"}
                                        {wt.main && <span className="wt-tag">main</span>}
                                    </div>
                                    <div className="wt-path" data-tip={wt.path}>{wt.path}</div>
                                    {!wt.main && (
                                        <div className="wt-facts">
                                            <span data-tip={sizeTip(wt)}>{sizeText(wt)}</span>
                                            {" · "}
                                            {mergeWords(wt.ahead, base)}
                                        </div>
                                    )}
                                    {why && <div className="wt-why">{why}</div>}
                                </div>
                                <button className="btn-min" onClick={() => openChanges(wt.path, wt.branch || wt.head)}>
                                    review
                                </button>
                                {!wt.main && canConfirm && (
                                    <button
                                        className="btn-min danger"
                                        aria-disabled={busy || undefined}
                                        data-tip="Asks first, listing what will be deleted. The branch is kept."
                                        onClick={() => {
                                            if (!busy) void remove(wt, "confirmed")
                                        }}
                                    >
                                        remove…
                                    </button>
                                )}
                                {!wt.main && !canConfirm && (
                                    // aria-disabled, not disabled: a disabled button
                                    // gets no hover, so its tip could never be read
                                    // (DESIGN.md, Disabled controls). The reason is
                                    // also on the row in words.
                                    <button
                                        className="btn-min danger"
                                        aria-disabled={busy || !!why || undefined}
                                        data-tip={why ?? "Delete this folder. The branch is kept."}
                                        onClick={() => {
                                            if (!busy && !why) void remove(wt, "quick")
                                        }}
                                    >
                                        remove
                                    </button>
                                )}
                            </div>
                        )
                    })}
                </div>
                {read?.ok && read.list.some((w) => !w.main) && (
                    <div className="wt-sizes">
                        <button className="btn-min" aria-disabled={sizing || undefined} onClick={() => !sizing && measure(true)}>
                            {sizing ? "Measuring…" : "Re-measure sizes"}
                        </button>
                    </div>
                )}
                <p className="settings-hint">
                    Worktrees live in a sibling <code>{project.name}.worktrees</code> folder.
                    Remove is one click when nothing would be lost. Otherwise remove… asks first and
                    lists what will be deleted. Either way the branch is kept, and linked folders such
                    as a shared node_modules are removed as links, never emptied. Sizes are measured in the
                    background and kept until you re-measure.
                </p>
            </div>
        </Modal>
    )
}
