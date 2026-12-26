import { useEffect, useState, useRef } from "react"
import { useLayer } from "./usePopover"
import { layerBelow } from "../overlayStack"
import { usePrompt } from "../prompt"

// Renders the active text-prompt request (if any). Mount once in App.
// Mirrors ConfirmDialog and reuses its modal classes.
export function PromptDialog(): JSX.Element | null {
    const current = usePrompt((s) => s.current)
    const answer = usePrompt((s) => s.answer)
    const layerRef = useRef<HTMLDivElement>(null)
    const layer = useLayer(!!current, layerRef)

    // Focus goes back to whatever asked: the Diff window's discard button, a
    // tab's close. Without this it fell to <body>, where no Escape reaches the
    // window underneath. The opener is read while rendering a new request -
    // `autoFocus` moves focus into the dialog during commit, before any effect
    // could see where it was. If the opener is gone or disabled by then, focus
    // goes to the window underneath instead.
    const opener = useRef<{ req: unknown; el: HTMLElement | null }>({ req: null, el: null })
    if (current && opener.current.req !== current) {
        opener.current = { req: current, el: document.activeElement as HTMLElement | null }
    }
    useEffect(() => {
        if (!current) return
        const el = opener.current.el
        const below = layerBelow(layer.current ?? 0)
        return () => {
            if (el?.isConnected) el.focus()
            if (document.activeElement !== el && below instanceof HTMLElement) below.focus()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [current])
    const [value, setValue] = useState("")

    // Seed the input whenever a new prompt opens.
    useEffect(() => {
        setValue(current?.initialValue ?? "")
    }, [current])

    useEffect(() => {
        if (!current) return
        const h = (e: KeyboardEvent): void => {
            if (e.key === "Escape") answer(null)
        }
        window.addEventListener("keydown", h)
        return () => window.removeEventListener("keydown", h)
    }, [current, answer])

    if (!current) return null

    const submit = (): void => answer(value.trim())

    return (
        <div className="switcher-backdrop" onMouseDown={() => answer(null)}>
            <div ref={layerRef} role="dialog" aria-modal="true" className="confirm-dialog" onMouseDown={(e) => e.stopPropagation()}>
                {current.title && <div className="confirm-title">{current.title}</div>}
                {current.message && <div className="confirm-message">{current.message}</div>}
                <input
                    className="prompt-input"
                    autoFocus
                    value={value}
                    placeholder={current.placeholder}
                    onChange={(e) => setValue(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") submit()
                    }}
                />
                <div className="confirm-actions">
                    <button onClick={() => answer(null)}>Cancel</button>
                    <button className="accent" onClick={submit}>
                        {current.confirmLabel ?? "OK"}
                    </button>
                </div>
            </div>
        </div>
    )
}
