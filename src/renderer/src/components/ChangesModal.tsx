import { useEffect, useState, useCallback, useMemo, useRef } from "react"
import { useStore } from "../store"
import { useSettings, aiModeAgents } from "../settings"
import { Modal, ModalBoundary } from "./Modal"
import { ipcMessage } from "../../../shared/ipcError"
import type { ChangeFile } from "../../../preload/index"
import { CommentableDiff, CommentQueueBar } from "./DiffComments"
import {
    CHANGE_ROW_CAP,
    CHANGE_ROW_STEP,
    changeTag,
    changeRowPlan,
    changeWord,
    changesGate,
    changesTotal,
    refusalAnswer,
    rowStat,
    sliceChangeRows,
    splitChangePath,
    type LineStat
} from "../changesView"
import { confirm } from "../confirm"
import { missingProjectAt, useFolderStates } from "../folderStates"
import { locateProject } from "./FolderNotice"
import { useToasts } from "../toast"

/**
 * Review a repo's pending changes (a project or a worktree): see each file's
 * diff, then stage, discard, or commit. Post-hoc review of what the agents
 * wrote, in one place, before it lands as a commit. A click on a diff line
 * queues a comment; the queue goes back to the agent as one message.
 */
export function ChangesModal(): JSX.Element | null {
    const close = useStore((s) => s.closeChanges)
    return (
        <ModalBoundary
            title="The changes window hit an error"
            description="Nothing was staged, committed, discarded or pushed. Your terminals and agent sessions are still running, and the view behind this window still works."
            onClose={() => close()}
        >
            <ChangesBody />
        </ModalBoundary>
    )
}

