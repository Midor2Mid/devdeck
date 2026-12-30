import { create } from "zustand"
import { GLOSSARY } from "../glossary"
import { Modal, ModalBoundary } from "./Modal"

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
// built-in help, and they should read as a pair. Focus goes to the window, not to Close:
// a space typed out of habit would press that.
function GlossaryBody({ onClose }: { onClose: () => void }): JSX.Element {
    return (
        <Modal onClose={onClose} className="shortcuts-modal" backdrop="switcher" initialFocus="dialog" labelledBy="glossary-title">
            <div className="shortcuts-head">
                <h3 id="glossary-title">What the words mean</h3>
                <button onClick={onClose}>Close</button>
            </div>
            <dl className="glossary-list">
                {GLOSSARY.map((t) => (
                    <div key={t.id} className="glossary-row">
                        <dt>{t.word}</dt>
                        <dd>{t.means}</dd>
                    </div>
                ))}
            </dl>
            <p className="muted small shortcuts-foot">Shift+F1 opens this list from anywhere.</p>
        </Modal>
    )
}
