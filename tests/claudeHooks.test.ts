import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import {
    syncHooksFile,
    activePath,
    hooksFilePath,
    hookedInitialCommand,
    __resetForTest,
    HOOKS_FILE_NAME
} from "../src/main/claudeHooks"
import { devdeckHooksFile, hookSettingsFragment, HOOK_PATH } from "../src/shared/attention"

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

    it("is the manual fragment plus the two sub-agent events", () => {
        expect(Object.keys(doc.hooks).sort()).toEqual([
            "Notification",
            "SessionStart",
            "Stop",
            "SubagentStart",
            "SubagentStop",
            "UserPromptSubmit"
        ])
        const manual = hookSettingsFragment(8787).hooks
        for (const k of Object.keys(manual)) expect(doc.hooks[k]).toEqual(manual[k])
    })

    it("holds no secret: token and session are env references, never values", () => {
        const text = JSON.stringify(doc)
        expect(text).toContain("${DEVDECK_MCP_TOKEN}")
        expect(text).toContain("${DEVDECK_SESSION}")
        for (const entries of Object.values(doc.hooks)) {
            const one = entries[0].hooks[0] as { headers: Record<string, string>; url: string }
            expect(one.headers.Authorization).toBe("Bearer ${DEVDECK_MCP_TOKEN}")
            expect(one.url).toMatch(/^http:\/\/127\.0\.0\.1:8787\/hook$/)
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
