/**
 * A fix for Windows PowerShell's line editor after a terminal resize
 * (audit2 TERMINAL-5).
 *
 * PSReadLine 2.0 (the version Windows PowerShell 5.1 ships with) remembers
 * where its input starts as a column and row (`_initialX`, `_initialY`). When
 * the console gets wider it reduces the column modulo the new width, which is
 * wrong whenever the prompt was drawn while the pane was narrower: the next
 * keystroke is drawn on top of the prompt. Measured in DevDeck: prompt drawn at
 * 60 columns ending at column 77, widened to 121, typing landed at column 17
 * (`ESC[2;17H`). ConPTY itself puts the cursor in the right place; only
 * PSReadLine's remembered origin is stale.
 *
 * The fix runs inside the shell, so no keystroke is ever sent: a
 * `PowerShell.OnIdle` handler, which PSReadLine raises about every 300 ms
 * while it waits for a key at the prompt, and only then. When the width has
 * changed it re-derives the origin from the console's real cursor minus the
 * cells typed before it. A command that is running never sees it. The handler
 * acts only for PSReadLine below 2.2, uses PSReadLine's private fields through
 * reflection, and does nothing if they are missing or anything throws.
 *
 * Known limit: a key typed within about 300 ms of the resize, before the
 * handler runs, still lands where PSReadLine 2.0 puts it.
 */

/** The handler, registered once at shell start. */
export const PS_RESIZE_FIX = `$null = Register-EngineEvent -SourceIdentifier PowerShell.OnIdle -SupportEvent -Action {
    try {
        if ($null -eq $script:ddOn) {
            $m = Get-Module PSReadLine
            $script:ddOn = ($null -ne $m) -and ($m.Version -lt [version]'2.2')
        }
        if (-not $script:ddOn) { return }
        $ui = $Host.UI.RawUI
        $w = $ui.BufferSize.Width
        if ($null -eq $script:ddW) { $script:ddW = $w; return }
        if ($w -eq $script:ddW) { return }
        $script:ddW = $w
        $t = [Microsoft.PowerShell.PSConsoleReadLine]
        $fi = [Reflection.BindingFlags]'NonPublic,Instance'
        $s = $t.GetField('_singleton', [Reflection.BindingFlags]'NonPublic,Static').GetValue($null)
        $cur = $t.GetField('_current', $fi).GetValue($s)
        $before = $t.GetField('_buffer', $fi).GetValue($s).ToString().Substring(0, $cur)
        if ($before.Contains([string][char]10)) { return }
        $pos = $ui.CursorPosition
        $at = $pos.Y * $w + $pos.X - $ui.LengthInBufferCells($before)
        if ($at -lt 0) { return }
        $t.GetField('_initialX', $fi).SetValue($s, [int]($at % $w))
        $t.GetField('_initialY', $fi).SetValue($s, [int][math]::Floor($at / $w))
    } catch { }
}`

/** True for Windows PowerShell's executable, by file name, any folder or case. */
export function isWindowsPowerShell(file: string): boolean {
    const base = file.replace(/^"|"$/g, "").split(/[\\/]/).pop() ?? ""
    return base.toLowerCase() === "powershell.exe" || base.toLowerCase() === "powershell"
}

/**
 * Whether the arguments already tell PowerShell what to run (a command, a
 * script file, an encoded command) or make it non-interactive. PowerShell
 * accepts any unique prefix of a parameter name, so `-c` and `-Com` count.
 */
function runsSomething(args: string[]): boolean {
    return args.some((raw) => {
        if (!/^[-/]/.test(raw)) return false
        const a = raw.slice(1).toLowerCase().split(":")[0]
        if (a === "") return true
        if ("command".startsWith(a) || "file".startsWith(a)) return true
        // `-e` is EncodedCommand; `-ex…` is ExecutionPolicy, which runs nothing.
        if (a === "ec" || "encodedcommand".startsWith(a)) return true
        return a.length >= 4 && "noninteractive".startsWith(a)
    })
}

/**
 * The arguments to start a shell with: unchanged, unless it is an interactive
 * Windows PowerShell, which gets the resize handler as a startup command.
 */
export function withResizeFix(file: string, args: string[], platform: NodeJS.Platform = process.platform): string[] {
    if (platform !== "win32" || !isWindowsPowerShell(file) || runsSomething(args)) return args
    const encoded = Buffer.from(PS_RESIZE_FIX, "utf16le").toString("base64")
    return [...args, "-NoExit", "-EncodedCommand", encoded]
}
