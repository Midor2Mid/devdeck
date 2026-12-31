import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync, existsSync, symlinkSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { FEEDBACK_KEEP, ignoresFeedback, writeFeedbackFile } from "../src/main/feedbackFile"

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

    it("refuses, writing nothing, when an existing .devdeck/.gitignore does not ignore feedback/", () => {
        mkdirSync(join(root, ".devdeck"))
        writeFileSync(join(root, ".devdeck", ".gitignore"), "uploads/\n")
        expect(writeFeedbackFile(root, "body", 5)).toEqual({ refused: "not-ignored" })
        expect(existsSync(join(root, ".devdeck", "feedback"))).toBe(false)
        writeFileSync(join(root, ".devdeck", ".gitignore"), "uploads/\nfeedback/\n")
        expect(writeFeedbackFile(root, "body", 6)).toMatchObject({ rel: ".devdeck/feedback/feedback-6.md" })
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

describe("ignoresFeedback", () => {
    it("accepts a line covering everything or feedback/", () => {
        for (const t of ["*\n", "# mine\n*\n!keep\n", "feedback/\n", "/feedback\r\n", "uploads/\nfeedback/**\n"]) {
            expect(ignoresFeedback(t), JSON.stringify(t)).toBe(true)
        }
    })

    it("refuses no covering line, or a negation that could bring feedback back", () => {
        for (const t of ["", "uploads/\n", "# *\n", "*\n!feedback/\n", "*\n!*.md\n", "*\n!feedback-*\n", "feedback/\n!*\n"]) {
            expect(ignoresFeedback(t), JSON.stringify(t)).toBe(false)
        }
    })
})

describe("writeFeedbackFile and a linked .devdeck", () => {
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
