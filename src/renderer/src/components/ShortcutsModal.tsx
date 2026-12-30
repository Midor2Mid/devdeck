import { DECK_VIEWS } from "./ViewKeys"
import { shortcutGroups, descParts } from "../shortcuts"
import { Keys } from "./Keys"
import { Modal, ModalBoundary } from "./Modal"

// The list itself lives in ../shortcuts.ts, shared with Settings -> Shortcuts so
// the two references cannot drift apart again. The view-switch row is derived
// from DECK_VIEWS, so it can never claim a range the deck does not have.
const GROUPS = shortcutGroups(DECK_VIEWS.map((v) => v.name))

export function ShortcutsModal({ onClose }: { onClose: () => void }): JSX.Element {
    return (
        <ModalBoundary
            title="The keyboard shortcuts window hit an error"
            description="This window is a reference only, so nothing changed. Your terminals and agent sessions are still running."
            onClose={onClose}
        >
            <ShortcutsBody onClose={onClose} />
        </ModalBoundary>
    )
}

// Focus goes to the window, not to the terminal or search box behind it, which
// used to keep the typing. To the window itself rather than Close: a space
// would press that, and the rest of the line would land behind after all.
function ShortcutsBody({ onClose }: { onClose: () => void }): JSX.Element {
    return (
        <Modal onClose={onClose} className="shortcuts-modal" backdrop="switcher" initialFocus="dialog" labelledBy="shortcuts-modal-title">
            <div className="shortcuts-head">
                <h3 id="shortcuts-modal-title">Keyboard shortcuts</h3>
                <button className="btn-min" aria-label="Close" data-tip="Close (Esc)" onClick={onClose}>
                    ×
                </button>
            </div>
            <div className="shortcuts-grid">
                {GROUPS.map((g) => (
                    <div key={g.title} className="shortcuts-group">
                        <div className="shortcuts-group-title">{g.title}</div>
                        {g.items.map(([keys, desc]) => {
                            const { label, note } = descParts(desc)
                            return (
                                <div key={keys} className="shortcut-row">
                                    <span className="shortcut-desc">{label}</span>
                                    {/* One chip per key, separators outside the
                                        chips in --muted: a reference list should
                                        not make the eye parse punctuation as keys. */}
                                    <Keys keys={keys} />
                                    {/* The how, under the row and across its
                                        full width, not squeezed beside the chips. */}
                                    {note && <span className="shortcut-note muted small">{note}</span>}
                                </div>
                            )
                        })}
                    </div>
                ))}
            </div>
            {/* Scope, and nothing else. The tip that used to sit here named
                a second chord for the surface Ctrl+K already opens, three
                rows above - and named it "the command palette", which is
                half of what that surface is since the merge. Restating a
                binding under the list of bindings is the second source of
                truth this module was written to end; the fix is to say
                less, not to say it twice correctly. */}
            <p className="muted small shortcuts-foot">
                Terminal shortcuts apply in the Terminal view.
            </p>
        </Modal>
    )
}
