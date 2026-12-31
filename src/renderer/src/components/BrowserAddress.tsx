import { useMemo, useRef, useState } from "react"
import { Icon } from "./Icon"
import { resolveInput, BLOCKED_REASON } from "../../../shared/browserInput"
import { pointerStep, type PointerAt } from "../hoverSelect"
import { addressEscape, addressView, suggestionRows } from "../browserView"

// The address field (UI spec §2.3, §3, §8): indicator, combobox with recent
// suggestions, and the blocked-input message.

/**
 * Select the field's text on the next frame, once it shows the full URL.
 * Only if it still has focus: select() focuses the input in Chromium, and a
 * late one would pull focus back into a field the user just left.
 */
export function selectIfFocused(el: HTMLInputElement): void {
    requestAnimationFrame(() => {
        if (document.activeElement === el) el.select()
    })
}

export function BrowserAddress(props: {
    /** A draft typed in one project never follows into another. */
    projectId: string
    inputRef: React.RefObject<HTMLInputElement>
    pageUrl: string
    /** A load you asked for that has not committed: shown, muted, in place of the page's address. */
    pendingUrl: string | null
    overlayUp: boolean
    recents: readonly string[]
    /** Main refused a non-web page the page itself tried to open. */
    pageBlocked: boolean
    /** Dismiss the page-blocked note: the user typed in the field or pressed Escape. */
    onClearPageBlocked: () => void
    onNavigate: (url: string) => void
}): JSX.Element {
    const { projectId, inputRef, pageUrl, pendingUrl, overlayUp, recents, pageBlocked, onClearPageBlocked, onNavigate } = props
    // `draft` is what the user typed since focus, null when not editing.
    const [draft, setDraft] = useState<string | null>(null)
    const [focused, setFocused] = useState(false)
    const [listOpen, setListOpen] = useState(false)
    const [sel, setSel] = useState(-1)
    const [inputBlocked, setInputBlocked] = useState(false)
    const selectOnMouseUp = useRef(false)
    // Hover selects only on a real pointer move (hoverSelect.ts): a list opening
    // under a resting mouse must not steal the keyboard's selection.
    const pointerAt = useRef<PointerAt | null>(null)

    // A project switch drops the draft. Reset here rather than by remounting
    // (key={projectId}): a remount lost focus if the field had it.
    const [draftFor, setDraftFor] = useState(projectId)
    if (draftFor !== projectId) {
        setDraftFor(projectId)
        setDraft(null)
        setListOpen(false)
        setSel(-1)
        setInputBlocked(false)
    }

    const rows = useMemo(() => (draft ? suggestionRows(recents, draft) : []), [recents, draft])
    const blocked: null | "input" | "page" = inputBlocked ? "input" : pageBlocked ? "page" : null
    const listVisible = listOpen && focused && rows.length > 0 && !blocked
    const { text, indicator, pending } = addressView({ pageUrl, draft, focused, overlayUp, pendingUrl })
    const secure = pageUrl.toLowerCase().startsWith("https:")

    const go = (url: string): void => {
        setDraft(null)
        setListOpen(false)
        setSel(-1)
        setInputBlocked(false)
        onNavigate(url)
    }

    const submit = (): void => {
        if (listVisible && sel >= 0 && rows[sel]) return go(rows[sel].url)
        const r = resolveInput(text)
        if (!r) return
        if (r.kind === "blocked") {
            setListOpen(false)
            setInputBlocked(true)
            return
        }
        go(r.url)
    }

    const onKey = (e: React.KeyboardEvent<HTMLInputElement>): void => {
        if (e.key === "Enter") {
            e.preventDefault()
            submit()
        } else if (e.key === "ArrowDown") {
            if (listVisible) {
                e.preventDefault()
                setSel((i) => Math.min(i + 1, rows.length - 1))
            } else if (draft && rows.length) {
                e.preventDefault()
                setListOpen(true)
                setSel(-1)
            }
        } else if (e.key === "ArrowUp") {
            if (listVisible) {
                e.preventDefault()
                setSel((i) => (i <= 0 ? -1 : i - 1))
            }
        } else if (e.key === "Escape") {
            e.preventDefault()
            const act = addressEscape({ listVisible, blocked })
            if (act === "close-list") setListOpen(false)
            else if (act === "clear-blocked") {
                setInputBlocked(false)
                onClearPageBlocked()
            } else {
                setDraft(null)
                selectIfFocused(e.currentTarget)
            }
        } else if (e.key === "Tab") {
            setListOpen(false)
        }
    }

    return (
        <div className="browser-address">
            {indicator === "local" && (
                <span className="browser-sec" data-tip={`Local address, opened over ${secure ? "https" : "http"}`}>
                    Local
                </span>
            )}
            {indicator === "secure" && (
                <span className="browser-sec" role="img" aria-label="Loaded over https" data-tip="Loaded over https">
                    <Icon name="lock" size={12} />
                </span>
            )}
            {indicator === "insecure" && (
                <span className="browser-sec" data-tip="This page is not using https">
                    Not secure
                </span>
            )}
            <input
                ref={inputRef}
                className={"browser-url" + (pending ? " pending" : "")}
                aria-label="Address"
                role="combobox"
                aria-expanded={listVisible}
                aria-controls="browser-suggest"
                aria-autocomplete="list"
                aria-activedescendant={listVisible && sel >= 0 ? `browser-suggest-${sel}` : undefined}
                aria-invalid={blocked ? true : undefined}
                aria-describedby={blocked ? "browser-addr-msg" : undefined}
                spellCheck={false}
                value={text}
                placeholder="Search or enter an address"
                onChange={(e) => {
                    const v = e.target.value
                    setDraft(v)
                    setInputBlocked(false)
                    if (pageBlocked) onClearPageBlocked()
                    pointerAt.current = null
                    setSel(-1)
                    setListOpen(v.trim() !== "")
                }}
                onKeyDown={onKey}
                onMouseDown={() => {
                    // The first click selects all, as Ctrl+L does; later clicks place the caret.
                    if (document.activeElement !== inputRef.current) selectOnMouseUp.current = true
                }}
                onMouseUp={(e) => {
                    if (!selectOnMouseUp.current) return
                    selectOnMouseUp.current = false
                    e.preventDefault()
                    e.currentTarget.select()
                }}
                onFocus={(e) => {
                    setFocused(true)
                    selectIfFocused(e.currentTarget)
                }}
                onBlur={() => {
                    setFocused(false)
                    setDraft(null)
                    setListOpen(false)
                    setSel(-1)
                    setInputBlocked(false)
                }}
            />
            {listVisible && (
                <div className="browser-suggest" id="browser-suggest" role="listbox" aria-label="Recent addresses">
                    {rows.map((r, i) => (
                        <div
                            key={r.url}
                            id={`browser-suggest-${i}`}
                            role="option"
                            aria-selected={i === sel}
                            className={"browser-suggest-item" + (i === sel ? " sel" : "")}
                            onMouseMove={(e) => {
                                const step = pointerStep(pointerAt.current, { x: e.clientX, y: e.clientY })
                                pointerAt.current = step.at
                                if (step.moved) setSel(i)
                            }}
                            onMouseDown={(e) => {
                                // Keep focus in the field until navigation.
                                e.preventDefault()
                                go(r.url)
                            }}
                        >
                            <span className="browser-suggest-url">
                                {r.match ? (
                                    <>
                                        {r.display.slice(0, r.match[0])}
                                        <mark>{r.display.slice(r.match[0], r.match[1])}</mark>
                                        {r.display.slice(r.match[1])}
                                    </>
                                ) : (
                                    r.display
                                )}
                            </span>
                            {r.local && <span className="browser-suggest-local">Local</span>}
                        </div>
                    ))}
                </div>
            )}
            {blocked && (
                <div className="browser-addr-msg" id="browser-addr-msg" role="alert">
                    {blocked === "page"
                        ? `A link on this page tried to open a non-web address. ${BLOCKED_REASON}`
                        : BLOCKED_REASON}
                </div>
            )}
        </div>
    )
}
