import { Fragment, useEffect, useState } from "react"
import type { InstalledFonts } from "../../../shared/fontNames"
import { fontNote, type FamilyEntry } from "../fontPresence"

const NOTE_DEBOUNCE_MS = 300

/** A list of font names, each a value in mono. */
function Names({ names }: { names: string[] }): JSX.Element {
    return (
        <>
            {names.map((n, i) => (
                <Fragment key={n + i}>
                    {i > 0 && ", "}
                    <code>{n}</code>
                </Fragment>
            ))}
        </>
    )
}

/** What will draw, in words: a named font, or a generic family said plainly. */
function Uses({ entry }: { entry: FamilyEntry }): JSX.Element {
    if (!entry.generic) return <code>{entry.name}</code>
    if (entry.name.toLowerCase() === "monospace") return <>the system monospace font</>
    return (
        <>
            the generic <code>{entry.name}</code> family
        </>
    )
}

/**
 * One line under Settings > Terminal > Font family: which of the typed fonts
 * Windows has, and what the terminal draws with when one is missing.
 *
 * A missing font is a fact, not a warning - nothing has failed, the terminal
 * is drawing another font - so the line stays the plain `--faint` hint, and a
 * missing font is still saved (DESIGN.md, Command presence: a marker is not a
 * gate). Before main has answered there is no line at all: "not asked yet" is
 * not "couldn't check", and a guess here would be the first kind of lie.
 */
export function FontFamilyNote({ value }: { value: string }): JSX.Element | null {
    const [installed, setInstalled] = useState<InstalledFonts | undefined>(undefined)
    useEffect(() => {
        let live = true
        window.api.shell
            .fonts()
            .then((r) => live && setInstalled(r))
            .catch(() => live && setInstalled({ state: "unknown", reason: "unreadable" }))
        return () => {
            live = false
        }
    }, [])
    // The note follows the field after a pause in typing, not per keystroke:
    // mid-word "Fira C" is not a font anyone meant, and a line that rewrites
    // itself on every key reads as an alarm. The first value shows at once.
    const [settled, setSettled] = useState(value)
    useEffect(() => {
        const t = setTimeout(() => setSettled(value), NOTE_DEBOUNCE_MS)
        return () => clearTimeout(t)
    }, [value])
    if (installed === undefined) return null
    const note = fontNote(settled, installed)
    if (!note) return null
    let body: JSX.Element
    switch (note.kind) {
        case "unknown":
            // Say why: off Windows there is nothing to read; on Windows the
            // read failed. Either way nothing is claimed about the fonts.
            body =
                note.reason === "platform" ? (
                    <>DevDeck can only check installed fonts on Windows.</>
                ) : (
                    <>Couldn&apos;t read the Windows font list, so these fonts weren&apos;t checked.</>
                )
            break
        case "generic-only":
            body = (
                <>
                    <code>{note.generic}</code> is a generic family, so there is nothing to check.
                </>
            )
            break
        case "all-installed":
            body = (
                <>
                    {note.count > 1 ? "All installed." : "Installed."} Terminals use <Uses entry={note.uses} />
                    {/* A generic typed first draws before any installed name. */}
                    {note.uses.generic ? ", which comes first in the list" : ""}.
                </>
            )
            break
        case "missing":
            if (!note.uses)
                body =
                    note.missing.length === 1 ? (
                        <>
                            <code>{note.missing[0]}</code> isn&apos;t installed. Terminals fall back to the default font.
                        </>
                    ) : (
                        <>None of these fonts are installed. Terminals fall back to the default font.</>
                    )
            else if (!note.fallsBack)
                // The first entry draws; what is missing is only further down.
                body = (
                    <>
                        Terminals use <Uses entry={note.uses} />. Not installed: <Names names={note.missing} />.
                    </>
                )
            else
                body = (
                    <>
                        {note.missing.length === 1 ? (
                            <>
                                <code>{note.missing[0]}</code> isn&apos;t installed.
                            </>
                        ) : (
                            <>
                                Not installed: <Names names={note.missing} />.
                            </>
                        )}{" "}
                        Terminals fall back to <Uses entry={note.uses} />
                        {note.uses.generic ? "" : ", the next installed font in the list"}.
                    </>
                )
            break
    }
    return <p className="settings-hint">{body}</p>
}
