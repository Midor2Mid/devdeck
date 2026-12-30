import { useEffect, useMemo, useRef, useState, type SetStateAction } from "react"
import { bigAtRead, openPaths, SCRIPT_WORKER_IDLE_MS, scriptWorkerStep, WORKER_LANGS, slotOf, staleModels, unsavedNames, updateSlot, type EditorSlots } from "../editorSlots"
import Editor, { type OnMount } from "@monaco-editor/react"
import { marked } from "marked"
import DOMPurify from "dompurify"
import { useStore } from "../store"
import { useSettings } from "../settings"
import { THEMES } from "../themes"
import { applyMonacoTheme } from "../monaco-setup"
import { editorLanguage } from "../monacoLanguages"
import { effectiveMdMode, isLargeMarkdown, needsPreview, pickMdMode, settleDelay, wordStats, type MdMode } from "../markdownPreview"

function isMarkdown(name: string): boolean {
    const ext = name.split(".").pop()?.toLowerCase()
    return ext === "md" || ext === "markdown"
}
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico", "avif"])
function isImage(name: string): boolean {
    return IMAGE_EXTS.has(name.split(".").pop()?.toLowerCase() ?? "")
}
import type { DirEntry } from "../../../preload/index"
import { CHANGED_ON_DISK } from "../../../shared/fsErrors"
import { Icon } from "./Icon"
import { focusRoving, stripKey, treeKey } from "../roving"
import { useTreeChanges, type TreeChanges } from "./useTreeChanges"
import { changeFor, changeLetter, changeWord, relKey, relPath } from "../changesView"
import { editorErrorText, editorSaveErrorText, joinBom, settleDirtyClose, shortFileName, splitBom } from "../editorFile"
import { choose } from "../confirm"
import { useFolderStates } from "../folderStates"
import { monacoMotion, useReducedMotion } from "../reducedMotion"

interface OpenFile {
    path: string
    name: string
    content: string
    dirty: boolean
    /**
     * The mtime this buffer was read at. Saving sends it back so main can refuse
     * a write onto a file something else has since changed - the agents this app
     * exists to run are editing these same files while the tab sits open. 0 means
     * "no base": a new file, or an overwrite the user has confirmed.
     */
    baseMtimeMs: number
    /** Data URL for image files, rendered as a preview instead of in Monaco. */
    image?: string
    /** The file began with a UTF-8 BOM: kept out of the buffer, written back on save. */
    bom?: boolean
    /**
     * A Markdown file over MD_PREVIEW_MAX_CHARS when it opened, shown in Edit
     * until the user picks a mode for it (see effectiveMdMode).
     */
    mdHeld?: boolean
    /** Opens under its colour-only language id; decided when read (see bigAtRead). */
    big?: boolean
}

// File extension → Monaco language id.


/** Every row of a tree that is on screen, in reading order. */
function treeRows(root: HTMLElement): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')]
}

/**
 * The tree's keyboard: the WAI-ARIA tree keys (`treeKey`) over the rows on
 * screen. A row's own onClick already toggles a folder or opens a file, so
 * toggle and open are a click on the row - one behaviour, two ways in.
 */
function onTreeKey(e: React.KeyboardEvent<HTMLElement>): void {
    const rows = treeRows(e.currentTarget)
    const index = rows.indexOf(e.target as HTMLElement)
    const move = treeKey(
        e.key,
        rows.map((r) => ({
            level: Number(r.getAttribute("aria-level")) || 1,
            expanded: r.hasAttribute("aria-expanded") ? r.getAttribute("aria-expanded") === "true" : undefined
        })),
        index
    )
    if (!move) return
    e.preventDefault()
    if (move.kind === "focus") focusRoving(rows, move.index)
    else rows[move.index].click()
}

