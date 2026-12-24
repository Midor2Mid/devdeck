import { clipboard } from "electron"
import {
    closeSync,
    lstatSync,
    mkdirSync,
    openSync,
    readdirSync,
    realpathSync,
    unlinkSync,
    writeFileSync
} from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { randomBytes } from "crypto"
import { TERMINAL_PASTE_MAX_BYTES, type ClipboardPaste } from "../shared/clipboardPaste"

/**
 * The terminal's clipboard read (`clipboard:readForPaste`): text, else an
 * Explorer file list, else an image saved to a temp PNG, else nothing.
 *
 * Everything on the clipboard is attacker-shaped: any process on the desktop
 * can put any bytes there under any format. So the file list is parsed
 * defensively and rejected whole on anything a real file system could not have
 * produced, the image is written only into a directory this module has proved
 * is its own, and nothing here ever throws - every failure is a
 * `ClipboardPaste` the renderer can show honestly.
 */

/** Subdirectory of os.tmpdir() that pasted images are written to. */
export const IMAGE_DIR_NAME = "devdeck-paste"
/** Pasted images older than this are pruned on the next image paste. */
export const IMAGE_KEEP_MS = 24 * 60 * 60 * 1000
/** At most this many pasted images are kept (the newest). */
export const IMAGE_KEEP_MAX = 20
/**
 * Larger images are refused BEFORE `toPNG()`: the encode is synchronous on the
 * main process, so a huge bitmap would stall every window and every pty for
 * its duration. 40 megapixels is above any single-monitor screenshot (8K is
 * 33 MP) and well below the sizes that take seconds to encode.
 */
export const IMAGE_MAX_PIXELS = 40_000_000
/** Larger encoded PNGs are refused rather than written. */
export const IMAGE_MAX_BYTES = 64 * 1024 * 1024
/** The only names this module ever writes, and so the only ones prune may delete. */
const IMAGE_NAME = /^paste-\d+-[0-9a-f]{12}\.png$/

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * CF_HDROP by its integer atom. Electron's `readBuffer(name)` registers `name`
 * as a CUSTOM format (RegisterClipboardFormat), so "CF_HDROP" asks for a new,
 * always-empty format; "#15" resolves to the predefined format 15. Verified on
 * Electron 43.4.1 against a `Set-Clipboard -Path` list of two files (round 9):
 * "#15" returned the DROPFILES struct, "CF_HDROP" returned 0 bytes, and
 * "FileNameW" returned only the first file.
 */
const CF_HDROP = "#15"

/** sizeof(DROPFILES): DWORD pFiles, POINT pt, BOOL fNC, BOOL fWide. */
const DROPFILES_SIZE = 20
/** Longest path Windows accepts (with the \\?\ prefix), in UTF-16 units. */
const MAX_PATH_UNITS = 32767

/**
 * Accepted only if it is an absolute drive (`C:\`) or UNC (`\\`) path and holds
 * no character Windows forbids in a file name: C0/C1 controls (a CR is Enter,
 * an ESC can close a bracketed paste), `"` (would break the renderer's
 * quoting) and `< > | * ?` (redirections, pipes and wildcards at a prompt).
 * A list carrying any of them was not produced by a file system. The one `?`
 * Windows does use, in the `\\?\` / `\\.\` device prefix, is stripped before
 * the check. This does not make every legal name shell-safe (`;`, `&`, `$` are
 * legal) - quoting for the pane's shell is the renderer's job.
 */
