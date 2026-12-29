import { describe, it, expect } from "vitest"
import { CLIENT_HTML } from "../src/main/remoteClient"

// UX pass 4 (ux-2026-12-31 items 1, 9, 10). The page is one inline string with
// no DOM in this test env, so these pin the shape of each fix; the behaviour
// was checked by loading the page in a browser over CDP.

describe("phone client: offline is shown as offline", () => {
    it("toggles body.offline from the socket's open and close", () => {
        expect(CLIENT_HTML).toMatch(/ws\.onopen[\s\S]{0,120}setOffline\(false\)/)
        expect(CLIENT_HTML).toMatch(/ws\.onclose[\s\S]{0,700}setOffline\(true\)/)
        expect(CLIENT_HTML).toContain("document.body.classList.toggle('offline',on)")
    })

    it("dims the list under a line that says how old it is", () => {
        expect(CLIENT_HTML).toMatch(/body\.offline #list \.sess\{opacity:\.55\}/)
        expect(CLIENT_HTML).toContain("Not connected. This list is from ")
        expect(CLIENT_HTML).toMatch(/lastListAt=Date\.now\(\)/)
    })

    it("puts a strip above the decision card and disables the answers", () => {
        const strip = CLIENT_HTML.indexOf('<div id="offline"')
        expect(strip).toBeGreaterThan(-1)
        expect(strip).toBeLessThan(CLIENT_HTML.indexOf('<div id="decision"'))
        expect(CLIENT_HTML).toContain("Answers can't be sent until it reconnects.")
        expect(CLIENT_HTML).toMatch(/submitting\|\|offline\?' disabled'/)
        // The header word gives way to the strip in the terminal view.
        expect(CLIENT_HTML).toMatch(/body\.offline\.v-term #status\{display:none\}/)
        expect(CLIENT_HTML).toMatch(/#status\{[^}]*min-width:9ch/)
    })
})

describe("phone client: an empty list says which empty it is", () => {
    it("re-renders the list on the way back from a terminal", () => {
        expect(CLIENT_HTML).toMatch(/if\(v==='list'\)\{ titleEl.textContent='DevDeck'; renderList\(\); \}/)
    })

    it("does not claim 'No projects yet' before the project list arrived", () => {
        expect(CLIENT_HTML).toMatch(/gotProjects=true/)
        expect(CLIENT_HTML).toMatch(/!gotProjects\?'<div class="empty">Loading sessions…<\/div>'/)
        expect(CLIENT_HTML).toContain("Not connected yet - retrying.")
        // Rendered once at load, so the first frame is not a blank list.
        expect(CLIENT_HTML).toMatch(/renderList\(\);\s*connect\(\);\s*<\/script>/)
    })
})

describe("phone client: accessibility", () => {
    it("allows pinch zoom", () => {
        expect(CLIENT_HTML).not.toMatch(/user-scalable=no|maximum-scale=1/)
    })

    it("renders session rows as buttons", () => {
        expect(CLIENT_HTML).toContain(`'<button type="button" class="sess" data-id="'`)
        expect(CLIENT_HTML).not.toContain(`'<div class="sess`)
    })

    it("names every icon-only control", () => {
        for (const label of [
            "Back", "Smaller text", "Larger text", "Tab", "Ctrl+C", "Up", "Down",
            "Left", "Right", "Enter", "Attach a file"
        ]) {
            expect(CLIENT_HTML).toContain(`aria-label="${label}"`)
        }
    })

    it("uses an SVG, not an emoji, for attach", () => {
        expect(CLIENT_HTML).not.toContain("📎")
        expect(CLIENT_HTML).toMatch(/id="attach"[^>]*><svg/)
    })

    it("stops the dot animations under reduced motion", () => {
        expect(CLIENT_HTML).toMatch(/prefers-reduced-motion:reduce\)\{ \.dot\{animation:none!important\}/)
    })

    it("gives Approve a border, so forced colours still draws a button", () => {
        expect(CLIENT_HTML).toMatch(/\.approve\{[^}]*border:1px solid var\(--ac\)/)
    })
})
