/**
 * Whether the user's last input was the pointer or the keyboard. Modal reads it
 * to decide whether opening should put a focus ring on the first control: for a
 * keyboard user it should, for a mouse user it is the accent spent where nobody
 * is acting. Installed at startup (main.tsx), in capture so nothing can hide an
 * event from them.
 */
export type InputKind = "pointer" | "keyboard"

let last: InputKind = "keyboard"
let installed = false

export function installInputModality(): void {
    if (installed || typeof window === "undefined") return
    installed = true
    window.addEventListener("pointerdown", () => (last = "pointer"), true)
    window.addEventListener("keydown", () => (last = "keyboard"), true)
}

export function lastInput(): InputKind {
    installInputModality()
    return last
}
