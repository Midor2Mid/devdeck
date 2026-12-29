import { execFile } from "child_process"
import { dirname } from "path"
import { system32Exe } from "./sysExe"
import { normalizeFamily, type InstalledFonts } from "../shared/fontNames"

/**
 * Which font families Windows has registered, for the Settings note under the
 * terminal's Font family field.
 *
 * Read from the two `Fonts` keys with reg.exe, never PowerShell: the AV on the
 * author's machine kills powershell.exe children. HKLM is the machine's fonts;
 * HKCU holds per-user installs (the default since Windows 10 1809 for a font
 * installed without admin), and is often absent - so HKCU failing is not a
 * failure, while HKLM failing means we cannot say anything and report unknown.
 */
const KEYS = [
    "HKLM\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts",
    "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts"
]

/**
 * Value lines of `reg query <key>` (no /s), e.g.
 *
 *     Cascadia Mono Regular (TrueType)    REG_SZ    CascadiaMono.ttf
 *
 * The name can hold single spaces, so the column break is the run of 4 spaces
 * before the type. Subkey lines (`HKEY_...`) and the header do not match.
 */
const VALUE_LINE = /^ {4}(.+?) {4}REG_(?:SZ|EXPAND_SZ) {4}/

/**
 * Family names from one `reg query` listing, normalised (see fontNames.ts).
 *
 * A value name is a face, sometimes several: `MS Gothic & MS UI Gothic & MS
 * PGothic (TrueType)` is one .ttc carrying three families. The trailing
 * `(TrueType)` / `(OpenType)` / `(All res)` / `(120)` tag and a bitmap font's
 * size list (`Courier 10,12,15`) are not part of any family name.
 */
export function parseFontRegistry(stdout: string): string[] {
    const out = new Set<string>()
    for (const line of stdout.split(/\r?\n/)) {
        const m = VALUE_LINE.exec(line)
        if (!m) continue
        let name = m[1].trim()
        // Repeated: `Courier 10,12,15 (120)` carries both kinds of suffix.
        for (;;) {
            const next = name.replace(/\s*\([^()]*\)\s*$/, "").replace(/\s+\d+(?:,\d+)*$/, "")
            if (next === name) break
            name = next
        }
        for (const part of name.split("&")) {
            const fam = normalizeFamily(part)
            if (fam) out.add(fam)
        }
    }
    return [...out].sort()
}

function query(exe: string, key: string): Promise<string | null> {
    return new Promise((resolve) => {
        try {
            execFile(
                exe,
                ["query", key],
                { cwd: dirname(exe), encoding: "utf8", windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 },
                (err, stdout) => resolve(err ? null : stdout)
            )
        } catch {
            resolve(null)
        }
    })
}

/**
 * Read both keys. Exported with its dependencies injectable so the HKLM/HKCU
 * failure rules are testable without a registry.
 */
export async function readInstalledFonts(
    exe: string | null,
    run: (exe: string, key: string) => Promise<string | null> = query
): Promise<InstalledFonts> {
    if (!exe) return { state: "unknown" }
    const [machine, user] = await Promise.all(KEYS.map((k) => run(exe, k)))
    if (machine === null) return { state: "unknown" }
    const families = new Set(parseFontRegistry(machine))
    if (user !== null) for (const f of parseFontRegistry(user)) families.add(f)
    return { state: "known", families: [...families].sort() }
}

// Only a known answer is kept: an unknown one (reg.exe blocked for a moment)
// is asked again next time rather than pinned for the life of the process.
// A font installed while DevDeck runs shows up after a restart.
let cached: Promise<InstalledFonts> | null = null

/** The installed families, cached once known. Unknown off Windows. */
export function installedFonts(platform: NodeJS.Platform = process.platform): Promise<InstalledFonts> {
    if (platform !== "win32") return Promise.resolve({ state: "unknown" })
    if (cached) return cached
    const p = readInstalledFonts(system32Exe("reg"))
    cached = p
    void p.then((r) => {
        if (r.state === "unknown" && cached === p) cached = null
    })
    return p
}
