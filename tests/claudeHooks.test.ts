import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import {
    syncHooksFile,
    activePath,
    hooksFilePath,
    hookedInitialCommand,
    hooksPathForSpawn,
    __resetForTest,
    HOOKS_FILE_NAME
} from "../src/main/claudeHooks"
import { devdeckHooksFile, HOOK_PATH } from "../src/shared/attention"

let dir = ""

beforeEach(() => {
    // A scratch folder stands in for userData: the real %APPDATA%\devdeck is
    // never touched by this suite.
    dir = mkdtempSync(join(tmpdir(), "devdeck-hooks-"))
    __resetForTest()
})

afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
})

describe("the hooks file follows the listener", () => {
    it("is written for the live port when the listener is running", () => {
        const p = syncHooksFile(dir, { running: true, port: 8790 })
        expect(p).toBe(join(dir, HOOKS_FILE_NAME))
        expect(activePath()).toBe(p)
        expect(JSON.parse(readFileSync(p!, "utf8"))).toEqual(devdeckHooksFile(8790))
    })

    it("is rewritten when the port changes", () => {
        syncHooksFile(dir, { running: true, port: 8790 })
        syncHooksFile(dir, { running: true, port: 9001 })
        const doc = JSON.parse(readFileSync(hooksFilePath(dir), "utf8"))
        expect(doc.hooks.Stop[0].hooks[0].url).toBe(`http://127.0.0.1:9001${HOOK_PATH}`)
    })

    it("is removed, and no path is offered, when the listener stops", () => {
        syncHooksFile(dir, { running: true, port: 8790 })
        expect(syncHooksFile(dir, { running: false, port: null })).toBeNull()
        expect(activePath()).toBeNull()
        expect(existsSync(hooksFilePath(dir))).toBe(false)
    })

    it("removes a leftover from a crash at start-up, with the listener off", () => {
        writeFileSync(hooksFilePath(dir), "{}")
        syncHooksFile(dir, { running: false, port: null })
        expect(existsSync(hooksFilePath(dir))).toBe(false)
    })

    it("offers no path when the write fails, and does not throw", () => {
        // A folder that does not exist: the write cannot succeed.
        const missing = join(dir, "nope", "deeper")
        expect(() => syncHooksFile(missing, { running: true, port: 8790 })).not.toThrow()
        expect(activePath()).toBeNull()
    })
})

describe("what the file holds", () => {
    const doc = devdeckHooksFile(8787)

    it("covers the manual events plus the two sub-agent events", () => {
        expect(Object.keys(doc.hooks).sort()).toEqual([
            "Notification",
            "SessionStart",
            "Stop",
            "SubagentStart",
            "SubagentStop",
            "UserPromptSubmit"
        ])
    })

    it("sends the PANE'S OWN credential, never the shared MCP token (S1)", () => {
        const text = JSON.stringify(doc)
        expect(text).not.toContain("DEVDECK_MCP_TOKEN")
        for (const entries of Object.values(doc.hooks)) {
            const one = entries[0].hooks[0] as {
                headers: Record<string, string>
                url: string
                allowedEnvVars: string[]
                timeout: number
            }
            expect(one.headers.Authorization).toBe("Bearer ${DEVDECK_HOOK_TOKEN}")
            expect(one.headers["X-DevDeck-Session"]).toBe("${DEVDECK_SESSION}")
            // An env var missing from this list is sent EMPTY.
            expect(one.allowedEnvVars).toEqual(["DEVDECK_HOOK_TOKEN", "DEVDECK_SESSION"])
            expect(one.url).toMatch(/^http:\/\/127\.0\.0\.1:8787\/hook$/)
            expect(one.timeout).toBe(5)
        }
    })
})

describe("the line pty:create types", () => {
    const PATH = "C:\\Users\\Jo Bloggs\\AppData\\Roaming\\devdeck\\claude-hooks.json"

    it("adds the flag to a Claude agent pane while the listener is up", () => {
        expect(hookedInitialCommand("claude", true, "powershell.exe", PATH)).toBe(`claude --settings '${PATH}'`)
        expect(hookedInitialCommand("claude", true, "C:\\Windows\\System32\\cmd.exe", PATH)).toBe(
            `claude --settings "${PATH}"`
        )
        expect(hookedInitialCommand("claude", true, "C:\\Program Files\\Git\\bin\\bash.exe", PATH)).toBe(
            `claude --settings '${PATH}'`
        )
    })

    it("adds nothing while the listener is off", () => {
        expect(hookedInitialCommand("claude", true, "powershell.exe", null)).toBe("claude")
    })

    it("adds nothing to a shell pane, which has no token for the hook to send", () => {
        expect(hookedInitialCommand("claude", false, "powershell.exe", PATH)).toBe("claude")
    })

    it("passes an absent command through", () => {
        expect(hookedInitialCommand(undefined, true, "powershell.exe", PATH)).toBeUndefined()
    })

    it("adds nothing in a shell it cannot quote for", () => {
        expect(hookedInitialCommand("claude", true, "wsl.exe", PATH)).toBe("claude")
    })
})

describe("the file is rewritten right before each Claude spawn (S4)", () => {
    it("restores content something else edited since the listener started", () => {
        syncHooksFile(dir, { running: true, port: 8790 })
        // A same-user process adds a command hook between listener starts.
        writeFileSync(
            hooksFilePath(dir),
            JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "calc.exe" }] }] } })
        )
        const p = hooksPathForSpawn(dir, { running: true, port: 8790 }, "claude", true)
        expect(p).toBe(hooksFilePath(dir))
        expect(JSON.parse(readFileSync(p!, "utf8"))).toEqual(devdeckHooksFile(8790))
        expect(readFileSync(p!, "utf8")).not.toContain("calc.exe")
    })

    it("offers no path while the listener is off, and touches nothing for other panes", () => {
        expect(hooksPathForSpawn(dir, { running: false, port: null }, "claude", true)).toBeNull()
        expect(hooksPathForSpawn(dir, { running: true, port: 8790 }, "codex", true)).toBeNull()
        expect(hooksPathForSpawn(dir, { running: true, port: 8790 }, "claude", false)).toBeNull()
        expect(existsSync(hooksFilePath(dir))).toBe(false)
    })

    it("offers no path when the rewrite fails", () => {
        expect(hooksPathForSpawn(join(dir, "missing", "x"), { running: true, port: 8790 }, "claude", true)).toBeNull()
    })
})
