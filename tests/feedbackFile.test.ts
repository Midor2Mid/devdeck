import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync, existsSync, symlinkSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { FEEDBACK_KEEP, writeFeedbackFile } from "../src/main/feedbackFile"

let root = ""
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "devdeck-fb-"))
})
afterEach(() => {
    rmSync(root, { recursive: true, force: true })
})

describe("writeFeedbackFile", () => {
    it("writes inside the project and returns its absolute and relative paths", () => {
        const r = writeFeedbackFile(root, "body", 1234)
        expect(r).toEqual({ abs: join(root, ".devdeck", "feedback", "feedback-1234.md"), rel: ".devdeck/feedback/feedback-1234.md" })
        expect(readFileSync(join(root, ".devdeck", "feedback", "feedback-1234.md"), "utf8")).toBe("body")
    })

    it("writes feedback/.gitignore of * every time", () => {
        writeFeedbackFile(root, "a", 5)
        const ignore = join(root, ".devdeck", "feedback", ".gitignore")
        expect(readFileSync(ignore, "utf8")).toBe("*\n")
        writeFileSync(ignore, "nothing\n")
        writeFeedbackFile(root, "b", 6)
        expect(readFileSync(ignore, "utf8")).toBe("*\n")
    })

    // The deepest ignore file wins in git: a parent that re-includes
    // everything still leaves the feedback ignored.
    it("keeps feedback ignored under a parent .devdeck/.gitignore of !* (real git)", () => {
        const git = (...a: string[]): string =>
            execFileSync("git", a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
        try {
            git("init", "-q")
        } catch {
            return // no git on this machine: the other tests still hold
        }
        mkdirSync(join(root, ".devdeck"))
        writeFileSync(join(root, ".devdeck", ".gitignore"), "!*\n")
        const r = writeFeedbackFile(root, "body", 7)
        expect(r).toMatchObject({ rel: ".devdeck/feedback/feedback-7.md" })
        expect(git("check-ignore", ".devdeck/feedback/feedback-7.md").trim()).toBe(".devdeck/feedback/feedback-7.md")
        expect(git("status", "--porcelain", "--untracked-files=all")).not.toContain("feedback-7.md")
    })

    it("keeps .devdeck out of git, without overwriting an existing ignore file", () => {
        writeFeedbackFile(root, "a", 1)
        expect(readFileSync(join(root, ".devdeck", ".gitignore"), "utf8")).toBe("*\n")
        writeFileSync(join(root, ".devdeck", ".gitignore"), "*\n!keep\n")
        writeFeedbackFile(root, "b", 2)
        expect(readFileSync(join(root, ".devdeck", ".gitignore"), "utf8")).toBe("*\n!keep\n")
    })

    it("keeps only the newest files, and leaves other files alone", () => {
        mkdirSync(join(root, ".devdeck", "feedback"), { recursive: true })
        writeFileSync(join(root, ".devdeck", "feedback", "notes.txt"), "mine")
        for (let i = 1; i <= FEEDBACK_KEEP + 5; i++) writeFeedbackFile(root, String(i), 1000 + i)
        const left = readdirSync(join(root, ".devdeck", "feedback")).filter((n) => n.startsWith("feedback-"))
        expect(left).toHaveLength(FEEDBACK_KEEP)
        expect(existsSync(join(root, ".devdeck", "feedback", "feedback-1006.md"))).toBe(true)
        expect(existsSync(join(root, ".devdeck", "feedback", "feedback-1005.md"))).toBe(false)
        expect(existsSync(join(root, ".devdeck", "feedback", "notes.txt"))).toBe(true)
    })
})

describe("writeFeedbackFile and a linked .devdeck", () => {
    // Inside the project is not enough: a junction to src/ would receive the
    // feedback folder's .gitignore of * and drop src/ out of git.
    it("writes nothing when .devdeck/feedback is a junction to a folder in the project", () => {
        mkdirSync(join(root, "src"))
        writeFileSync(join(root, "src", "a.ts"), "x")
        mkdirSync(join(root, ".devdeck"))
        symlinkSync(join(root, "src"), join(root, ".devdeck", "feedback"), "junction")
        try {
            expect(writeFeedbackFile(root, "body", 8)).toEqual({ refused: "outside" })
            expect(readdirSync(join(root, "src"))).toEqual(["a.ts"])
        } finally {
            rmSync(join(root, ".devdeck", "feedback"), { recursive: false, force: true })
        }
    })

    it("writes nothing when .devdeck is a junction to a folder in the project", () => {
        mkdirSync(join(root, "src"))
        symlinkSync(join(root, "src"), join(root, ".devdeck"), "junction")
        try {
            expect(writeFeedbackFile(root, "body", 9)).toEqual({ refused: "outside" })
            expect(readdirSync(join(root, "src"))).toEqual([])
        } finally {
            rmSync(join(root, ".devdeck"), { recursive: false, force: true })
        }
    })

    it("writes nothing when .devdeck is a junction out of the project", () => {
        const outside = mkdtempSync(join(tmpdir(), "devdeck-out-"))
        try {
            // A directory junction needs no privilege on Windows; elsewhere it is a symlink.
            symlinkSync(outside, join(root, ".devdeck"), "junction")
            expect(writeFeedbackFile(root, "body", 7)).toEqual({ refused: "outside" })
            // Nothing was created through the link: no feedback folder, no ignore file.
            expect(readdirSync(outside)).toEqual([])
        } finally {
            rmSync(join(root, ".devdeck"), { recursive: false, force: true })
            rmSync(outside, { recursive: true, force: true })
        }
    })
})