function FileTree({
    dir,
    projectPath,
    onOpen,
    changes,
    level = 1
}: {
    dir: string
    projectPath: string
    onOpen: (entry: DirEntry) => void
    changes: TreeChanges
    /** Depth, 1 at the project root - `aria-level`, and what Left steps out by. */
    level?: number
}): JSX.Element {
    const [entries, setEntries] = useState<DirEntry[]>([])
    /** null while reading; then whether the read worked. */
    const [readOk, setReadOk] = useState<boolean | null>(null)
    const [expanded, setExpanded] = useState<Set<string>>(new Set())
    const setDragPayload = useStore((s) => s.setDragPayload)

    useEffect(() => {
        let cancelled = false
        window.api.fs
            .readDir(dir)
            .then((e) => {
                if (cancelled) return
                setEntries(e)
                setReadOk(true)
            })
            .catch(() => {
                if (cancelled) return
                setEntries([])
                setReadOk(false)
            })
        return () => {
            cancelled = true
        }
    }, [dir])

    const toggle = (path: string): void => {
        setExpanded((prev) => {
            const next = new Set(prev)
            if (next.has(path)) next.delete(path)
            else next.add(path)
            return next
        })
    }

    // The root is the tree and the one Tab stop (its first row, until focus
    // moves the stop); a nested level is a group inside it.
    const root = level === 1
    return (
        <div
            className="tree"
            role={root ? "tree" : "group"}
            aria-label={root ? "Files" : undefined}
            onKeyDown={root ? onTreeKey : undefined}
            // Wherever focus lands - a click, an arrow - that row becomes the stop.
            onFocus={
                root
                    ? (e) => {
                          const rows = treeRows(e.currentTarget)
                          const i = rows.indexOf(e.target as HTMLElement)
                          if (i >= 0) for (const r of rows) r.tabIndex = r === e.target ? 0 : -1
                      }
                    : undefined
            }
        >
            {/* An empty or unreadable folder says so; a bare label read as a
                tree still loading, or broken. */}
            {readOk === false && <div className="tree-empty">Couldn't read this folder.</div>}
            {readOk && entries.length === 0 && <div className="tree-empty">Empty folder</div>}
            {entries.map((entry, i) => {
                // Before focus has visited the tree, its first row is the stop.
                const stop = root && i === 0 ? 0 : -1
                // Paths match git's only when the project is the repo root,
                // which is what the Changes window assumes too.
                const rel = relKey(projectPath, entry.path)
                const change = changes.byKey && rel ? changeFor(changes.byKey, rel) : undefined
                const ref = relPath(projectPath, entry.path) ?? entry.path.replace(/\\/g, "/")
                return entry.isDir ? (
                    <div key={entry.path}>
                        <div
                            className="tree-row dir"
                            role="treeitem"
                            aria-level={level}
                            aria-expanded={expanded.has(entry.path)}
                            tabIndex={stop}
                            onClick={() => toggle(entry.path)}
                        >
                            <span className="caret">{expanded.has(entry.path) ? "▾" : "▸"}</span>
                            <span className="tree-name">{entry.name}</span>
                            {/* Collapsed folders would hide every marker inside them. */}
                            {(change || (rel !== undefined && changes.dirs.has(rel))) && (
                                <span className="tree-git" data-tip="Holds uncommitted changes">
                                    •
                                </span>
                            )}
                        </div>
                        {expanded.has(entry.path) && (
                            <div className="tree-children">
                                <FileTree
                                    dir={entry.path}
                                    projectPath={projectPath}
                                    onOpen={onOpen}
                                    changes={changes}
                                    level={level + 1}
                                />
                            </div>
                        )}
                    </div>
                ) : (
                    <div
                        key={entry.path}
                        className="tree-row file"
                        role="treeitem"
                        aria-level={level}
                        tabIndex={stop}
                        onClick={() => onOpen(entry)}
                        draggable
                        data-tip="Drag onto an agent session to insert @path"
                        onDragStart={(e) => {
                            const payload = "@" + ref + " "
                            setDragPayload(payload)
                            e.dataTransfer.effectAllowed = "copy"
                            e.dataTransfer.setData("text/plain", payload)
                        }}
                        onDragEnd={() => setDragPayload(null)}
                    >
                        <span className="caret" />
                        <span className="tree-name">{entry.name}</span>
                        {change && (
                            <span className="tree-git" data-tip={`${changeWord(change)} - uncommitted`}>
                                {changeLetter(change)}
                            </span>
                        )}
                    </div>
                )
            })}
        </div>
    )
}

export function EditorPanel(): JSX.Element {
    const activeProject = useStore((s) => s.projects.find((p) => p.id === s.activeId))
    const sendToClaude = useStore((s) => s.sendToAgent)
    const lastClaude = useStore((s) => s.lastAgentTermId)
    const askLaunch = useStore((s) => s.askLaunch)
    const pendingEditorOpen = useStore((s) => s.pendingEditorOpen)
    const clearPendingEditorOpen = useStore((s) => s.clearPendingEditorOpen)
    const editorSettings = useSettings((s) => s.editor)
    const reduceMotion = useReducedMotion()
    const snippets = useSettings((s) => s.snippets)
    const monacoTheme = useSettings((s) => THEMES[s.appearance.theme].monacoId)
    const themeId = useSettings((s) => s.appearance.theme)
    const accent = useSettings((s) => s.appearance.accent)
    // The editor's cursor is the user's accent; Monaco themes are defined at
    // import with each theme's default, so a pick is re-applied here.
    useEffect(() => applyMonacoTheme(themeId, accent), [themeId, accent])
    // Open files are kept per project (see editorSlots.ts): one shared list left
    // project A's files open, and saveable, beside project B's tree.
    const projectId = activeProject?.id ?? ""
    // The banner above already says the folder is gone. The tree's two
    // failures and the how-to line were the same fact three more times.
    const folderMissing = useFolderStates((s) => (projectId ? s.states[projectId] === "missing" : false))
    const [slots, setSlots] = useState<EditorSlots<OpenFile>>({})
    const { files, activePath } = slotOf(slots, projectId)
    // Same shapes as the useState setters they replace. Each binds the project
    // active when it is CALLED, so a file read that resolves after a switch
    // still lands in the project it was opened from.
    const setFiles = (u: SetStateAction<OpenFile[]>): void =>
        setSlots((m) =>
            updateSlot(m, projectId, (slot) => ({
                ...slot,
                files: typeof u === "function" ? u(slot.files) : u
            }))
        )
    const setActivePath = (path: string | null): void =>
        setSlots((m) => updateSlot(m, projectId, (slot) => ({ ...slot, activePath: path })))
    // Main asks before a close or an update restart, and only this component
    // knows which buffers are unsaved, so every change to that list is pushed
    // there. Keyed on the joined names: a keystroke in an already-dirty file
    // changes `slots` but not the list, and sends nothing.
    const unsaved = useMemo(() => unsavedNames(slots), [slots])
    const unsavedKey = unsaved.join("\n")
    useEffect(() => {
        window.api.editor.reportUnsaved(unsaved)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [unsavedKey])
    // Unmounted (the region crashed): the buffers are gone with it.
    useEffect(() => () => window.api.editor.reportUnsaved([]), [])
    const [error, setError] = useState<string | null>(null)
    /** Path whose last save was refused because the file changed on disk. */
    const [conflict, setConflict] = useState<string | null>(null)
    const [sent, setSent] = useState(false)
    const [mdMode, setMdMode] = useState<MdMode>("split")
    // Bumped after a save, so the tree's git markers are read again.
    const [savedTick, setSavedTick] = useState(0)
    const treeChanges = useTreeChanges(activeProject?.path, savedTick)

    const active = files.find((f) => f.path === activePath) ?? null
    const md = active ? isMarkdown(active.name) : false

    const mdView = effectiveMdMode(mdMode, !!active?.mdHeld)

    // The word count and preview read a copy of the text that settles 250 ms
    // after typing stops: re-parsing and re-sanitising the whole file on every
    // key cost 123-250 ms a key at 200 KB (perf-2027-01-04).
    const mdPath = active && md ? active.path : null
    const mdLive = active && md ? active.content : ""
    const mdDirty = !!active?.dirty
    const [settled, setSettled] = useState<{ path: string; text: string } | null>(null)
    useEffect(() => {
        // Leaving Markdown drops the copy: a timer cancelled mid-typing left it
        // behind the buffer, and coming back would have shown that old text.
        if (mdPath === null) {
            setSettled(null)
            return
        }
        const take = (): void => setSettled({ path: mdPath, text: mdLive })
        const delay = settleDelay(settled?.path ?? null, mdPath, mdDirty)
        if (delay === 0) {
            take()
            return
        }
        const t = setTimeout(take, delay)
        return () => clearTimeout(t)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mdPath, mdLive, mdDirty])
    // A different file shows its own text this render, not the last file's.
    const mdText = mdPath === null ? "" : settled?.path === mdPath && mdDirty ? settled.text : mdLive
    const stats = useMemo(() => wordStats(mdText), [mdText])

    // Sanitize - a .md file must never run script in this privileged renderer.
    // Not computed in Edit, where nothing shows it.
    const showPreview = md && needsPreview(mdView)
    const previewHtml = useMemo(
        () => (showPreview ? DOMPurify.sanitize(marked.parse(mdText) as string) : ""),
        [showPreview, mdText]
    )

    const sendActiveToClaude = (): void => {
        if (!active || !activeProject) return
        // Claude Code references files with @path (forward slashes).
        const rel = relPath(activeProject.path, active.path) ?? active.path.replace(/\\/g, "/")
        const ok = sendToClaude("@" + rel + " ")
        if (ok) {
            setSent(true)
            setTimeout(() => setSent(false), 1500)
        }
    }

    // Keep a ref to the latest save fn so Monaco's Ctrl+S command isn't stale.
    const saveRef = useRef<() => void>(() => undefined)

    // Editor instance + a pending line to reveal (handed in from cross-project search).
    // Take the type straight from Monaco's own onMount signature rather than
    // hand-rolling a structural one: the hand-rolled version declared
    // `executeEdits(edits: { range: unknown }[])`, and `unknown` isn't assignable
    // to Monaco's IRange, so assigning the real editor to this ref never
    // typechecked — leaving a permanent error that masked every other one.
    const editorRef = useRef<Parameters<OnMount>[0] | null>(null)
    const monacoRef = useRef<Parameters<OnMount>[1] | null>(null)
    // A big script, .css or .json opens under a colour-only language id (see
    // isBigScript and monaco-setup), so its language worker never loads it.
    const bigScript = !!active?.big
    // Free the model of every file closed in all projects (see staleModels).
    // Measured: closing every tab left the renderer at 312MB, GC included.
    const openKey = openPaths(slots).join("\n")
    // Whether a model still fed the TS/JS worker at the last pass below.
    const scriptsLiveRef = useRef(false)
    // A pending worker stop (see below); a script model opening cancels it.
    const stopTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    useEffect(() => {
        const m = monacoRef.current
        if (!m) return
        const models = m.editor.getModels().map((model) => ({ model, uri: model.uri.toString() }))
        const current = editorRef.current?.getModel()?.uri.toString() ?? null
        const open = openKey ? openKey.split("\n") : []
        for (const s of staleModels(models, open, (p) => m.Uri.parse(p).toString(), current)) {
            s.model.dispose()
        }
        // Freeing the models does not free the TypeScript worker: Monaco 0.52
        // has no idle stop and keeps it until the window closes. Measured: the
        // renderer sat at 160 MB after closing one .ts (77 before any) and 232 MB
        // after six. Re-setting the defaults to themselves fires onDidChange, and
        // Monaco's only reaction to that is to terminate the worker; the next
        // .ts/.js open starts a new one. TS and JS are separate workers, so both.
        const langs = m.editor.getModels().filter((x) => !x.isDisposed()).map((x) => x.getLanguageId())
        const step = scriptWorkerStep(scriptsLiveRef.current, langs)
        scriptsLiveRef.current = step.live
        // The stop waits a minute: reopening a .ts right after closing the
        // last one respawned the worker, 516-834 ms to the first squiggle vs
        // 20-54 warm (perf-2027-01-02). The delay holds ~56 MB for 60 s.
        if (step.live && stopTimerRef.current) {
            clearTimeout(stopTimerRef.current)
            stopTimerRef.current = undefined
        }
        if (step.stop) {
            if (stopTimerRef.current) clearTimeout(stopTimerRef.current)
            stopTimerRef.current = setTimeout(() => {
                stopTimerRef.current = undefined
                const live = m.editor.getModels().some((x) => !x.isDisposed() && WORKER_LANGS.has(x.getLanguageId()))
                if (live) return
                for (const d of [m.languages.typescript.typescriptDefaults, m.languages.typescript.javascriptDefaults]) {
                    d.setCompilerOptions(d.getCompilerOptions())
                }
            }, SCRIPT_WORKER_IDLE_MS)
        }
    }, [openKey])
    const revealLineRef = useRef<number | null>(null)

    // Insert a snippet body at the editor's cursor/selection.
    const insertSnippet = (body: string): void => {
        const ed = editorRef.current
        if (!ed) return
        const sel = ed.getSelection()
        if (sel) ed.executeEdits("snippet", [{ range: sel, text: body }])
        ed.focus()
    }
    const revealPending = (): void => {
        const line = revealLineRef.current
        const ed = editorRef.current
        if (!line || !ed) return
        revealLineRef.current = null
        requestAnimationFrame(() => {
            ed.revealLineInCenter(line)
            ed.setPosition({ lineNumber: line, column: 1 })
            ed.focus()
        })
    }

    const open = async (entry: DirEntry): Promise<void> => {
        setError(null)
        if (files.some((f) => f.path === entry.path)) {
            setActivePath(entry.path)
            return
        }
        try {
            if (isImage(entry.name)) {
                const image = await window.api.fs.readDataUrl(entry.path)
                setFiles((prev) => [
                    ...prev,
                    { path: entry.path, name: entry.name, content: "", dirty: false, baseMtimeMs: 0, image }
                ])
            } else {
                const read = await window.api.fs.read(entry.path)
                const { text, bom } = splitBom(read.content)
                const mdHeld = isMarkdown(entry.name) && isLargeMarkdown(text.length)
                const big = bigAtRead(entry.name, false, text.length)
                setFiles((prev) => [
                    ...prev,
                    { path: entry.path, name: entry.name, content: text, dirty: false, baseMtimeMs: read.mtimeMs, bom, mdHeld, big }
                ])
            }
            setActivePath(entry.path)
        } catch (e) {
            setError(editorErrorText(e, entry.name))
        }
    }

    // Open a file by absolute path (+ optional line), handed in from search.
    const openPath = async (path: string, line?: number): Promise<void> => {
        revealLineRef.current = line ?? null
        const name = path.split(/[\\/]/).pop() ?? path
        await open({ path, name, isDir: false })
    }
    useEffect(() => {
        if (!pendingEditorOpen) return
        void openPath(pendingEditorOpen.path, pendingEditorOpen.line)
        clearPendingEditorOpen()
    }, [pendingEditorOpen])
    // Reveal a pending search line once the target model is active.
    useEffect(() => {
        revealPending()
    }, [activePath])
    // A failure is about the file it names. Once another tab is in front it
    // describes nothing on screen, so it goes rather than sitting over it.
    useEffect(() => {
        setError(null)
    }, [activePath, projectId])

    const updateContent = (path: string, value: string): void => {
        setFiles((prev) =>
            prev.map((f) => (f.path === path ? { ...f, content: value, dirty: true } : f))
        )
    }

    /**
     * Save, refusing to overwrite a file that changed underneath the buffer.
     *
     * `force` re-runs the write with no base version and is only reachable from
     * the Overwrite button in the conflict bar - the user has then been told what
     * they are discarding. Reload is the other way out; both are offered in the
     * same bar, because a save that can only fail makes the editor unusable the
     * moment a formatter touches the file.
     */
    /** Resolves whether the file is now saved (true also when nothing needed saving). */
    const save = async (path: string, force = false): Promise<boolean> => {
        const file = files.find((f) => f.path === path)
        if (!file) return false
        if (!file.dirty && !force) return true
        try {
            await window.api.fs.write(file.path, joinBom(file.content, file.bom), force ? 0 : file.baseMtimeMs)
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            if (msg.includes(CHANGED_ON_DISK)) {
                setConflict(path)
            } else {
                setError(editorSaveErrorText(e, file.name))
            }
            return false
        }
        setConflict(null)
        // A save that went through answers an earlier failure.
        setError(null)
        // Re-stat through a read so the next save is versioned against what we
        // just wrote, not against the version this buffer was opened at.
        let mtimeMs = 0
        try {
            mtimeMs = (await window.api.fs.read(file.path)).mtimeMs
        } catch {
            /* saved fine; a failed re-stat just means the next save is unversioned */
        }
        setFiles((prev) =>
            prev.map((f) => (f.path === path ? { ...f, dirty: false, baseMtimeMs: mtimeMs } : f))
        )
        setSavedTick((n) => n + 1)
        return true
    }

    /** Discard the buffer and reopen the file as it now is on disk. */
    const reloadFromDisk = async (path: string): Promise<void> => {
        try {
            const { content, mtimeMs } = await window.api.fs.read(path)
            const { text, bom } = splitBom(content)
            setFiles((prev) =>
                prev.map((f) =>
                    f.path === path
                        ? { ...f, content: text, bom, dirty: false, baseMtimeMs: mtimeMs, big: bigAtRead(f.name, !!f.image, text.length) }
                        : f
                )
            )
            setConflict(null)
        } catch (e) {
            setError(editorErrorText(e))
        }
    }

    /**
     * Close a tab - after asking, when it holds unsaved edits. The close button
     * and the tablist's Delete both come here, so neither can drop edits.
     */
    const closeFile = async (path: string): Promise<void> => {
        const file = files.find((f) => f.path === path)
        if (!file) return
        const ok = await settleDirtyClose(
            file.dirty,
            () =>
                choose({
                    title: `${shortFileName(file.name)} has unsaved changes`,
                    message: "Closing the tab without saving throws these edits away.",
                    confirmLabel: "Save and close",
                    altLabel: "Discard",
                    // Opened by Delete on the strip: the next reflexive Enter
                    // must not answer it.
                    deliberate: true
                }),
            () => save(path)
        )
        if (!ok) return
        setSlots((m) =>
            updateSlot(m, projectId, (slot) => {
                const next = slot.files.filter((f) => f.path !== path)
                return {
                    files: next,
                    activePath: slot.activePath === path ? next[next.length - 1]?.path ?? null : slot.activePath
                }
            })
        )
    }

    // The active tab scrolls into view when it changes or a tab opens or
    // closes: with many tabs the strip overflows, and the file you just opened
    // sat off its right edge. An arrowed-to tab is not active yet; focus()
    // brings its button in, which is the browser's doing, not this effect's.
    const tabsRef = useRef<HTMLDivElement>(null)
    useEffect(() => {
        tabsRef.current
            // The whole tab, not its role="tab" button: the dot and the close
            // sit outside the button, and "nearest" stopped short of them.
            ?.querySelector(".editor-tab.active")
            ?.scrollIntoView({ inline: "nearest", block: "nearest" })
    }, [activePath, files.length])

    // Which edges of the strip hide tabs. Its scrollbar is hidden, so the fade
    // at that edge (shared with the terminal strip) is the only cue it scrolls.
    const [tabsOver, setTabsOver] = useState({ left: false, right: false })
    const hasTabs = files.length > 0
    useEffect(() => {
        const strip = tabsRef.current
        if (!strip) return
        const measure = (): void => {
            const left = strip.scrollLeft > 1
            const right = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1
            setTabsOver((p) => (p.left === left && p.right === right ? p : { left, right }))
        }
        measure()
        strip.addEventListener("scroll", measure, { passive: true })
        const ro = new ResizeObserver(measure)
        ro.observe(strip)
        return () => {
            strip.removeEventListener("scroll", measure)
            ro.disconnect()
        }
    }, [hasTabs, files.length, activePath])

    // While the failure bar floats over the editor's foot, the editor gives up
    // that much height, so the last lines stay readable above it.
    const errorRef = useRef<HTMLDivElement>(null)
    const [errorH, setErrorH] = useState(0)
    useEffect(() => {
        const bar = errorRef.current
        if (!bar) return setErrorH(0)
        const ro = new ResizeObserver(() => setErrorH(bar.offsetHeight))
        ro.observe(bar)
        setErrorH(bar.offsetHeight)
        return () => ro.disconnect()
    }, [error])

    saveRef.current = () => {
        if (activePath) void save(activePath)
    }

    if (!activeProject) {
        return (
            <div className="empty-state">
                <p>No project selected.</p>
            </div>
        )
    }

    return (
        <div className="editor-panel">
            <div className="editor-tree">
                <div className="tree-root-label">{activeProject.name}</div>
                {/* A failed read says so: no markers must not read as a clean tree. */}
                {folderMissing ? (
                    <div className="tree-empty">Folder not found - use Locate&hellip; above.</div>
                ) : (
                    <>
                        {treeChanges.byKey === null && (
                            <div className="tree-git-note" data-tip={treeChanges.error}>
                                Couldn't read git status - change markers are off
                            </div>
                        )}
                        <FileTree
                            dir={activeProject.path}
                            projectPath={activeProject.path}
                            onOpen={open}
                            changes={treeChanges}
                        />
                    </>
                )}
            </div>
            <div
                className="editor-main"
                style={errorH ? ({ "--editor-error-h": `${errorH}px` } as React.CSSProperties) : undefined}
            >
                {/* The conflict bar's form, floated over the foot of the editor
                    so a failed open does not shove the tabs and Monaco down and
                    back up again: the file that failed was never shown, so the
                    one underneath is still the one being read. */}
                {error && (
                    <div ref={errorRef} className="notice-bar editor-error failed" role="alert">
                        <Icon name="alert" size={14} />
                        <span className="notice-bar-text">{error}</span>
                        <button
                            type="button"
                            className="notice-bar-action secondary"
                            aria-label="Dismiss"
                            data-tip="Dismiss"
                            onClick={() => setError(null)}
                        >
                            <Icon name="close" size={12} />
                        </button>
                    </div>
                )}
                {conflict && (
                    <div className="notice-bar" role="status">
                        <Icon name="restart" size={14} />
                        <span className="notice-bar-text">
                            <code>{conflict.split(/[\/]/).pop()}</code> changed on disk since you
                            opened it. Reloading discards your edits; overwriting discards theirs.
                        </span>
                        <button
                            type="button"
                            className="notice-bar-action"
                            onClick={() => void reloadFromDisk(conflict)}
                        >
                            Reload
                        </button>
                        <button
                            type="button"
                            className="notice-bar-action secondary"
                            onClick={() => void save(conflict, true)}
                        >
                            Overwrite
                        </button>
                    </div>
                )}
                {files.length > 0 && (
                    <div className="editor-tabs">
                        {/* A tablist with a roving tabindex, like the terminal
                            strip: one Tab stop, arrows between files, Delete
                            closes. The close is a real button with a name, out
                            of the Tab order. */}
                        <div
                            ref={tabsRef}
                            className={
                                "editor-tabs-scroll" +
                                (tabsOver.left ? " fade-left" : "") +
                                (tabsOver.right ? " fade-right" : "")
                            }
                            role="tablist"
                            aria-label="Open files"
                            // A vertical wheel scrolls the strip sideways, with
                            // its scrollbar hidden this is the mouse's way along.
                            onWheel={(e) => {
                                if (e.deltaY && !e.deltaX) e.currentTarget.scrollLeft += e.deltaY
                            }}
                            onKeyDown={(e) => {
                                const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button[role="tab"]')]
                                const move = stripKey(e.key, items.indexOf(e.target as HTMLElement), items.length)
                                if (!move) return
                                e.preventDefault()
                                if (move.kind === "focus") return focusRoving(items, move.index)
                                const path = items[move.index].dataset.path
                                if (path) void closeFile(path)
                            }}
                        >
                        {files.map((f) => (
                            <div
                                key={f.path}
                                className={"editor-tab" + (f.path === activePath ? " active" : "")}
                                onClick={() => setActivePath(f.path)}
                                data-tip={f.path}
                            >
                                <button
                                    type="button"
                                    role="tab"
                                    className="editor-tab-hit"
                                    aria-selected={f.path === activePath}
                                    tabIndex={f.path === activePath ? 0 : -1}
                                    data-path={f.path}
                                >
                                    <span className="editor-tab-name">{f.name}</span>
                                </button>
                                <span className="editor-tab-state">
                                    {f.dirty ? "●" : ""}
                                    <button
                                        type="button"
                                        className="tab-close"
                                        aria-label={`Close ${f.name}`}
                                        tabIndex={-1}
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            void closeFile(f.path)
                                        }}
                                    >
                                        <Icon name="close" size={11} />
                                    </button>
                                </span>
                            </div>
                        ))}
                        </div>
                        {bigScript && (
                            <span
                                className="md-stats"
                                data-tip="Scripts, CSS and JSON over 400 KB open with colours only: no error checking, hovers or completions. Loading them into their language checker held 70-210 MB."
                            >
                                Large file: colours only
                            </span>
                        )}
                        {active?.bom && (
                            <span
                                className="md-stats"
                                data-tip="This file starts with a UTF-8 byte-order mark. It is hidden while you edit and written back when you save."
                            >
                                UTF-8 BOM
                            </span>
                        )}
                        {md && (
                            <div className="md-controls">
                                {active?.mdHeld && (
                                    <span
                                        className="md-stats"
                                        data-tip="Markdown over 300 KB opens in Edit: drawing its preview held the window for up to 4 seconds. Split or Preview still shows it."
                                    >
                                        Large file: preview off
                                    </span>
                                )}
                                <span className="md-stats">
                                    {stats.words} words · {stats.minutes} min
                                </span>
                                <div className="md-modes" role="group" aria-label="Markdown view">
                                    {(["edit", "split", "preview"] as MdMode[]).map((m) => (
                                        <button
                                            type="button"
                                            key={m}
                                            className={mdView === m ? "active" : ""}
                                            aria-pressed={mdView === m}
                                            onClick={() => {
                                                // Picking a mode is the user's say-so: the
                                                // large file stops being held in Edit.
                                                const held = !!active?.mdHeld
                                                const next = pickMdMode(mdMode, held, m)
                                                setMdMode(next.mode)
                                                if (held && !next.held && active) {
                                                    const path = active.path
                                                    setFiles((prev) =>
                                                        prev.map((f) => (f.path === path ? { ...f, mdHeld: next.held } : f))
                                                    )
                                                }
                                            }}
                                        >
                                            {m[0].toUpperCase() + m.slice(1)}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        {snippets.length > 0 && active && !active.image && (
                            <select
                                className="editor-snippet"
                                value=""
                                data-tip="Insert a snippet at the cursor"
                                onChange={(e) => {
                                    const sn = snippets.find((x) => x.id === e.target.value)
                                    if (sn) insertSnippet(sn.body)
                                    e.currentTarget.value = ""
                                }}
                            >
                                <option value="">Snippet…</option>
                                {snippets.map((sn) => (
                                    <option key={sn.id} value={sn.id}>
                                        {sn.name}
                                    </option>
                                ))}
                            </select>
                        )}
                        {/* aria-disabled, not disabled: a disabled button gets
                            no hover or focus, so its reason could never be read.
                            Clicked while inert it answers with the fix - the
                            deck's launch popover - not with nothing. */}
                        <button
                            className="send-claude"
                            aria-label={sent ? "Sent to the agent" : "Send this file to the agent"}
                            aria-disabled={!active || !lastClaude || undefined}
                            onClick={() => {
                                if (!lastClaude) askLaunch()
                                else if (active) sendActiveToClaude()
                            }}
                            data-tip={
                                !lastClaude
                                    ? "No agent session yet - click to start one"
                                    : active
                                      ? "Send @path of this file to the last-focused agent session"
                                      : "Open a file to send its @path to the agent"
                            }
                        >
                            {sent ? "Sent ✓" : "→ Agent"}
                        </button>
                    </div>
                )}
                {active && active.image ? (
                    <div className="editor-host">
                        <div className="image-preview">
                            <img src={active.image} alt={active.name} />
                        </div>
                    </div>
                ) : active ? (
                    <div className={"editor-host" + (md ? " md-host mode-" + mdView : "")}>
                        {!(md && mdView === "preview") && (
                            <div className="editor-slot">
                                <Editor
                                    theme={monacoTheme}
                                    path={active.path}
                                    language={editorLanguage(active.name, bigScript)}
                                    value={active.content}
                                    onChange={(v) => updateContent(active.path, v ?? "")}
                                    onMount={(editor, monaco) => {
                                        editorRef.current = editor
                                        monacoRef.current = monaco
                                        editor.addCommand(
                                            monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
                                            () => saveRef.current()
                                        )
                                        revealPending()
                                    }}
                                    options={{
                                        fontFamily: '"Geist Mono Variable", "Cascadia Mono", Consolas, monospace',
                                        fontSize: editorSettings.fontSize,
                                        minimap: { enabled: editorSettings.minimap },
                                        wordWrap: editorSettings.wordWrap ? "on" : "off",
                                        // cursorBlinking + smoothScrolling: Monaco's
                                        // motion is JS, out of the CSS media query's reach.
                                        ...monacoMotion(reduceMotion),
                                        scrollBeyondLastLine: false,
                                        renderWhitespace: "none",
                                        tabSize: editorSettings.tabSize,
                                        automaticLayout: true,
                                        padding: { top: 10 },
                                        guides: { indentation: false }
                                    }}
                                />
                            </div>
                        )}
                        {showPreview && (
                            <div
                                className="md-preview"
                                dangerouslySetInnerHTML={{ __html: previewHtml }}
                            />
                        )}
                    </div>
                ) : folderMissing ? (
                    <div className="empty-state" />
                ) : (
                    <div className="empty-state">
                        <p className="muted">Select a file from the tree to edit it.</p>
                        <p className="muted small">
                            Ctrl+S saves. Changed files carry a letter in the tree (M modified, N new).
                        </p>
                    </div>
                )}
            </div>
        </div>
    )
}
