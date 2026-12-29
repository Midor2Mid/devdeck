import { useEffect, useState } from "react"
import { useSettings } from "../settings"
import { clampInt, liveDraftValue } from "../termSettings"

/**
 * A number field that can only ever commit a value inside [min, max].
 *
 * `onChange` straight into the store (what it replaced) saved every keystroke:
 * select-all + Backspace left "0", which blanked every terminal and was
 * written to settings.json (audit2 TERMINAL-4). Here the draft is the input's
 * own; a draft that is already in range applies as you type, anything else
 * waits for blur or Enter and is clamped then. Esc puts the stored value back.
 */
export function BoundedNumber({
    value,
    min,
    max,
    step,
    onCommit,
    ariaLabel,
    id
}: {
    value: number
    min: number
    max: number
    step?: number
    onCommit: (n: number) => void
    ariaLabel?: string
    /** For a visible `<label htmlFor>`; prefer it to ariaLabel when a label exists. */
    id?: string
}): JSX.Element {
    const [draft, setDraft] = useState<string | null>(null)
    const commit = (): void => {
        if (draft === null) return
        const n = clampInt(draft, min, max, value)
        if (n !== value) onCommit(n)
        setDraft(null)
    }
    return (
        <input
            id={id}
            type="number"
            min={min}
            max={max}
            step={step}
            aria-label={ariaLabel}
            value={draft ?? String(value)}
            onChange={(e) => {
                setDraft(e.target.value)
                const live = liveDraftValue(e.target.value, min, max)
                if (live !== null && live !== value) onCommit(live)
            }}
            onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === "Enter") commit()
                else if (e.key === "Escape" && draft !== null) {
                    // Only swallowed when there is a draft to drop; otherwise
                    // Esc still closes Settings.
                    e.stopPropagation()
                    setDraft(null)
                }
            }}
        />
    )
}

/**
 * Settings → Terminal → Git Bash (audit2 TERMINAL-3).
 *
 * Three facts, rendered three ways: a path typed here (checked by main, which
 * says why it cannot be used), else the bash.exe main found on this machine,
 * else "not found". The detected path is the placeholder, so an empty field
 * still shows what will launch.
 */
export function GitBashPathRow(): JSX.Element {
    const typed = useSettings((s) => s.terminal.gitBashPath)
    const detected = useSettings((s) => s.detectedGitBash)
    const setTerminal = useSettings((s) => s.setTerminal)
    const [draft, setDraft] = useState(typed)
    // undefined: not checked (or nothing typed); null: usable; string: why not.
    const [problem, setProblem] = useState<string | null | undefined>(undefined)

    useEffect(() => setDraft(typed), [typed])
    useEffect(() => {
        let on = true
        if (!typed.trim()) {
            setProblem(undefined)
            return
        }
        void window.api.shell
            .checkGitBash(typed)
            .then((why) => on && setProblem(why))
            .catch(() => on && setProblem("DevDeck couldn't check that path."))
        return () => {
            on = false
        }
    }, [typed])

    const hint = typed.trim()
        ? problem === undefined
            ? { text: "Checking…", warn: false }
            : problem === null
              ? { text: "Git Bash tabs start this bash.exe.", warn: false }
              : { text: `${problem} Git Bash tabs won't start until this is fixed.`, warn: true }
        : detected === undefined
          ? { text: "Looking for Git Bash…", warn: false }
          : detected === null
            ? {
                  text: "Git Bash wasn't found on this computer. Install Git for Windows, or enter the full path to its bash.exe.",
                  warn: true
              }
            : { text: `Found next to the git on your PATH. Leave empty to keep using it.`, warn: false }

    return (
        <>
            <div className="setting-row">
                <label htmlFor="git-bash-path">Git Bash path</label>
                <input
                    id="git-bash-path"
                    value={draft}
                    placeholder={detected ?? "C:\\Program Files\\Git\\bin\\bash.exe"}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => {
                        if (draft !== typed) setTerminal({ gitBashPath: draft.trim() })
                    }}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") (e.target as HTMLInputElement).blur()
                    }}
                />
            </div>
            <p className={"settings-hint" + (hint.warn ? " warn" : "")}>{hint.text}</p>
        </>
    )
}
