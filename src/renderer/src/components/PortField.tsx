import { useState } from "react"
import { PORT_MAX, PORT_MIN, parsePort } from "../../../shared/ports"

/**
 * A listening-port field that only ever commits a usable port.
 *
 * Both port fields used to write every keystroke: Remote saved 99999 as valid
 * and an emptied field as 0, and MCP snapped an empty field back to 8787 so it
 * could not be retyped - and each keystroke restarted a running server on a
 * different port. Here the draft is the field's own and nothing is committed
 * until blur or Enter. A draft that is not a port is refused in words and the
 * stored port kept, rather than clamped to a port nobody typed. Esc restores.
 */
export function PortField({
    id,
    value,
    onCommit
}: {
    id?: string
    value: number
    onCommit: (port: number) => void
}): JSX.Element {
    const [draft, setDraft] = useState<string | null>(null)
    // The text last refused, so the hint can say what was not accepted.
    const [refused, setRefused] = useState<string | null>(null)
    const commit = (): void => {
        if (draft === null) return
        const n = parsePort(draft)
        if (n === null) setRefused(draft.trim())
        else {
            setRefused(null)
            if (n !== value) onCommit(n)
        }
        setDraft(null)
    }
    const hintId = id ? `${id}-hint` : undefined
    return (
        <div className="port-field">
            <input
                id={id}
                type="text"
                inputMode="numeric"
                aria-describedby={hintId}
                aria-invalid={refused !== null || undefined}
                value={draft ?? String(value)}
                onChange={(e) => {
                    setDraft(e.target.value)
                    // The refusal was about the text now being replaced.
                    setRefused(null)
                }}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === "Enter") commit()
                }}
                // Capture, as the idle field in SettingsModal does: Modal's
                // Escape is a native listener on a DOM ancestor and runs
                // before React's bubble dispatch, so a bubble handler here
                // closed Settings on top of the draft. Only swallowed when
                // there is a draft to drop; otherwise Esc still closes.
                onKeyDownCapture={(e) => {
                    if (e.key === "Escape" && draft !== null) {
                        e.stopPropagation()
                        setDraft(null)
                        setRefused(null)
                    }
                }}
            />
            <span id={hintId} className={"port-hint" + (refused !== null ? " warn" : "")} aria-live="polite">
                {refused !== null
                    ? `${refused ? `"${refused}"` : "An empty field"} isn't a port DevDeck can use. Kept ${value}; use ${PORT_MIN}-${PORT_MAX}.`
                    : `${PORT_MIN}-${PORT_MAX}. Takes effect when you leave the field or press Enter.`}
            </span>
        </div>
    )
}