function isPlainAbsolutePath(p: string): boolean {
    if (!p || p.length > MAX_PATH_UNITS) return false
    if (!/^(?:[A-Za-z]:\\|\\\\[^\\])/.test(p)) return false
    const rest = p.replace(/^\\\\[?.]\\/, "")
    // eslint-disable-next-line no-control-regex
    return !/[\u0000-\u001f\u007f-\u009f"<>|*?]/.test(rest)
}

function decodeAnsi(b: Buffer): string {
    try {
        // The ANSI form is in the system code page; windows-1252 is the
        // common one. Explorer always offers the wide form, so this is a
        // fallback for other producers, not the path users take.
        return new TextDecoder("windows-1252").decode(b)
    } catch {
        return b.toString("latin1")
    }
}

/**
 * Paths from a CF_HDROP DROPFILES buffer. Any malformation - too short,
 * `pFiles` outside the buffer, a list that is not double-NUL terminated, an
 * entry that is not a plain absolute path - returns [], never a partial list
 * and never a throw.
 */
export function parseHDrop(buf: Buffer): string[] {
    try {
        if (!Buffer.isBuffer(buf) || buf.length < DROPFILES_SIZE + 2) return []
        const pFiles = buf.readUInt32LE(0)
        if (pFiles < DROPFILES_SIZE || pFiles >= buf.length) return []
        // BOOL: any non-zero is true (Set-Clipboard writes 0xFFFFFFFF).
        const wide = buf.readUInt32LE(16) !== 0
        const unit = wide ? 2 : 1
        const paths: string[] = []
        let start = pFiles
        for (let i = pFiles; i + unit <= buf.length; i += unit) {
            const c = wide ? buf.readUInt16LE(i) : buf[i]
            if (c !== 0) continue
            if (i === start) {
                // Empty string: the list's terminating second NUL.
                return paths.length && paths.every(isPlainAbsolutePath) ? paths : []
            }
            const raw = buf.subarray(start, i)
            paths.push(wide ? raw.toString("utf16le") : decodeAnsi(raw))
            start = i + unit
        }
        // Ran off the end without the double NUL: truncated.
        return []
    } catch {
        return []
    }
}

function samePath(a: string, b: string): boolean {
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b
}

/**
 * The image directory, created if needed, or null if it is not provably ours:
 * it must be a real directory (not a file, not a junction or symlink) whose
 * resolved location is exactly `<real tmpdir>\devdeck-paste`. Checked on every
 * write because a junction planted there would otherwise send both the write
 * and the prune somewhere else. `realpathSync.native` also expands 8.3 short
 * names, which os.tmpdir() can return, so the returned path is the long form.
 *
 * Two checks, deliberately: lstat reports a junction or symlink as NOT a
 * directory (that is the one tests/clipboardRead.test.ts exercises); the
 * realpath comparison covers reparse points libuv reports as plain
 * directories, such as a volume mount point, which needs admin to create and
 * so is not under test. os.tmpdir() is per-user on Windows (%LOCALAPPDATA%),
 * so the planter would already be this user; the checks keep a stale or
 * hostile entry from turning a paste into a write or delete elsewhere.
 */
function ownImageDir(root: string): string | null {
    mkdirSync(join(root, IMAGE_DIR_NAME), { recursive: true })
    return provenImageDir(root)
}

/** The ownership check alone, for a directory that already exists. Throws if it does not. */
function provenImageDir(root: string): string | null {
    const dir = join(root, IMAGE_DIR_NAME)
    const st = lstatSync(dir)
    if (!st.isDirectory()) return null
    const real = realpathSync.native(dir)
    if (!samePath(real, join(realpathSync.native(root), IMAGE_DIR_NAME))) return null
    return real
}

/**
 * Delete pasted images older than IMAGE_KEEP_MS or beyond the newest
 * IMAGE_KEEP_MAX. Only regular files whose names match what this module
 * writes are considered: anything else in the directory, any subdirectory and
 * any symlink is left alone. Never throws.
 */
export function pruneImages(dir: string, now: number): void {
    let entries: { name: string; mtime: number }[]
    try {
        entries = readdirSync(dir, { withFileTypes: true })
            .filter((d) => d.isFile() && IMAGE_NAME.test(d.name))
            .map((d) => {
                try {
                    const st = lstatSync(join(dir, d.name))
                    return st.isFile() ? { name: d.name, mtime: st.mtimeMs } : null
                } catch {
                    return null
                }
            })
            .filter((e): e is { name: string; mtime: number } => e !== null)
    } catch {
        return
    }
    entries.sort((a, b) => b.mtime - a.mtime)
    entries.forEach((e, i) => {
        if (i < IMAGE_KEEP_MAX && now - e.mtime <= IMAGE_KEEP_MS) return
        try {
            unlinkSync(join(dir, e.name))
        } catch {
            /* in use or already gone; the next paste tries again */
        }
    })
}

/**
 * Prune at launch, so screenshots from earlier sessions do not sit in temp
 * until the next image paste (which may never come). Creates nothing: no
 * directory, no prune. Refuses a directory that is not provably ours, exactly
 * as the write path does. Never throws.
 */
export function pruneOnStartup(root: string = tmpdir(), now: number = Date.now()): void {
    try {
        const dir = provenImageDir(root)
        if (dir) pruneImages(dir, now)
    } catch {
        /* no directory, or unreadable: nothing to prune */
    }
}

/**
 * Write `png` to a fresh file in the image directory. `wx` is O_CREAT|O_EXCL:
 * it never opens an existing file and never follows a planted link, so a name
 * collision or a pre-placed entry fails instead of being overwritten. The
 * random part makes a collision practically impossible anyway. A write that
 * fails after the open removes the partial file - only the file this call
 * created, never a pre-existing one.
 */
function writeImage(png: Buffer, root: string, now: number): string | null {
    const dir = ownImageDir(root)
    if (!dir) return null
    const path = join(dir, `paste-${now}-${randomBytes(6).toString("hex")}.png`)
    const fd = openSync(path, "wx")
    try {
        writeFileSync(fd, png)
        closeSync(fd)
    } catch (e) {
        try {
            closeSync(fd)
        } catch {
            /* already closed */
        }
        try {
            unlinkSync(path)
        } catch {
            /* nothing to remove */
        }
        throw e
    }
    pruneImages(dir, now)
    return path
}

export interface ReadForPasteOpts {
    /** Tests only. Production writes under os.tmpdir(). */
    tempRoot?: string
    now?: number
}

/**
 * Precedence: non-empty text > file list > image > empty. Text over
 * TERMINAL_PASTE_MAX_BYTES UTF-8 bytes is refused, never truncated. Never
 * throws.
 */
export function readForPaste(opts: ReadForPasteOpts = {}): ClipboardPaste {
    const tooLarge = (s: string): boolean => Buffer.byteLength(s, "utf8") > TERMINAL_PASTE_MAX_BYTES
    try {
        const text = clipboard.readText()
        if (text.length > 0) {
            return tooLarge(text) ? { kind: "error", reason: "too-large" } : { kind: "text", text }
        }
        const paths = parseHDrop(clipboard.readBuffer(CF_HDROP))
        if (paths.length) {
            return tooLarge(paths.join(" ")) ? { kind: "error", reason: "too-large" } : { kind: "files", paths }
        }
        const img = clipboard.readImage()
        if (img.isEmpty()) return { kind: "empty" }
        try {
            const { width, height } = img.getSize()
            if (width * height > IMAGE_MAX_PIXELS) return { kind: "error", reason: "image-failed" }
            const png = img.toPNG()
            if (png.length > IMAGE_MAX_BYTES) return { kind: "error", reason: "image-failed" }
            if (png.length <= PNG_SIGNATURE.length || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
                return { kind: "error", reason: "image-failed" }
            }
            const path = writeImage(png, opts.tempRoot ?? tmpdir(), opts.now ?? Date.now())
            return path ? { kind: "image", path } : { kind: "error", reason: "image-failed" }
        } catch (err) {
            console.error("[clipboard] could not save the pasted image:", err)
            return { kind: "error", reason: "image-failed" }
        }
    } catch (err) {
        console.error("[clipboard] read for paste failed:", err)
        return { kind: "error", reason: "unreadable" }
    }
}
