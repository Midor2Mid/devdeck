import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { mkdtempSync, rmSync, existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, utimesSync, symlinkSync, realpathSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { TERMINAL_PASTE_MAX_BYTES } from "../src/shared/clipboardPaste"

/** What the mocked electron clipboard holds; each test sets it. */
const h = vi.hoisted(() => ({
    text: "" as string | (() => string),
    hdrop: Buffer.alloc(0) as Buffer | (() => Buffer),
    image: null as null | {
        isEmpty: () => boolean
        toPNG: () => Buffer
        getSize?: () => { width: number; height: number }
    },
    readImageThrows: false,
    /** When set, fs.writeFileSync writes this many bytes and then throws. */
    failWriteAfter: -1,
    formatsAsked: [] as string[]
}))

vi.mock("electron", () => ({
    clipboard: {
        readText: (): string => (typeof h.text === "function" ? h.text() : h.text),
        readBuffer: (f: string): Buffer => {
            h.formatsAsked.push(f)
            return typeof h.hdrop === "function" ? h.hdrop() : f === "#15" ? h.hdrop : Buffer.alloc(0)
        },
        readImage: (): unknown => {
            if (h.readImageThrows) throw new Error("clipboard busy")
            const img = h.image ?? { isEmpty: () => true, toPNG: (): Buffer => Buffer.alloc(0) }
            return { getSize: () => ({ width: 40, height: 30 }), ...img }
        }
    }
}))

vi.mock("fs", async (importOriginal) => {
    const actual = await importOriginal<typeof import("fs")>()
    return {
        ...actual,
        writeFileSync: (...args: Parameters<typeof actual.writeFileSync>): void => {
            if (h.failWriteAfter >= 0 && typeof args[0] === "number") {
                actual.writeSync(args[0], (args[1] as Buffer).subarray(0, h.failWriteAfter))
                throw Object.assign(new Error("ENOSPC: disk full"), { code: "ENOSPC" })
            }
            actual.writeFileSync(...args)
        }
    }
})

const { parseHDrop, readForPaste, pruneImages, pruneOnStartup, IMAGE_KEEP_MAX, IMAGE_KEEP_MS, IMAGE_MAX_PIXELS } = await import(
    "../src/main/clipboardRead"
)

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const png = (): Buffer => Buffer.concat([PNG_SIG, Buffer.from("IHDR-and-the-rest")])

/** A DROPFILES buffer as Windows lays it out: 20-byte header, then the list. */
function dropfiles(paths: string[], opts: { wide?: boolean; pFiles?: number; terminate?: boolean } = {}): Buffer {
    const wide = opts.wide ?? true
    const pFiles = opts.pFiles ?? 20
    const header = Buffer.alloc(pFiles)
    header.writeUInt32LE(pFiles, 0)
    header.writeUInt32LE(wide ? 1 : 0, 16)
    const enc = (s: string): Buffer => (wide ? Buffer.from(s + "\0", "utf16le") : Buffer.from(s + "\0", "latin1"))
    const body = Buffer.concat(paths.map(enc))
    const end = opts.terminate === false ? Buffer.alloc(0) : enc("")
    return Buffer.concat([header, body, end])
}

describe("parseHDrop", () => {
    it("reads a wide list of several files, with spaces and non-ASCII", () => {
        const paths = ["C:\\Users\\me\\a file.txt", "D:\\données\\bé.png", "C:\\x\\日本語.md", "\\\\server\\share\\f.txt"]
        expect(parseHDrop(dropfiles(paths))).toEqual(paths)
    })

    it("accepts the \\\\?\\ long-path prefix (its ? is the prefix, not a wildcard)", () => {
        const paths = ["\\\\?\\C:\\very\\long\\a.txt", "\\\\?\\UNC\\srv\\share\\b.txt"]
        expect(parseHDrop(dropfiles(paths))).toEqual(paths)
    })

    it("reads the ANSI form", () => {
        const paths = ["C:\\tmp\\plain.txt", "C:\\tmp\\caf\u00e9 menu.txt"]
        expect(parseHDrop(dropfiles(paths, { wide: false }))).toEqual(paths)
    })

    it("honours pFiles rather than assuming 20", () => {
        const paths = ["C:\\a.txt"]
        expect(parseHDrop(dropfiles(paths, { pFiles: 32 }))).toEqual(paths)
    })

    it("reads the real buffer Explorer/Set-Clipboard produced on Electron 43 (fWide=0xFFFFFFFF)", () => {
        const b = dropfiles(["C:\\p\\a file.txt", "C:\\p\\bé.txt"])
        b.writeUInt32LE(0xffffffff, 16)
        expect(parseHDrop(b)).toEqual(["C:\\p\\a file.txt", "C:\\p\\bé.txt"])
    })

    it("returns [] for empty, short, truncated or garbage buffers - never throws", () => {
        const good = dropfiles(["C:\\a.txt", "C:\\b.txt"])
        const cases: Buffer[] = [
            Buffer.alloc(0),
            Buffer.alloc(19),
            good.subarray(0, good.length - 2), // second NUL missing
            good.subarray(0, 30), // cut mid-path
            dropfiles(["C:\\a.txt"], { terminate: false }),
            dropfiles([]), // no files at all
            Buffer.from("not a dropfiles buffer at all, just text"),
            (() => {
                const b = Buffer.from(good)
                b.writeUInt32LE(0xfffffff0, 0) // pFiles past the end
                return b
            })(),
            (() => {
                const b = Buffer.from(good)
                b.writeUInt32LE(4, 0) // pFiles inside the header
                return b
            })(),
            Buffer.alloc(4096, 0xff)
        ]
        for (const b of cases) {
            expect(() => parseHDrop(b)).not.toThrow()
            expect(parseHDrop(b)).toEqual([])
        }
        expect(parseHDrop(undefined as unknown as Buffer)).toEqual([])
    })

    it("rejects the whole list if any entry is not a plain absolute path", () => {
        // Any process can put a CF_HDROP on the clipboard. A "path" carrying a
        // CR is a command once it reaches a shell prompt; a quote breaks the
        // renderer's quoting. Windows forbids both in file names, so a list
        // containing one is not from the file system.
        for (const bad of [
            "C:\\a\rrm -rf x",
            "C:\\a\nb",
            "C:\\a\x1b[201~b",
            'C:\\a" & calc & "',
            "relative\\path.txt",
            "\\rooted-no-drive.txt",
            "C:relative.txt",
            "C:\\a\u009bb",
            // Not legal in a Windows name; a CF_HDROP carrying them is forged,
            // and unquoted they are pipes and redirections at a prompt.
            "C:\\a|calc.txt",
            "C:\\a>out.txt",
            "C:\\a<in.txt",
            "C:\\*.txt",
            "C:\\a?.txt"
        ]) {
            expect(parseHDrop(dropfiles(["C:\\ok.txt", bad]))).toEqual([])
        }
    })
})

describe("readForPaste", () => {
    let root: string

    beforeEach(() => {
        // Long form: readForPaste returns realpathSync.native, and the CI runner's
        // tmpdir() is an 8.3 short path (RUNNER~1), so a short root never prefixes it.
        root = realpathSync.native(mkdtempSync(join(tmpdir(), "cliptest-")))
        h.text = ""
        h.hdrop = Buffer.alloc(0)
        h.image = null
        h.readImageThrows = false
        h.failWriteAfter = -1
        h.formatsAsked = []
    })
    afterEach(() => {
        rmSync(root, { recursive: true, force: true })
    })

    const read = (now = Date.now()): ReturnType<typeof readForPaste> => readForPaste({ tempRoot: root, now })
    const dir = (): string => join(root, "devdeck-paste")

    it("returns text when there is text", () => {
        h.text = "echo hi"
        expect(read()).toEqual({ kind: "text", text: "echo hi" })
    })

    it("returns the text unsanitized (the renderer strips paste markers)", () => {
        h.text = "a\x1b[201~b"
        expect(read()).toEqual({ kind: "text", text: "a\x1b[201~b" })
    })

    it("text wins over files and image", () => {
        h.text = "t"
        h.hdrop = dropfiles(["C:\\a.txt"])
        h.image = { isEmpty: () => false, toPNG: png }
        expect(read()).toEqual({ kind: "text", text: "t" })
        expect(existsSync(dir())).toBe(false)
    })

    it("returns files when text is empty and CF_HDROP has paths", () => {
        h.hdrop = dropfiles(["C:\\a b\\c.txt", "C:\\d.txt"])
        h.image = { isEmpty: () => false, toPNG: png }
        expect(read()).toEqual({ kind: "files", paths: ["C:\\a b\\c.txt", "C:\\d.txt"] })
        // Reads the standard CF_HDROP by its integer atom: a NAME such as
        // "CF_HDROP" registers a new, empty custom format instead.
        expect(h.formatsAsked).toContain("#15")
        expect(existsSync(dir())).toBe(false)
    })

    it("falls through to empty for a garbage CF_HDROP and no image", () => {
        h.hdrop = Buffer.from("garbage")
        expect(read()).toEqual({ kind: "empty" })
    })

    it("returns empty for an empty clipboard and creates no directory", () => {
        expect(read()).toEqual({ kind: "empty" })
        expect(existsSync(dir())).toBe(false)
    })

    describe("size cap (C11)", () => {
        it("exactly at the cap returns the text", () => {
            h.text = "a".repeat(TERMINAL_PASTE_MAX_BYTES)
            const r = read()
            expect(r.kind).toBe("text")
            expect(r.kind === "text" && r.text.length).toBe(TERMINAL_PASTE_MAX_BYTES)
        })

        it("one byte over returns too-large and not the text", () => {
            h.text = "a".repeat(TERMINAL_PASTE_MAX_BYTES + 1)
            const r = read()
            expect(r).toEqual({ kind: "error", reason: "too-large" })
            expect(JSON.stringify(r).length).toBeLessThan(100)
        })

        it("counts UTF-8 bytes, not UTF-16 units", () => {
            // 2 UTF-16 units, 4 UTF-8 bytes each: under the cap in units, over in bytes.
            h.text = "\u{1F600}".repeat(TERMINAL_PASTE_MAX_BYTES / 4 + 1)
            expect(h.text.length).toBeLessThan(TERMINAL_PASTE_MAX_BYTES)
            expect(read()).toEqual({ kind: "error", reason: "too-large" })
        })
    })

    describe("failures never throw", () => {
        it("readText throwing -> unreadable", () => {
            h.text = () => {
                throw new Error("OpenClipboard failed")
            }
            expect(read()).toEqual({ kind: "error", reason: "unreadable" })
        })

        it("readBuffer throwing -> unreadable", () => {
            h.hdrop = () => {
                throw new Error("busy")
            }
            expect(read()).toEqual({ kind: "error", reason: "unreadable" })
        })

        it("readImage throwing -> unreadable", () => {
            h.readImageThrows = true
            expect(read()).toEqual({ kind: "error", reason: "unreadable" })
        })
    })

    describe("image to temp file (C12)", () => {
        it("writes a PNG under devdeck-paste and returns its absolute path", () => {
            h.image = { isEmpty: () => false, toPNG: png }
            const r = read()
            expect(r.kind).toBe("image")
            if (r.kind !== "image") return
            expect(r.path.toLowerCase().startsWith(dir().toLowerCase())).toBe(true)
            expect(/^[A-Za-z]:\\/.test(r.path) || r.path.startsWith("/")).toBe(true)
            const bytes = readFileSync(r.path)
            expect(bytes.subarray(0, 8).equals(PNG_SIG)).toBe(true)
        })

        it("never reuses a name: two pastes in the same millisecond are two files", () => {
            h.image = { isEmpty: () => false, toPNG: png }
            const a = read(1000)
            const b = read(1000)
            expect(a.kind === "image" && b.kind === "image" && a.path !== b.path).toBe(true)
        })

        it("encode failure -> image-failed, no file", () => {
            h.image = {
                isEmpty: () => false,
                toPNG: () => {
                    throw new Error("encode")
                }
            }
            expect(read()).toEqual({ kind: "error", reason: "image-failed" })
            expect(existsSync(dir()) ? readdirSync(dir()) : []).toEqual([])
        })

        it("an encoder returning non-PNG bytes -> image-failed, no file", () => {
            h.image = { isEmpty: () => false, toPNG: () => Buffer.alloc(0) }
            expect(read()).toEqual({ kind: "error", reason: "image-failed" })
            expect(existsSync(dir()) ? readdirSync(dir()) : []).toEqual([])
        })

        it("a write failing part-way -> image-failed and the partial file is removed", () => {
            h.image = { isEmpty: () => false, toPNG: png }
            h.failWriteAfter = 5
            expect(read()).toEqual({ kind: "error", reason: "image-failed" })
            expect(readdirSync(dir())).toEqual([])
        })

        it("refuses an image too large to encode without stalling main, before encoding it", () => {
            let encoded = false
            h.image = {
                isEmpty: () => false,
                getSize: () => ({ width: 20_000, height: 20_000 }),
                toPNG: () => {
                    encoded = true
                    return png()
                }
            }
            expect(20_000 * 20_000).toBeGreaterThan(IMAGE_MAX_PIXELS)
            expect(read()).toEqual({ kind: "error", reason: "image-failed" })
            expect(encoded).toBe(false)
            expect(existsSync(dir())).toBe(false)
        })

        it("refuses a devdeck-paste that is a file", () => {
            writeFileSync(dir(), "x")
            h.image = { isEmpty: () => false, toPNG: png }
            expect(read()).toEqual({ kind: "error", reason: "image-failed" })
            expect(readFileSync(dir(), "utf8")).toBe("x")
        })

        it("refuses a devdeck-paste that is a junction/symlink to somewhere else, and prunes nothing there", () => {
            const elsewhere = join(root, "elsewhere")
            mkdirSync(elsewhere)
            const victim = join(elsewhere, "paste-1-aaaaaaaaaaaa.png")
            writeFileSync(victim, "keep me")
            utimesSync(victim, new Date(0), new Date(0))
            symlinkSync(elsewhere, dir(), "junction")
            h.image = { isEmpty: () => false, toPNG: png }
            expect(read()).toEqual({ kind: "error", reason: "image-failed" })
            expect(readdirSync(elsewhere)).toEqual(["paste-1-aaaaaaaaaaaa.png"])
        })
    })
})

describe("pruneImages", () => {
    let d: string
    beforeEach(() => {
        d = mkdtempSync(join(tmpdir(), "cliprune-"))
    })
    afterEach(() => {
        rmSync(d, { recursive: true, force: true })
    })

    const put = (name: string, ageMs: number, now: number): void => {
        writeFileSync(join(d, name), "x")
        const t = new Date(now - ageMs)
        utimesSync(join(d, name), t, t)
    }
    const name = (i: number): string => `paste-${1000 + i}-${i.toString(16).padStart(12, "0")}.png`

    it("removes files older than 24 h", () => {
        const now = Date.now()
        put(name(1), IMAGE_KEEP_MS + 60_000, now)
        put(name(2), 1000, now)
        pruneImages(d, now)
        expect(readdirSync(d)).toEqual([name(2)])
    })

    it("keeps only the newest 20", () => {
        const now = Date.now()
        for (let i = 0; i < 25; i++) put(name(i), (25 - i) * 1000, now)
        pruneImages(d, now)
        const left = readdirSync(d).sort()
        expect(left.length).toBe(IMAGE_KEEP_MAX)
        expect(left).toEqual(Array.from({ length: 20 }, (_, k) => name(k + 5)).sort())
    })

    it("touches nothing that is not one of its own files", () => {
        const now = Date.now()
        put("notes.txt", IMAGE_KEEP_MS * 10, now)
        put("paste-old.png", IMAGE_KEEP_MS * 10, now)
        put("paste-1-zzzzzzzzzzzz.png", IMAGE_KEEP_MS * 10, now)
        mkdirSync(join(d, name(9)))
        const inner = join(d, name(9), "inside.txt")
        writeFileSync(inner, "x")
        pruneImages(d, now)
        expect(readdirSync(d).sort()).toEqual(["notes.txt", "paste-1-zzzzzzzzzzzz.png", "paste-old.png", name(9)].sort())
        expect(existsSync(inner)).toBe(true)
    })

    it("does not follow a symlink that has our file name", () => {
        const now = Date.now()
        const outside = mkdtempSync(join(tmpdir(), "clipout-"))
        const target = join(outside, "precious.png")
        writeFileSync(target, "x")
        try {
            symlinkSync(target, join(d, name(3)), "file")
        } catch {
            // Creating a file symlink needs Developer Mode / admin on Windows.
            rmSync(outside, { recursive: true, force: true })
            return
        }
        for (let i = 10; i < 40; i++) put(name(i), 1000, now)
        pruneImages(d, now)
        expect(existsSync(target)).toBe(true)
        rmSync(outside, { recursive: true, force: true })
    })

    it("never throws on a missing directory", () => {
        expect(() => pruneImages(join(d, "nope"), Date.now())).not.toThrow()
    })

    it("pruneOnStartup prunes an existing image dir and creates nothing when there is none", () => {
        const now = Date.now()
        expect(() => pruneOnStartup(d, now)).not.toThrow()
        expect(existsSync(join(d, "devdeck-paste"))).toBe(false)
        mkdirSync(join(d, "devdeck-paste"))
        const old = join(d, "devdeck-paste", name(1))
        writeFileSync(old, "x")
        utimesSync(old, new Date(0), new Date(0))
        pruneOnStartup(d, now)
        expect(existsSync(old)).toBe(false)
    })

    it("pruneOnStartup will not prune through a junction", () => {
        const now = Date.now()
        const elsewhere = join(d, "elsewhere")
        mkdirSync(elsewhere)
        const victim = join(elsewhere, name(2))
        writeFileSync(victim, "x")
        utimesSync(victim, new Date(0), new Date(0))
        symlinkSync(elsewhere, join(d, "devdeck-paste"), "junction")
        pruneOnStartup(d, now)
        expect(existsSync(victim)).toBe(true)
    })
})
