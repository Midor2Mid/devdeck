import { describe, it, expect } from "vitest"
import { THEMES, contrast } from "../src/renderer/src/themes"

// Every text ink must clear 4.5:1 on --bg-2, the surface most rows sit on.
// A theme that does not declare an -ink uses the fill hue, so that is what
// gets measured for it.
const INKS = [
    ["--muted", "--muted"],
    ["--faint", "--faint"],
    ["--ok-ink", "--ok"],
    ["--clay-ink", "--clay"],
    ["--danger-ink", "--danger"]
] as const

describe("text inks clear 4.5:1 on --bg-2 in every theme", () => {
    for (const theme of Object.values(THEMES)) {
        for (const [ink, fallback] of INKS) {
            it(`${theme.id} ${ink}`, () => {
                const color = theme.vars[ink] ?? theme.vars[fallback]
                expect(contrast(color, theme.vars["--bg-2"])).toBeGreaterThanOrEqual(4.5)
            })
        }
    }
})