function ChangesBody(): JSX.Element | null {
    const target = useStore((s) => s.changesTarget)
    const close = useStore((s) => s.closeChanges)
    const aiOnDiff = useStore((s) => s.aiOnDiff)
    const openPr = useStore((s) => s.openPr)

    // `null` until the first read resolves, and again whenever one fails — an
    // empty array here is rendered as "Working tree clean", so it must mean
    // exactly that and nothing else.
    const [files, setFiles] = useState<ChangeFile[] | null>(null)
    const [readError, setReadError] = useState("")
    const [sel, setSel] = useState<ChangeFile | null>(null)
    const [patch, setPatch] = useState("")
    const [msg, setMsg] = useState("")
    const [busy, setBusy] = useState(false)
    const [note, setNote] = useState("")
    // Line counts: undefined = not read yet, null = git couldn't count.
    const [stats, setStats] = useState<Record<string, LineStat> | null | undefined>(undefined)
    // How many files the list mounts (sliceChangeRows); a new folder starts capped.
    const [rowCap, setRowCap] = useState(CHANGE_ROW_CAP)
    // Select the stable array and filter in a memo — filtering *inside* the
    // selector returns a fresh array every render, which zustand reads as a new
    // value and spins into an infinite update loop (React #185).
    const agents = useSettings((s) => s.agents)
    // Only AI-mode presets can take a diff; normal-mode ones are plain commands.
    const aiAgents = useMemo(() => aiModeAgents(agents), [agents])
    const [handoffTo, setHandoffTo] = useState("")
    // Settings load async, so the first render can precede the agent list; fall
    // back to the first agent until an explicit pick is made.
    const handoffAgent = aiAgents.some((a) => a.id === handoffTo) ? handoffTo : (aiAgents[0]?.id ?? "")

    const cwd = target?.cwd
    // The folder probe already knows when a project's folder is gone; every
    // action here assumes a tree exists, so that fact gates them. Stable
    // selectors: the store's own array, and a string-or-null derived from it.
    const projects = useStore((s) => s.projects)
    const missingId = useFolderStates((s) => missingProjectAt(cwd, projects, s.states))

    // Focus starts on the file list, where review starts. The Modal's own
    // "first control" was the head's refresh button, outlined in accent as if
    // refreshing were the next step. A child's effect runs before its
    // parent's, but the Modal is this component's child, so this runs after
    // the Modal has focused itself (initialFocus="dialog").
    const listRef = useRef<HTMLDivElement>(null)
    useEffect(() => {
        listRef.current?.focus()
    }, [])
    const msgRef = useRef<HTMLInputElement>(null)

    // Each refresh asks for sizes again; only the latest answer may land. An
    // older reply (a slow count, or one for the folder before a Locate) would
    // otherwise paint another tree's figures beside this list.
    const statsReq = useRef(0)
    // A new folder starts unread: the old list and sizes are not this one's.
    useEffect(() => {
        statsReq.current++
        setFiles(null)
        setStats(undefined)
        setReadError("")
        setSel(null)
        setRowCap(CHANGE_ROW_CAP)
    }, [cwd])

    const refresh = useCallback(async () => {
        if (!cwd) return
        // The figures on screen describe the tree before this read; "counting"
        // is truer than a stale total while it runs.
        const req = ++statsReq.current
        setStats(undefined)
        // A failed read (transient lock, missing git, timeout) rejects rather
        // than resolving empty (see main/changes.ts's listChanges). Catching it
        // to [] put the words "Working tree clean - nothing to review" in front
        // of a user whose tree the app had just failed to read.
        let list: ChangeFile[]
        try {
            list = await window.api.git.changes(cwd)
        } catch (e) {
            // Electron wraps a rejected handler as "Error invoking remote method
            // 'git:changes': Error: fatal: ...". The user needs git's sentence,
            // not the plumbing that carried it.
            setReadError(ipcMessage(e, "git status failed"))
            setFiles(null)
            // Drop the selection too. Leaving it put a stale diff - with live
            // stage / unstage / DISCARD buttons acting on it - beside a panel
            // saying the tree could not be read.
            setSel(null)
            setPatch("")
            return
        }
        setReadError("")
        setFiles(list)
        setSel((prev) => list.find((f) => f.path === prev?.path) ?? list[0] ?? null)
        // Sizes are a second read that can fail on its own; a failure there
        // says "not counted", it never empties the list.
        window.api.git.changeStats(cwd).then(
            (s) => req === statsReq.current && setStats(s),
            () => req === statsReq.current && setStats(null)
        )
    }, [cwd])

    useEffect(() => {
        // Nothing to read in a folder that is not there; the body says so.
        if (missingId) return
        refresh()
    }, [refresh, missingId])

    useEffect(() => {
        if (cwd && sel) window.api.git.fileDiff(cwd, sel.path, sel.staged, sel.untracked).then(setPatch)
        else setPatch("")
    }, [cwd, sel])

    if (!target || !cwd) return null

    /**
     * Run one git operation and report **what happened**, not what was asked for.
     *
     * `Promise<unknown>` is the type that made the bug possible: `stageFile`,
     * `unstageFile` and `discardFile` all return a boolean, and this threw it
     * away one hop from where it was produced, then printed `ok` unconditionally.
     * The worst caller is the one behind "This cannot be undone" - a discard that
     * failed still said "Discarded." Fifteen lines below, `commit` branches on
     * `res.ok` and renders the error, so the shape was already in this file.
     */
    const act = async (fn: () => Promise<boolean>, ok: string, fail: string): Promise<void> => {
        setBusy(true)
        let done = false
        try {
            done = await fn()
        } catch (e) {
            setBusy(false)
            setNote(`${fail} - ${ipcMessage(e, "no reason given")}`)
            refresh()
            return
        }
        setBusy(false)
        setNote(done ? ok : fail)
        refresh()
    }

    // Everything below reads a list. `null` (unread) is not an empty tree, so it
    // is kept distinct above and flattened here only for arithmetic - the empty
    // STATE is rendered from `files === null` separately.
    const fileList = files ?? []
    // A tree we could not read must not disable the actions. `fileList.length
    // === 0` alone made an unreadable tree behave exactly like a clean one - the
    // same collapse this change exists to remove, one `??` further down. The AI
    // actions and the commit read the tree themselves; let them try.
    const stagedCount = fileList.filter((f) => f.staged).length
    const gate = changesGate({ folderMissing: !!missingId, files, msg, busy })
    // Not on a missing folder: the list body says the folder is gone, and a head
    // still reading "21 files" would contradict it.
    const total = !missingId && files && files.length > 0 ? changesTotal(files.map((f) => f.path), stats) : null
    // aria-disabled, not disabled: a disabled button takes no hover or focus,
    // so its tip - the reason - could never be read. Handlers guard instead.
    // A refused click still answers (DESIGN.md, Disabled controls): it goes to
    // the fix when the fix is on screen, else it says why. One toast key, so
    // repeated clicks replace rather than stack.
    const refuse = (reason: string | null): boolean => {
        const how = refusalAnswer(reason)
        if (how === "focus") msgRef.current?.focus()
        else if (how === "toast") useToasts.getState().push({ text: reason!, key: "changes-refused" })
        return how !== null
    }
    const ai = (kind: "review" | "explain" | "commit" | "pr"): void => {
        if (!refuse(gate.ai)) aiOnDiff(cwd, kind, handoffAgent)
    }
    const commit = async (): Promise<void> => {
        if (refuse(gate.commit)) return
        setBusy(true)
        // Staging anything is taken as "commit exactly this"; with nothing staged
        // we keep the stage-everything behaviour.
        const res = await window.api.git.commit(cwd, msg.trim(), stagedCount > 0)
        setBusy(false)
        if (res.ok) {
            setMsg("")
            setNote("Committed.")
            refresh()
        } else {
            setNote(res.error || "Commit failed.")
        }
    }

    /** Up/Down walk the list, as in any listbox; Home/End jump. */
    const onListKey = (e: React.KeyboardEvent): void => {
        if (!fileList.length) return
        const at = fileList.findIndex((f) => f.path === sel?.path)
        let next = at
        if (e.key === "ArrowDown") next = Math.min(fileList.length - 1, at + 1)
        else if (e.key === "ArrowUp") next = Math.max(0, at - 1)
        else if (e.key === "Home") next = 0
        else if (e.key === "End") next = fileList.length - 1
        else return
        e.preventDefault()
        setSel(fileList[next])
        // After the render: a row past the cut is only mounted once it is selected.
        requestAnimationFrame(() => document.getElementById(`ch-file-${next}`)?.scrollIntoView({ block: "nearest" }))
    }
    const selIndex = fileList.findIndex((f) => f.path === sel?.path)
    // Widened to the selection, so Down / End past the cut draw the row they select.
    const cut = sliceChangeRows(fileList, rowCap, selIndex)
    // The button that was clicked unmounts with the cut ("Show all") or may,
    // and focus left on a removed node falls to <body>: outside the modal's
    // trap, so Esc, Tab and the arrows stopped working. Back to the list.
    const showMore = (cap: number): void => {
        setRowCap(cap)
        requestAnimationFrame(() => listRef.current?.focus())
    }

    return (
        <Modal
            onClose={() => close()}
            className="changes-modal"
            labelledBy="changes-modal-title"
            initialFocus="dialog"
        >
            <div className="modal-head">
                {/* The total sits beside the title, not in it: the title is the
                    dialog's accessible name, and a count does not belong there. */}
                <span>
                    <span id="changes-modal-title">Diff · {target.label}</span>
                    {total && (
                        <span className="ch-total" data-tip={total.tip}>
                            {/* Only the figures are machine values; the words stay in the UI face. */}
                            {total.text.split(/(\+\d+ −\d+)/).map((part, i) =>
                                i % 2 ? <span key={i} className="ch-figs">{part}</span> : part
                            )}
                        </span>
                    )}
                </span>
                <div>
                    <button className="btn-min" onClick={refresh}>refresh</button>
                    <button className="btn-min" aria-label="Close" data-tip="Close (Esc)" onClick={() => close()}>×</button>
                </div>
            </div>

            <div className="changes-body">
                <div className="ch-files-col">
                <div
                    className="ch-files"
                    ref={listRef}
                    role="listbox"
                    aria-label="Changed files"
                    tabIndex={0}
                    aria-activedescendant={selIndex >= 0 ? `ch-file-${selIndex}` : undefined}
                    onKeyDown={onListKey}
                >
                    {missingId ? (
                        <div className="ch-gone">
                            <span>
                                DevDeck can&rsquo;t find this folder: <code className="gone-path">{cwd}</code>. There are no
                                changes to read until it is located.
                            </span>
                            <button className="btn-min" onClick={() => void locateProject(missingId)}>
                                Locate&hellip;
                            </button>
                        </div>
                    ) : files === null ? (
                        <div className="muted sidebar-empty">
                            {readError
                                ? `Couldn't read the working tree - ${readError}`
                                : "Reading the working tree…"}
                        </div>
                    ) : files.length === 0 ? (
                        <div className="muted sidebar-empty">Working tree clean - nothing to review.</div>
                    ) : (
                        changeRowPlan(cut).map((row) => {
                            // Undrawn files between the head and the selection's
                            // window: a marker, hidden from the listbox's options.
                            if ("gap" in row)
                                return (
                                    <div key="gap" className="diff-more ch-gap" aria-hidden="true">
                                        {row.gap.toLocaleString()} {row.gap === 1 ? "file" : "files"} not shown
                                    </div>
                                )
                            const i = row.index
                            const f = files[i]
                            const { dir, base } = splitChangePath(f.path)
                            const tag = changeTag(f.label)
                            const size = rowStat(stats, f.path)
                            return (
                            <div
                                key={f.path}
                                id={`ch-file-${i}`}
                                role="option"
                                aria-selected={sel?.path === f.path}
                                className={"ch-file" + (sel?.path === f.path ? " sel" : "")}
                                onClick={() => setSel(f)}
                            >
                                <span className="ch-path" data-tip={f.path}>
                                    {dir && <span className="ch-dir">{dir}</span>}
                                    <span className="ch-base">{base}</span>
                                </span>
                                {/* "modified" is the unmarked tier (DESIGN.md, The Changes
                                    list): the other states carry a word, which the tint only
                                    repeats, and a modified row says so to a screen reader
                                    alone. git's code stays in the tip. */}
                                {tag ? (
                                    <span className={"ch-stat s-" + f.label.toLowerCase()} data-tip={`git status ${f.code.trim() || "??"}`}>
                                        {tag}
                                    </span>
                                ) : (
                                    <span className="sr-only">{changeWord(f.label)}</span>
                                )}
                                {size && (
                                    <span className="ch-lines" data-tip={size.tip}>
                                        {size.text}
                                    </span>
                                )}
                                {/* A slot on every row, filled on staged ones, so the figures
                                    before it keep one right edge down the list. */}
                                <span className="ch-staged" data-tip={f.staged ? "Staged" : undefined} aria-hidden={!f.staged}>
                                    {f.staged ? "●" : ""}
                                </span>
                            </div>
                            )
                        })
                    )}
                </div>
                {/* The cut is said out loud, outside the listbox (it holds options
                    only) and pinned under it, so it is seen without scrolling.
                    Staged files past it are counted: Commit staged includes them. */}
                {cut.hidden > 0 && (
                    <div className="diff-more ch-more">
                        <span>
                            {cut.hidden.toLocaleString()} more {cut.hidden === 1 ? "file" : "files"} not shown
                            {cut.hiddenStaged > 0 && `, ${cut.hiddenStaged.toLocaleString()} of them staged`}
                        </span>
                        {cut.hidden > CHANGE_ROW_STEP && (
                            <button className="btn-min" onClick={() => showMore(cut.head + CHANGE_ROW_STEP)}>
                                Show {CHANGE_ROW_STEP.toLocaleString()} more
                            </button>
                        )}
                        <button className="btn-min" onClick={() => showMore(Infinity)}>
                            Show all
                        </button>
                    </div>
                )}
                </div>

                <div className="ch-diff">
                    {sel ? (
                        <>
                            <div className="ch-diff-bar">
                                <span className="ch-diff-name">{sel.path}</span>
                                <span className="ch-diff-hint">Click a line to comment, shift-click for a range</span>
                                <span className="spacer" />
                                {sel.staged ? (
                                    <button className="btn-min" disabled={busy} onClick={() => act(() => window.api.git.unstage(cwd, sel.path), "Unstaged.", "Unstage failed.")}>
                                        unstage
                                    </button>
                                ) : (
                                    <button className="btn-min" disabled={busy} onClick={() => act(() => window.api.git.stage(cwd, sel.path), "Staged.", "Stage failed.")}>
                                        stage
                                    </button>
                                )}
                                <button
                                    className="btn-min danger"
                                    disabled={busy}
                                    onClick={async () => {
                                        // The in-app dialog, not window.confirm: the native
                                        // one is modal to the whole renderer, so every
                                        // terminal stopped repainting while it was up
                                        // (audit2 CONTROLS-5).
                                        const ok = await confirm({
                                            title: "Discard changes?",
                                            message: `Discard changes to ${sel.path}? This cannot be undone.`,
                                            confirmLabel: "Discard",
                                            danger: true
                                        })
                                        if (ok)
                                            act(
                                                () => window.api.git.discard(cwd, sel.path, sel.untracked),
                                                "Discarded.",
                                                "Nothing was discarded - the file is unchanged."
                                            )
                                    }}
                                >
                                    discard
                                </button>
                            </div>
                            <CommentableDiff cwd={cwd} path={sel.path} patch={patch} />
                        </>
                    ) : (
                        <div className="diff-empty">Select a file to see its diff.</div>
                    )}
                </div>
            </div>

            <CommentQueueBar cwd={cwd} />

            <div className="ch-ai">
                <span className="ch-ai-label">AI</span>
                <button className="btn-min" aria-disabled={!!gate.ai} onClick={() => ai("review")} data-tip={gate.ai ?? "Have an agent review this diff"}>Review</button>
                <button className="btn-min" aria-disabled={!!gate.ai} onClick={() => ai("explain")} data-tip={gate.ai ?? "Have an agent explain this diff"}>Explain</button>
                <button className="btn-min" aria-disabled={!!gate.ai} onClick={() => ai("commit")} data-tip={gate.ai ?? "Have an agent write a commit message for this diff"}>Commit msg</button>
                <button className="btn-min" aria-disabled={!!gate.ai} onClick={() => ai("pr")} data-tip={gate.ai ?? "Have an agent write a pull request description for this diff"}>PR description</button>
                {/* Hand the diff to a *different* agent than the one that wrote it —
                    a second opinion from another model, not the same one re-reading
                    its own work. The prompt says so when the agents differ. */}
                {aiAgents.length > 1 && (
                    <label className="ch-ai-agent" data-tip="Which agent gets the diff">
                        with
                        <select value={handoffAgent} onChange={(e) => setHandoffTo(e.target.value)}>
                            {aiAgents.map((a) => (
                                <option key={a.id} value={a.id}>
                                    {a.name}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                <span className="spacer" style={{ flex: 1 }} />
                <button
                    className="btn-min"
                    aria-disabled={!!missingId}
                    onClick={() => !refuse(missingId ? gate.ai : null) && openPr(cwd, target.label)}
                    data-tip={missingId ? (gate.ai ?? undefined) : "Push branch and open a pull request"}
                >
                    Open PR ↗
                </button>
            </div>

            <div className="ch-commit">
                <input
                    ref={msgRef}
                    value={msg}
                    placeholder={
                        stagedCount > 0
                            ? `Commit message (${stagedCount} staged file${stagedCount === 1 ? "" : "s"} only)`
                            : files === null
                              ? "Commit message (commits everything git finds)"
                              : `Commit message (commits all ${fileList.length} changed file${fileList.length === 1 ? "" : "s"})`
                    }
                    onChange={(e) => setMsg(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && commit()}
                />
                <button className="accent" aria-disabled={!!gate.commit} data-tip={gate.commit ?? undefined} onClick={commit}>
                    {stagedCount > 0 ? `Commit staged (${stagedCount})` : "Commit all"}
                </button>
                {note && <span className="ch-note">{note}</span>}
            </div>
        </Modal>
    )
}
