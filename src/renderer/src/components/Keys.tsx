import { keyParts } from "../shortcuts"

/**
 * A binding as key chips: one `<kbd>` per key, joined by a `--muted` "+" that
 * is not itself a chip. The F1 window and Settings -> Shortcuts both draw a
 * binding with this, so the same table cannot be set two ways again: Settings
 * used to put the whole "Ctrl + Shift + P" in one chip, the defect F1 had
 * already fixed (ux 2027-01-05 #7).
 */
export function Keys({ keys }: { keys: string }): JSX.Element {
    return (
        <span className="shortcut-keys">
            {keyParts(keys).map((k, i) => (
                <span key={i} className="shortcut-key">
                    {i > 0 && (
                        <span className="shortcut-plus" aria-hidden="true">
                            +
                        </span>
                    )}
                    <kbd>{k}</kbd>
                </span>
            ))}
        </span>
    )
}
