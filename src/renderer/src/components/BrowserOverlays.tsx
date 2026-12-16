import { useEffect, useRef, useState } from "react"
import { useStore } from "../store"
import { collectLeaves } from "../layout"
import {
    commandError,
    devServerState,
    overlayFocusTarget,
    waitCopy,
    type CodeText,
    type WaitPhase
} from "../browserView"

// The two screens that cover a failed main frame (UI spec §5, §6). Both are
// React overlays over the webview, never an injected page, and both paint an
// opaque ground so Chromium's own error page never shows through.

/**
 * Takes focus onto the overlay itself (never one of its controls) when focus
 * was on the page or nowhere; see `overlayFocusTarget` for why a control is
 * never the target. Someone typing in the address bar keeps their caret (§5.4).
 */
function useTakeFocus(target: React.RefObject<HTMLDivElement>): void {
    useEffect(() => {
        if (overlayFocusTarget(document.activeElement?.tagName) === "overlay") target.current?.focus()
        // Only on appearance: a re-render must not pull focus back.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
}

function Coded({ t }: { t: CodeText }): JSX.Element {
    return (
        <>
            {t.before}
            {t.code && <code>{t.code}</code>}
            {t.after}
        </>
    )
}

/** Stable empty list for a project with no tabs; a fresh [] would re-render forever. */
const NO_TABS: never[] = []

export function WaitOverlay(props: {
    projectId: string
    url: string
    phase: WaitPhase
    checking: boolean
    onRetry: () => void
    onStopWaiting: () => void
}): JSX.Element {
    const { projectId, url, phase, checking, onRetry, onStopWaiting } = props
    const saved = useStore((s) => s.browserState[projectId]?.devCommand)
    const recorded = useStore((s) => s.devServerTerm[projectId])
    const tabs = useStore((s) => s.tabsByProject[projectId]) ?? NO_TABS
    const devServerAlive = useStore((s) => s.devServerAlive)
    // Subscribed only to re-render when a pane gets its process.
    useStore((s) => s.spawnSeq)
    const startDevServer = useStore((s) => s.startDevServer)
    const setDevCommand = useStore((s) => s.setDevCommand)
    const jumpToTerm = useStore((s) => s.jumpToTerm)

    // undefined while main is reading package.json, null when it found nothing.
    const [detected, setDetected] = useState<{ pid: string; command: string | null } | null>(null)
    useEffect(() => {
        let live = true
        window.api.browser
            .devCommand(projectId)
            .then((r) => live && setDetected({ pid: projectId, command: r?.command ?? null }))
            // A failed read is "no script": the user is offered the fix, not the error.
            .catch(() => live && setDetected({ pid: projectId, command: null }))
        return () => {
            live = false
        }
    }, [projectId])
    const detectedCmd = detected && detected.pid === projectId ? detected.command : undefined

    // Pane liveness is a module map written from the pty stream, not React
    // state, so nothing re-renders when the dev server exits. Re-read it while
    // this screen is up; it is only up while nothing is being shown anyway.
    const [, setTick] = useState(0)
    useEffect(() => {
        const t = setInterval(() => setTick((n) => n + 1), 1000)
        return () => clearInterval(t)
    }, [])

    const command: string | null | undefined = saved ?? detectedCmd
    const aliveId = devServerAlive(projectId, command ?? undefined)
    const aliveCmd = useStore((s) => (aliveId ? s.termInit[aliveId] : undefined))
    const recordedExists = !!recorded && tabs.some((t) => collectLeaves(t.root).includes(recorded))
    const dev = devServerState({ command, aliveId, recordedExists })

    const [field, setField] = useState<{ from: "set" | "change"; value: string; error: string | null } | null>(
        null
    )
    const primaryRef = useRef<HTMLButtonElement>(null)
    const changeRef = useRef<HTMLButtonElement>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const restoreFocus = useRef<"primary" | "change" | null>(null)
    const rootRef = useRef<HTMLDivElement>(null)
    useTakeFocus(rootRef)

    useEffect(() => {
        if (field) return
        const which = restoreFocus.current
        restoreFocus.current = null
        if (which === "change") changeRef.current?.focus()
        else if (which === "primary") primaryRef.current?.focus()
    }, [field])

    // startDevServer answers null when it refused (an invalid command, or a
    // project that is not the active one); saying nothing would look like a
    // click that did not register.
    const [startFailed, setStartFailed] = useState(false)
    const start = (cmd: string): void => {
        setStartFailed(startDevServer(projectId, cmd) === null)
    }

    const onPrimary = (): void => {
        if (dev === "D0") return
        if (dev === "D3" && aliveId) return jumpToTerm(aliveId)
        if (dev === "D2") {
            setStartFailed(false)
            setField({ from: "set", value: "", error: null })
            return
        }
        if (typeof command === "string") start(command)
    }

    const openChange = (): void => {
        setStartFailed(false)
        setField({ from: "change", value: typeof command === "string" ? command : "", error: null })
    }

    const { title, body } = waitCopy(phase, url)
    const noteText: React.ReactNode = startFailed ? (
        "DevDeck couldn't start the dev server here. Check the command and try again."
    ) : dev === "D3" ? (
        <>
            <code>{aliveCmd || command}</code> is running in a terminal.
        </>
    ) : dev === "D4" ? (
        "The dev server terminal has exited. Its output is still in the terminal."
    ) : null
    const canChange = typeof command === "string" && !field

    // Clearing the field is allowed only where something takes its place.
    const emptyAllowed = field?.from === "change" && typeof detectedCmd === "string"
    const fieldEmpty = !field || field.value.trim() === ""
    const saveBlocked = fieldEmpty && !emptyAllowed
    const saveLabel = dev === "D3" ? "Save" : "Save and start"
    const fieldHint =
        dev === "D3"
            ? "Saved for this project. Used the next time the dev server starts."
            : fieldEmpty && typeof detectedCmd === "string"
              ? `Leave empty to use ${detectedCmd} from package.json.`
              : "Runs in a new terminal in this project's folder. Saved for this project."

    const cancel = (): void => {
        restoreFocus.current = field?.from === "change" ? "change" : "primary"
        setField(null)
    }

    const save = (): void => {
        if (!field || saveBlocked) return
        const error = commandError(field.value)
        if (error) {
            setField({ ...field, error })
            return
        }
        const trimmed = field.value.trim()
        // Blank clears the saved command, falling back to the detected one.
        setDevCommand(projectId, trimmed)
        // A running server is never restarted behind the user's back (D3 is Save only).
        if (dev !== "D3") {
            const cmd = trimmed || detectedCmd
            if (cmd) start(cmd)
        }
        restoreFocus.current = "primary"
        setField(null)
    }

    useEffect(() => {
        if (!field) return
        inputRef.current?.focus()
        inputRef.current?.select()
        // Once per opening; typing must not reselect.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [field?.from])

    return (
        <div className="browser-overlay">
            <div className="browser-wait" ref={rootRef} tabIndex={-1}>
                <div role="status" aria-live="polite">
                    <h2 className="browser-wait-title">
                        <Coded t={title} />
                    </h2>
                    <p className="browser-wait-body">
                        <Coded t={body} />
                    </p>
                </div>

                {field ? (
                    <div className="browser-wait-field">
                        <label className="browser-wait-label" htmlFor="browser-devcmd">
                            Dev server command
                        </label>
                        <input
                            ref={inputRef}
                            id="browser-devcmd"
                            className="browser-wait-input"
                            value={field.value}
                            maxLength={500}
                            placeholder="e.g. dotnet watch run"
                            spellCheck={false}
                            aria-invalid={field.error ? true : undefined}
                            aria-describedby={field.error ? "browser-devcmd-error" : "browser-devcmd-hint"}
                            onChange={(e) => setField({ ...field, value: e.target.value, error: null })}
                            onPaste={(e) => {
                                // A text input drops line breaks and maxLength cuts a long
                                // paste, so both are caught here, before either happens.
                                const text = e.clipboardData.getData("text")
                                const el = e.currentTarget
                                const next =
                                    el.value.slice(0, el.selectionStart ?? el.value.length) +
                                    text +
                                    el.value.slice(el.selectionEnd ?? el.value.length)
                                const error = commandError(text) ?? commandError(next)
                                if (error) {
                                    e.preventDefault()
                                    setField({ ...field, error })
                                }
                            }}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault()
                                    save()
                                } else if (e.key === "Escape") {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    cancel()
                                }
                            }}
                        />
                        {field.error ? (
                            <p className="browser-wait-hint browser-wait-error" id="browser-devcmd-error">
                                {field.error}
                            </p>
                        ) : (
                            <p className="browser-wait-hint" id="browser-devcmd-hint">
                                {fieldHint}
                            </p>
                        )}
                        <div className="browser-wait-actions">
                            {/* A disabled control never keeps the fill (spec §2.7). */}
                            <button
                                className={saveBlocked ? undefined : "accent"}
                                aria-disabled={saveBlocked || undefined}
                                data-tip={saveBlocked ? "Type a command first" : undefined}
                                onClick={save}
                            >
                                {saveLabel}
                            </button>
                            <button onClick={cancel}>Cancel</button>
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="browser-wait-actions">
                            <PrimaryButton dev={dev} command={command} btnRef={primaryRef} onClick={onPrimary} />
                            <button
                                aria-label="Retry now"
                                aria-disabled={checking || undefined}
                                data-tip="Load this address again now"
                                onClick={() => !checking && onRetry()}
                            >
                                {checking ? "Checking…" : "Retry now"}
                            </button>
                            {phase === "waiting" && (
                                <button
                                    className="browser-wait-quiet"
                                    aria-label="Stop waiting"
                                    data-tip="Stop checking this address"
                                    onClick={onStopWaiting}
                                >
                                    Stop waiting
                                </button>
                            )}
                        </div>
                        {(phase === "waiting" || canChange) && (
                            <div className="browser-wait-meta">
                                {phase === "waiting" && <span>Checks every 1.5 seconds for up to 10 minutes</span>}
                                {phase === "waiting" && canChange && <span aria-hidden="true">·</span>}
                                {canChange && (
                                    <button
                                        ref={changeRef}
                                        className="browser-wait-quiet browser-wait-change"
                                        aria-label="Change dev server command"
                                        onClick={openChange}
                                    >
                                        Change command
                                    </button>
                                )}
                            </div>
                        )}
                    </>
                )}

                {/* Only the sentence is live; the D4 button sits after it, outside the region. */}
                <div className={"browser-wait-note" + (noteText ? "" : " is-empty")}>
                    <span role="status" aria-live="polite">
                        {noteText}
                    </span>
                    {dev === "D4" && (
                        <>
                            {" "}
                            <button
                                className="browser-wait-quiet browser-wait-change"
                                aria-label="Show dev server terminal"
                                data-tip="Switches to the Terminal view"
                                onClick={() => recorded && jumpToTerm(recorded)}
                            >
                                Show terminal
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    )
}

function PrimaryButton(props: {
    dev: ReturnType<typeof devServerState>
    command: string | null | undefined
    btnRef: React.RefObject<HTMLButtonElement>
    onClick: () => void
}): JSX.Element {
    const { dev, command, btnRef, onClick } = props
    if (dev === "D0")
        return (
            <button
                ref={btnRef}
                aria-label="Start dev server"
                aria-disabled
                data-tip="Looking for a dev script in package.json…"
                onClick={onClick}
            >
                Start dev server
            </button>
        )
    if (dev === "D2")
        return (
            <button
                ref={btnRef}
                className="accent"
                aria-label="Set dev server command"
                data-tip="Choose the command that starts this project's dev server"
                onClick={onClick}
            >
                Set dev server command…
            </button>
        )
    if (dev === "D3")
        return (
            <button
                ref={btnRef}
                aria-label="Show dev server terminal"
                data-tip="Switches to the Terminal view"
                onClick={onClick}
            >
                Show dev server terminal
            </button>
        )
    return (
        <button
            ref={btnRef}
            className="accent"
            aria-label="Start dev server"
            data-tip={`Runs ${command} in a new terminal in this project. The browser stays here.`}
            onClick={onClick}
        >
            Start dev server · <code className="browser-wait-cmd">{command}</code>
        </button>
    )
}

export function ErrorOverlay(props: {
    url: string
    label: string
    checking: boolean
    onRetry: () => void
}): JSX.Element {
    const { url, label, checking, onRetry } = props
    const retryRef = useRef<HTMLButtonElement>(null)
    const rootRef = useRef<HTMLDivElement>(null)
    useTakeFocus(rootRef)
    return (
        <div className="browser-overlay">
            <div className="browser-wait" ref={rootRef} tabIndex={-1}>
                <div role="status" aria-live="polite">
                    <h2 className="browser-wait-title">
                        This page couldn't load (<code>{label}</code>)
                    </h2>
                    <code className="browser-wait-url">{url}</code>
                </div>
                <div className="browser-wait-actions">
                    {/* Plain, not a fill: a site that is down is not the user's move. */}
                    <button
                        ref={retryRef}
                        aria-label="Retry"
                        aria-disabled={checking || undefined}
                        data-tip="Load this address again"
                        onClick={() => !checking && onRetry()}
                    >
                        {checking ? "Checking…" : "Retry"}
                    </button>
                </div>
            </div>
        </div>
    )
}
