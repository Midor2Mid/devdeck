import { useEffect, useState } from "react"
import { useStore, SHELL } from "../store"
import { useSettings } from "../settings"
import { Modal, ModalBoundary } from "./Modal"
import { confirm } from "../confirm"
import { removalPrompt } from "../worktreeRemoval"
import { sameDir } from "../../../shared/paths"
import type { Worktree, WorktreeList } from "../../../preload/index"

/**
 * Manage git worktrees for the active project. Spin up an agent (or shell) in a
 * fresh worktree so parallel sessions on one repo don't collide, review a
 * worktree's changes, or remove it when done.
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
    const [read, setRead] = useState<WorktreeList | null>(null)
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
            .worktrees(project.path)
            .then(setRead)
            .catch(() => setRead({ ok: false, list: [] }))
    }
    useEffect(refresh, [project?.path])

    if (!project) {
        return (
            <Modal onClose={() => close(false)} labelledBy="worktrees-modal-title">
                <div className="modal-head"><span id="worktrees-modal-title">Worktrees</span>
                    <button className="btn-min" onClick={() => close(false)}>×</button>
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
                newTab(SHELL, undefined, res.branch, res.path)
                close(false)
                return
            }
        }
        setBusy(false)
        refresh()
    }

    const remove = async (wt: Worktree): Promise<void> => {
        setBusy(true)
        setErr("")
        // Find out what the removal would destroy BEFORE asking git to do it.
        // This used to pass --force unconditionally, so one click deleted every
        // uncommitted file in the worktree with no warning.
        let files: string[] | null
        try {
            files = (await window.api.git.changes(wt.path)).map((f) => f.path)
        } catch {
            files = null
        }
        const { termCwd } = useStore.getState()
        const panes = Object.values(termCwd).filter((dir) => dir && sameDir(dir, wt.path)).length
        const prompt = removalPrompt({ branch: wt.branch || wt.head, files, panes })
        if (prompt && !(await confirm(prompt))) {
            setBusy(false)
            return
        }
        // `{ok, error}` was discarded here while `create` twelve lines above
        // checks it. A worktree with uncommitted changes, or a locked one, fails
        // to remove - and the row simply reappeared on the next refresh with no
        // explanation for why the click did nothing.
        const res = await window.api.git.worktreeRemove(project.path, wt.path, undefined, prompt !== null)
        if (!res.ok) setErr(res.error || "git worktree remove failed")
        setBusy(false)
        refresh()
    }

    return (
        <Modal onClose={() => close(false)} className="worktrees-modal" labelledBy="worktrees-modal-title">
            <div className="modal-head">
                <span id="worktrees-modal-title">Worktrees · {project.name}</span>
                <button className="btn-min" onClick={() => close(false)}>×</button>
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
                    {(read?.ok && read.list.some((w) => !w.main) ? read.list : []).map((wt) => (
                        <div key={wt.path} className="wt-row">
                            <span className="wt-icon">{wt.main ? "★" : "⑂"}</span>
                            <div className="wt-info">
                                <div className="wt-name">
                                    {wt.branch || "(detached)"}
                                    {wt.main && <span className="wt-tag">main</span>}
                                </div>
                                <div className="wt-path" data-tip={wt.path}>{wt.path}</div>
                            </div>
                            <button className="btn-min" onClick={() => openChanges(wt.path, wt.branch || wt.head)}>
                                review
                            </button>
                            {!wt.main && (
                                <button className="btn-min danger" disabled={busy} onClick={() => remove(wt)}>
                                    remove
                                </button>
                            )}
                        </div>
                    ))}
                </div>
                <p className="settings-hint">
                    Worktrees live in a sibling <code>{project.name}.worktrees</code> folder.
                    Removing one deletes that folder but keeps its branch. You're asked first if it holds uncommitted changes.
                </p>
            </div>
        </Modal>
    )
}
