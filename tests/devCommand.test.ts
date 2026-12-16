import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import * as fs from "fs"
import { mkdtempSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join, resolve } from "path"

// Mock Electron with a temp userData dir so projects.json lands somewhere real.
const h = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("fs")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const os = require("os")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require("path")
    return { dir: fs.mkdtempSync(path.join(os.tmpdir(), "devcmd-")) }
})
vi.mock("electron", () => ({
    app: { getPath: () => h.dir },
    dialog: {},
    BrowserWindow: class {}
}))

import { addProjectByPath } from "../src/main/projects"
import { readDevCommand, MAX_PACKAGE_JSON_BYTES } from "../src/main/devCommand"

/** A fresh project folder registered with main's registry; returns its id. */
function project(files: Record<string, string>): { id: string; path: string } {
    const path = mkdtempSync(join(tmpdir(), "devcmd-p-"))
    for (const [name, body] of Object.entries(files)) writeFileSync(join(path, name), body)
    const store = addProjectByPath(path)
    const p = store.projects.find((x) => x.path === path)!
    return { id: p.id, path }
}

const pkg = (scripts: unknown): string => JSON.stringify({ name: "x", scripts })

describe("readDevCommand", () => {
    afterEach(() => vi.restoreAllMocks())

    it("picks dev over start over serve", async () => {
        const all = project({ "package.json": pkg({ serve: "s", start: "t", dev: "d" }) })
        expect(await readDevCommand(all.id)).toEqual({ script: "dev", command: "npm run dev" })
        const two = project({ "package.json": pkg({ serve: "s", start: "t" }) })
        expect(await readDevCommand(two.id)).toEqual({ script: "start", command: "npm run start" })
        const one = project({ "package.json": pkg({ serve: "s", build: "b" }) })
        expect(await readDevCommand(one.id)).toEqual({ script: "serve", command: "npm run serve" })
        const none = project({ "package.json": pkg({ build: "b" }) })
        expect(await readDevCommand(none.id)).toBeNull()
    })

    it("each lockfile maps to its manager", async () => {
        const cases: [string, string][] = [
            ["pnpm-lock.yaml", "pnpm run dev"],
            ["yarn.lock", "yarn dev"],
            ["bun.lockb", "bun run dev"],
            ["bun.lock", "bun run dev"],
            ["package-lock.json", "npm run dev"]
        ]
        for (const [lock, command] of cases) {
            const p = project({ "package.json": pkg({ dev: "vite" }), [lock]: "" })
            expect(await readDevCommand(p.id), lock).toEqual({ script: "dev", command })
        }
        const bare = project({ "package.json": pkg({ dev: "vite" }) })
        expect((await readDevCommand(bare.id))?.command).toBe("npm run dev")
    })

    it("an unknown project id gives null", async () => {
        expect(await readDevCommand("no-such-project")).toBeNull()
        expect(await readDevCommand(undefined as unknown as string)).toBeNull()
        expect(await readDevCommand({} as unknown as string)).toBeNull()
    })

    it("a package.json over 1 MB gives null", async () => {
        expect(MAX_PACKAGE_JSON_BYTES).toBe(1024 * 1024)
        const body = JSON.stringify({ scripts: { dev: "vite" }, pad: "x".repeat(MAX_PACKAGE_JSON_BYTES) })
        const big = project({ "package.json": body })
        expect(await readDevCommand(big.id)).toBeNull()
    })

    it("malformed JSON gives null", async () => {
        const bad = project({ "package.json": "{ scripts: { dev: " })
        expect(await readDevCommand(bad.id)).toBeNull()
        const arr = project({ "package.json": "[1,2]" })
        expect(await readDevCommand(arr.id)).toBeNull()
        const nul = project({ "package.json": "null" })
        expect(await readDevCommand(nul.id)).toBeNull()
    })

    it("non-string scripts are ignored", async () => {
        const p = project({ "package.json": pkg({ dev: 1, start: { x: 1 }, serve: "http-server" }) })
        expect(await readDevCommand(p.id)).toEqual({ script: "serve", command: "npm run serve" })
        const q = project({ "package.json": pkg(["dev"]) })
        expect(await readDevCommand(q.id)).toBeNull()
        const empty = project({ "package.json": pkg({ dev: "", start: "next start" }) })
        expect(await readDevCommand(empty.id)).toEqual({ script: "start", command: "npm run start" })
    })

    it("only <path>/package.json is read (spy on fs)", async () => {
        const p = project({ "package.json": pkg({ dev: "vite" }), "yarn.lock": "secret-ish" })
        const read = vi.spyOn(fs.promises, "readFile")
        const stat = vi.spyOn(fs.promises, "stat")
        const open = vi.spyOn(fs.promises, "open")
        expect(await readDevCommand(p.id)).toEqual({ script: "dev", command: "yarn dev" })
        expect(read).toHaveBeenCalledTimes(1)
        expect(resolve(String(read.mock.calls[0][0]))).toBe(resolve(join(p.path, "package.json")))
        expect(open).not.toHaveBeenCalled()
        // The lockfiles are only stat'ed, and only by their fixed names in the root.
        const allowed = ["package.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock"].map((n) =>
            resolve(join(p.path, n))
        )
        for (const call of stat.mock.calls) expect(allowed).toContain(resolve(String(call[0])))
    })

    it("UNC, device and relative paths count as non-local", async () => {
        // addProjectByPath stats the folder, so a UNC project cannot be
        // registered from a test without an SMB round-trip; the predicate
        // readDevCommand gates on is tested directly instead.
        const stat = vi.spyOn(fs.promises, "stat")
        const read = vi.spyOn(fs.promises, "readFile")
        const { isNonLocalPath } = await import("../src/main/devCommand")
        expect(isNonLocalPath("\\\\host\\share\\app")).toBe(true)
        expect(isNonLocalPath("//host/share/app")).toBe(true)
        expect(isNonLocalPath("\\\\?\\C:\\x")).toBe(true)
        expect(isNonLocalPath("relative\\dir")).toBe(true)
        expect(isNonLocalPath(join(tmpdir(), "x"))).toBe(false)
        expect(stat).not.toHaveBeenCalled()
        expect(read).not.toHaveBeenCalled()
    })
})

describe("readDevCommand registry", () => {
    beforeEach(() => vi.restoreAllMocks())
    it("looks the path up by id, so two projects answer independently", async () => {
        const a = project({ "package.json": pkg({ dev: "a" }), "pnpm-lock.yaml": "" })
        const b = project({ "package.json": pkg({ start: "b" }) })
        expect(await readDevCommand(a.id)).toEqual({ script: "dev", command: "pnpm run dev" })
        expect(await readDevCommand(b.id)).toEqual({ script: "start", command: "npm run start" })
    })
})
