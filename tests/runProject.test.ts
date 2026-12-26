import { describe, it, expect, afterEach } from "vitest"
import { detectRun, pickStartupProject, scanProject, npmScriptOf, commandFitsProject } from "../src/renderer/src/runProject"

/** Stub the slice of window.api that detectRun reads. */
function stubFs(files: Record<string, string>): void {
    const names = Object.keys(files).map((name) => ({ name }))
    ;(globalThis as unknown as { window: unknown }).window = {
        api: {
            fs: {
                readDir: async () => names,
                // `fs.read` returns content plus the mtime it was read at, so the
                // editor can refuse a write onto a file that moved. The stub has to
                // match, or it is testing a boundary the app no longer has.
                read: async (p: string) => {
                    const hit = Object.entries(files).find(([n]) => p.endsWith(n))
                    if (!hit) throw new Error("ENOENT")
                    return { content: hit[1], mtimeMs: 1 }
                },
                allFiles: async () => Object.keys(files)
            }
        }
    }
}

describe("pickStartupProject", () => {
    it("returns undefined when there are no projects", () => {
        expect(pickStartupProject([])).toBeUndefined()
    })

    it("picks the web/api project over libraries and tests (fabrikam layout)", () => {
        const csprojs = [
            "Contoso.OrdersApi.Service/Contoso.OrdersApi.Service.csproj",
            "Fabrikam.WebApi/Fabrikam.WebApi.csproj",
            "Fabrikam.WebApi.Core/Fabrikam.WebApi.Core.csproj",
            "Fabrikam.WebApi.Infrastructure/Fabrikam.WebApi.Infrastructure.csproj",
            "PortalCrmService/Contoso.CRM.Services.Test/Contoso.CRM.Services.Test.csproj"
        ]
        expect(pickStartupProject(csprojs)).toBe("Fabrikam.WebApi/Fabrikam.WebApi.csproj")
    })

    it("prefers a shallower project on ties", () => {
        expect(
            pickStartupProject(["src/deep/nested/App.Web.csproj", "App.Web.csproj"])
        ).toBe("App.Web.csproj")
    })

    it("falls back to a lone project even if it looks like a library/test", () => {
        expect(pickStartupProject(["tests/Only.Tests.csproj"])).toBe("tests/Only.Tests.csproj")
        expect(pickStartupProject(["Some.Core.csproj"])).toBe("Some.Core.csproj")
    })

    it("skips test projects when a non-test one exists", () => {
        expect(
            pickStartupProject(["Foo.Tests/Foo.Tests.csproj", "Foo.Api/Foo.Api.csproj"])
        ).toBe("Foo.Api/Foo.Api.csproj")
    })
})

describe("detectRun", () => {
    afterEach(() => {
        delete (globalThis as unknown as { window?: unknown }).window
    })

    it("prefers the dev script when package.json parses", async () => {
        stubFs({ "package.json": JSON.stringify({ scripts: { dev: "vite" } }) })
        expect(await detectRun("/p")).toEqual({ command: "npm run dev", type: "node" })
    })

    it("falls back to npm start when there is a start script but no dev", async () => {
        stubFs({ "package.json": JSON.stringify({ scripts: { start: "node ." } }) })
        expect(await detectRun("/p")).toEqual({ command: "npm start", type: "node" })
    })

    // npm start with no start script runs `node server.js`, so that is real.
    it("offers npm start for npm's default server.js", async () => {
        stubFs({ "package.json": JSON.stringify({ scripts: { build: "tsc" } }), "server.js": "" })
        expect(await detectRun("/p")).toEqual({ command: "npm start", type: "node" })
    })

    // Neither dev nor start: there is no run target, and offering `npm start`
    // put a command the project does not have on the Run card.
    it("offers nothing when package.json has neither dev nor start", async () => {
        stubFs({ "package.json": JSON.stringify({ scripts: { build: "tsc" } }) })
        expect(await detectRun("/p")).toBeNull()
    })

    it("lets another project type win when package.json has no run script", async () => {
        stubFs({ "package.json": JSON.stringify({ scripts: { lint: "eslint" } }), "go.mod": "" })
        expect(await detectRun("/p")).toEqual({ command: "go run .", type: "go" })
    })

    // A trailing comma mid-edit used to disable Run entirely and report "no
    // runnable project type detected", which pointed at the wrong problem.
    it("still offers npm start when package.json won't parse", async () => {
        stubFs({ "package.json": '{ "scripts": { "dev": "vite" }, }' })
        expect(await detectRun("/p")).toEqual({ command: "npm start", type: "node" })
    })

    it("prefers a real .NET signal over an unparseable package.json", async () => {
        stubFs({ "package.json": "{ broken", "App.sln": "" })
        expect((await detectRun("/p"))?.type).toBe("dotnet")
    })

    it("returns null when nothing is runnable", async () => {
        stubFs({ "README.md": "# hi" })
        expect(await detectRun("/p")).toBeNull()
    })
})

