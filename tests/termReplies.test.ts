import { describe, expect, it } from "vitest"
import { isTerminalAutoReply } from "../src/renderer/src/termReplies"

describe("isTerminalAutoReply", () => {
    it("recognises device attribute, cursor position and focus replies", () => {
        for (const d of ["\x1b[?1;2c", "\x1b[>0;276;0c", "\x1b[12;40R", "\x1b[I", "\x1b[O"]) {
            expect(isTerminalAutoReply(d)).toBe(true)
        }
    })
    it("does not match real keystrokes or paste", () => {
        for (const d of ["\x1b[A", "a", "\r", "hello world", "\x1b[Ihello", "\x1b"]) {
            expect(isTerminalAutoReply(d)).toBe(false)
        }
    })
})
