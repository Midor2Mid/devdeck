import { useEffect, useRef } from "react"
import { create } from "zustand"
import { GLOSSARY } from "../glossary"
import { ModalBoundary } from "./Modal"
import { useLayer, useLayerEscape } from "./usePopover"

/**
 * Open state for the glossary, kept out of the main store (like contextmenu.ts):
 * it is a reference window with no other state, opened from the More menu, the
 * palette, the native Help menu and Shift+F1.
 */
export const useGlossary = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
    open: false,
    setOpen: (open) => set({ open })
}))

/** Mounted once in App; renders the glossary window while it is open. */
export function GlossaryLayer(): JSX.Element | null {
    const open = useGlossary((s) => s.open)
    const setOpen = useGlossary((s) => s.setOpen)
    if (!open) return null
    const onClose = (): void => setOpen(false)
    return (
        <ModalBoundary
            title="The glossary window hit an error"
            description="This window is a reference only, so nothing changed. Your terminals and agent sessions are still running."
            onClose={onClose}
        >
            <GlossaryBody onClose={onClose} />
        </ModalBoundary>
    )
}

// Same frame as the keyboard-shortcuts window: the two are the app's whole
// built-in help, and they should read as a pair.
function GlossaryBody({ onClose }: { onClose: () => void }): JSX.Element {
    const layerRef = useRef<HTMLDivElement>(null)
    const layer = useLayer(true, layerRef)
    useLayerEscape(layer, true, onClose)

    // The Close button takes focus, so hand it back on the way out: to the
    // palette or terminal it came from, unless something else has it by then.
    const before = useRef(document.activeElement)
    useEffect(() => {
        const from = before.current
        return () => {
            const lost = !document.activeElement || document.activeElement === document.body
            if (lost && from instanceof HTMLElement && from.isConnected) from.focus()
        }
    }, [])

    return (
        <div className="switcher-backdrop" onMouseDown={onClose}>
            <div
                ref={layerRef}
                className="shortcuts-modal"
                role="dialog"
                aria-label="What DevDeck's words mean"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="shortcuts-head">
                    <h3>What the words mean</h3>
                    {/* Focus moves into the window, so the next keys do not go
                        to a terminal behind it. */}
                    <button onClick={onClose} autoFocus>
                        Close
                    </button>
                </div>
                <dl className="glossary-list">
                    {GLOSSARY.map((t) => (
                        <div key={t.id} className="glossary-row">
                            <dt>{t.word}</dt>
                            <dd>{t.means}</dd>
                        </div>
                    ))}
                </dl>
                <p className="muted small shortcuts-foot">
                    Shift+F1 opens this list from anywhere.
                </p>
            </div>
        </div>
    )
}