// The launch cards and the topbar's Run button read this one scan, so a card can
// no longer offer `npm run build` beside a Run button that found nothing to run.
describe("scanProject + commandFitsProject", () => {
    afterEach(() => {
        delete (globalThis as unknown as { window?: unknown }).window
    })

    it("no manifest: no Run, and no npm-script card", async () => {
        stubFs({ "notes.txt": "hi" })
        const scan = await scanProject("/p")
        expect(scan).toEqual({ run: null, scripts: "absent" })
        expect(commandFitsProject("npm run dev", scan)).toBe(false)
        expect(commandFitsProject("npm run build", scan)).toBe(false)
        expect(commandFitsProject("npm test", scan)).toBe(false)
        // Not an npm script: DevDeck has no evidence about it, so it shows.
        expect(commandFitsProject("claude", scan)).toBe(true)
    })

    it("package.json with dev + test only: those two, not build", async () => {
        stubFs({ "package.json": JSON.stringify({ scripts: { dev: "vite", test: "vitest", lint: "" } }) })
        const scan = await scanProject("/p")
        expect(scan?.run).toEqual({ command: "npm run dev", type: "node" })
        expect(scan?.scripts).toEqual(["dev", "test"])
        expect(commandFitsProject("npm run dev", scan)).toBe(true)
        expect(commandFitsProject("npm test", scan)).toBe(true)
        expect(commandFitsProject("npm run build", scan)).toBe(false)
        // An empty script body is not a script.
        expect(commandFitsProject("npm run lint", scan)).toBe(false)
    })

    it("go.mod: Run is go run ., npm cards hidden", async () => {
        stubFs({ "go.mod": "module x" })
        const scan = await scanProject("/p")
        expect(scan).toEqual({ run: { command: "go run .", type: "go" }, scripts: "absent" })
        expect(commandFitsProject("npm run dev", scan)).toBe(false)
        expect(commandFitsProject("go test ./...", scan)).toBe(true)
    })

    it("does not hide on missing evidence: an unreadable folder", () => {
        expect(commandFitsProject("npm run build", null)).toBe(true)
    })

    // No script runs until the manifest parses, so none is offered; Run keeps
    // npm start, whose error names the broken file.
    it("offers no npm scripts when package.json won't parse", async () => {
        stubFs({ "package.json": '{ "scripts": { "dev": "vite", "build": "tsc" }, }' })
        const scan = await scanProject("/p")
        expect(scan?.scripts).toBeNull()
        expect(commandFitsProject("npm run build", scan)).toBe(false)
        expect(commandFitsProject("npm run dev", scan)).toBe(false)
        expect(commandFitsProject("npm test", scan)).toBe(false)
        expect(commandFitsProject("claude", scan)).toBe(true)
        expect(scan?.run).toEqual({ command: "npm start", type: "node" })
    })

    it("hides script cards while the scan has not answered yet", () => {
        expect(commandFitsProject("npm run dev", undefined)).toBe(false)
        expect(commandFitsProject("claude", undefined)).toBe(true)
    })

    it("returns null when the folder cannot be listed", async () => {
        ;(globalThis as unknown as { window: unknown }).window = {
            api: { fs: { readDir: async () => { throw new Error("EACCES") } } }
        }
        expect(await scanProject("/p")).toBeNull()
    })
})

describe("npmScriptOf", () => {
    it("reads the script name from the package-manager forms", () => {
        expect(npmScriptOf("npm run dev")).toBe("dev")
        expect(npmScriptOf("npm run dev -- --port 4000")).toBe("dev")
        expect(npmScriptOf("npm test")).toBe("test")
        expect(npmScriptOf("npm t")).toBe("test")
        expect(npmScriptOf("npm start")).toBe("start")
        expect(npmScriptOf("pnpm run build")).toBe("build")
        expect(npmScriptOf("pnpm build")).toBe("build")
        expect(npmScriptOf("yarn dev")).toBe("dev")
        expect(npmScriptOf("bun run dev")).toBe("dev")
    })
    it("is null for anything that is not a script run", () => {
        expect(npmScriptOf("claude --dangerously-skip-permissions")).toBeNull()
        expect(npmScriptOf("npm install")).toBeNull()
        expect(npmScriptOf("npm run")).toBeNull()
        expect(npmScriptOf("yarn add react")).toBeNull()
        expect(npmScriptOf("pnpm dlx create-vite")).toBeNull()
        expect(npmScriptOf("bun dev")).toBeNull()
        expect(npmScriptOf("go run .")).toBeNull()
        expect(npmScriptOf("")).toBeNull()
    })
})
