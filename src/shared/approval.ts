// Detect and classify a pending permission prompt in an agent's recent terminal
// output, so the Overview can offer one-click Approve / Deny without opening the
// session. Deliberately CONSERVATIVE: returns null unless the tail clearly ends in
// a known prompt shape, because acting on a wrong guess sends the wrong keystroke
// to a live agent.
//
// This module only CLASSIFIES. The rule about when it is safe to act on a match
// — only for a session already flagged "attention"/"waiting" — belongs to the
// caller's gate.
//
// For approvals there is now exactly ONE caller that classifies: `refreshDecision`
// in main (main/decisions.ts), which holds that gate. Every surface that offers
// Approve / Deny — the Mission tile and the Overview row via `promptFor`
// (missionTail.ts), and the paired phone — reads main's answer instead of running
// this itself, so one prompt cannot be described two ways. `promptFor` keeps the
// same status gate as a display-side check; both gates are tested and neither may
// be removed.
//
// The one other caller is store.ts's board-evidence check, which asks a different
// question — "is this quiet agent blocked rather than finished?" — and is not a
// surface that acts on the answer.

export interface ApprovalPrompt {
    kind: "menu" | "yesno"
    /** Best-effort question text to show on the card. */
    question: string
    /** Keystroke(s) to send to accept. */
    approve: string
    /** Keystroke(s) to send to reject. */
    deny: string
}

// A numbered option line, tolerant of a leading pointer glyph / bullet / spaces:
//   "❯ 1. Yes"   "  2. No, and tell Claude… (esc)"   "3) Allow"
const OPTION = /^[❯›»▶>*●\s-]*(\d+)[.)]\s+(\S.*)$/
const YES = /^(yes|allow|proceed|approve|continue|run|grant|ok)\b/i
const NO = /^(no|deny|cancel|reject|don'?t|stop|skip|abort)\b/i
// A y/n prompt token that ENDS its line: "(y/n)", "[y/N]", "y / n", "(yes/no)",
// optionally followed by ":" or "?". A line where anything follows the token -
// "Overwrite? (y/n) y", the echoed answer - is not a question still waiting.
const YESNO = /(?:^|[\s([])(?:y\s*\/\s*n|yes\/no)[)\]]?\s*[:?]?$/i

/** Wrapped lines one option may span (a ~46-column phone fit needs 1-2). */
const MAX_WRAP = 2
/** Chrome lines that may sit under the options: a border and a key-hint footer. */
const MAX_TRAIL = 2
// An idle shell's prompt: "PS C:\x>", "user@host:~/x$", "C:\x>". Never part of
// an option, so it is never joined to one as a "wrap".
// Also a bare prompt marker ("$", "#", "%", ">", "›", "❯"): a shell's or an
// agent composer's input row. Under a menu it proves the menu is over. The one
// exception, a bare unframed "❯" repainted under a ❯-pointer menu, is decided
// in finalMenu, not here.
const SHELL_PROMPT = /^(PS\s.*>|[A-Za-z]:\\.*>|\S*[@:~]\S*[$#%]|[$#%>›❯])\s*$/
// A key-hint footer, matched as the WHOLE line: "Esc to cancel",
// "Esc to cancel · Tab to amend", and Codex's "Press enter to confirm or esc to
// cancel". Anchored, because a loose "a key word, then 'to'" let ordinary
// output ("Press enter to continue the build") count as chrome, and chrome
// under a menu is what keeps a stale menu reading live. "Press" and "or" are
// only accepted around a full key + "to" + chrome-verb hint, so the verbs stay
// the gate.
const HINT = String.raw`(?:press\s+)?(?:esc|enter|tab|space|ctrl\+\w+|shift\+\w+|↑\s*/?\s*↓|←\s*/?\s*→)\s+to\s+(?:cancel|confirm|amend|select|navigate|explain|go back|edit|add(?: \w+){0,2})`
const KEY_HINT = new RegExp(`^${HINT}(?:(?:\\s*[·•|,]\\s*|\\s+or\\s+)${HINT})*$`, "i")

// A box frame's vertical edge (Gemini CLI draws its prompt inside one).
const FRAME_EDGE = /^[│┃║]\s*|\s*[│┃║]$/g

/**
 * One terminal row as the classifier reads it: trimmed, with a box frame's
 * vertical edges removed; "" only when nothing is left (a blank or edge-only
 * row). Nothing else is dropped here: what is shown as context and what
 * decides staleness both read these rows. Repaint noise is judged in
 * finalMenu, under the options only.
 *
 * Exported so main can count rows the same way when it locates a prompt in
 * the stream (decisions.ts): the two must agree on which rows exist.
 */
export function promptRow(raw: string): string {
    return raw.trim().replace(FRAME_EDGE, "").trim()
}

/**
 * A bare, unframed "❯": ConPTY repainting a moved selection arrow with a lone
 * cursor-address, which tail.ts turns into a row of its own. Kept as chrome,
 * three arrow presses pushed a live menu past MAX_TRAIL. Only this exact row
 * is noise, and only under a menu whose options use ❯ as their pointer; a
 * framed "│ ❯ │" or a bare ">" is a composer or shell prompt and means stale.
 */
const REPAINT_POINTER = "❯"

/** A line that is TUI chrome, not content: no letter or digit, or a key-hint footer. */
function isChrome(l: string): boolean {
    return !/[\p{L}\p{N}]/u.test(l) || KEY_HINT.test(l)
}

export function detectApproval(tail: string): ApprovalPrompt | null {
    return detectApprovalBlock(tail)?.prompt ?? null
}

/**
 * The prompt plus the screen lines it was read from: the question (when there
 * is one) and every option line, as they appear in the tail. Main uses the
 * block to remember a prompt it has had answered by the prompt's own text,
 * not by the whole screen around it, which changes with every new line.
 */
/** How many screen lines above a prompt describe what it asks about. */
const CONTEXT_LINES = 2

/**
 * The lines directly above row `top` (the question, or the first option):
 * what the prompt is asking about - "Edit file src/a.ts", the command. Taken
 * here, from the one parse that found the menu, so no surface re-parses the
 * tail and picks a different (earlier) numbered list. `cut` says lines above
 * these were left out.
 */
function contextAbove(lines: string[], top: number): { context: string[]; contextCut: boolean } {
    const from = Math.max(0, top - CONTEXT_LINES)
    return { context: lines.slice(from, top), contextCut: from > 0 }
}

export interface ApprovalBlock {
    prompt: ApprovalPrompt
    /** The question and option rows as drawn (the y/n line for a y/n prompt). */
    block: string[]
    context: string[]
    contextCut: boolean
    /**
     * How many rows (non-empty by `promptRow`), counted from the END of the tail, start at the
     * prompt's top row (the question, or option 1, or the y/n line). Main uses
     * it to find where that row begins in the stream. A count, not the row's
     * text: a text search finds the row inside any later line that quotes it.
     */
    linesFromTop: number
}

export function detectApprovalBlock(tail: string): ApprovalBlock | null {
    const rows = tail
        .split("\n")
        .map((r) => ({ row: promptRow(r), noise: r.trim() === REPAINT_POINTER }))
        .filter((r) => r.row)
    const lines = rows.map((r) => r.row)
    if (lines.length === 0) return null

    // --- Numbered menu (Claude Code / Codex permission prompt) ---
    const menu = finalMenu(lines, rows.map((r) => r.noise))
    if (menu) {
        const { opts, question, top } = menu
        const yes = opts.find((o) => YES.test(o.text))
        const no = opts.find((o) => NO.test(o.text) || /\(esc\)/i.test(o.text))
        const escMarker = opts.some((o) => /\(esc\)/i.test(o.text))
        // A question directly above the menu, or the "(esc)" marker, is what
        // separates a real prompt from a numbered list in prose.
        if (yes && no && (escMarker || question)) {
            return {
                prompt: {
                    kind: "menu",
                    question: question ?? "Permission requested",
                    approve: String(yes.num), // number key selects+confirms in the TUI
                    deny: escMarker ? "\x1b" : String(no.num) // Esc = the "(esc)" reject option
                },
                // The question and the option rows as drawn, unjoined: output
                // that followed cannot change what this prompt was.
                block: [...(question ? [question] : []), ...opts.map((o) => o.raw)],
                ...contextAbove(lines, top),
                linesFromTop: lines.length - top
            }
        }
        return null
    }

    // --- Simple y/n prompt (raw shell / tools) ---
    const last = lines[lines.length - 1]
    if (YESNO.test(last)) {
        return {
            prompt: { kind: "yesno", question: last, approve: "y\r", deny: "n\r" },
            block: [last],
            ...contextAbove(lines, lines.length - 1),
            linesFromTop: 1
        }
    }
    return null
}

interface MenuOption {
    num: number
    /** The option's text, joined with the rows it wrapped onto. */
    text: string
    /** The option's own row, unjoined. */
    raw: string
}

/**
 * The ONE menu that ends the tail, or null when the tail does not end in one.
 *
 * Isolated rather than "every numbered line in the window": two menus in one
 * window (the one just answered, then the next) used to be read as one, so the
 * question could come from the first, Approve from one and Deny from the other.
 * Here the menu is walked back from its last option while the numbers count
 * down by one, and must reach option 1; the question is the line directly
 * above it.
 *
 * Wraps. A terminal hard-wraps an option at `cols` (the phone's fit makes that
 * about 46), and a wrapped "(esc)" read as no marker made Deny send a digit
 * instead of Esc. A row BETWEEN two options that is not itself an option, a
 * question or a shell prompt is the upper option's wrap (at most MAX_WRAP).
 * Below the LAST option a row is a wrap only if it completes that option's
 * "(esc)" marker; anything else there could just as well be what the agent
 * printed after the menu was answered, and is treated as exactly that.
 *
 * Under the options only TUI chrome may follow: at most MAX_TRAIL rows of
 * border, lone glyph or key-hint footer. Any other row means the agent has
 * moved past the prompt, and it is stale.
 */
function finalMenu(lines: string[], noise: boolean[]): { opts: MenuOption[]; question: string | null; top: number } | null {
    // Skip trailing chrome, then the last option's (esc)-completing wrap.
    // A shell/composer prompt row there means stale; a repainted pointer is
    // free (checked against the options' own pointer below).
    let end = lines.length
    let trail = 0
    let repaints = 0
    while (end > 0 && !OPTION.test(lines[end - 1])) {
        const l = lines[end - 1]
        if (noise[end - 1]) repaints++
        else if (SHELL_PROMPT.test(l)) return null
        else if (!isChrome(l) || ++trail > MAX_TRAIL) break
        end--
    }
    if (trail > MAX_TRAIL) return null
    let lastIdx = end - 1
    const tailWrap: string[] = []
    while (lastIdx >= 0 && !OPTION.test(lines[lastIdx])) {
        tailWrap.unshift(lines[lastIdx])
        if (tailWrap.length > MAX_WRAP) return null
        lastIdx--
    }
    if (lastIdx < 0) return null
    const lastMatch = lines[lastIdx].match(OPTION)!
    if (tailWrap.length > 0) {
        const own = lastMatch[2].trim()
        const joined = `${own} ${tailWrap.join(" ")}`
        const ok =
            !/\(esc\)\s*$/i.test(own) &&
            /\(esc\)\s*$/i.test(joined) &&
            tailWrap.every((l) => !l.endsWith("?") && !SHELL_PROMPT.test(l))
        if (!ok) return null
    }

    const opts: MenuOption[] = [
        { num: Number(lastMatch[1]), text: [lastMatch[2].trim(), ...tailWrap].join(" "), raw: lines[lastIdx] }
    ]
    let i = lastIdx - 1
    let wrap: string[] = []
    while (opts[0].num > 1 && i >= 0) {
        const l = lines[i]
        const m = l.match(OPTION)
        if (m) {
            if (Number(m[1]) !== opts[0].num - 1) return null
            // "(esc)" ends an option, so nothing after it is its wrap.
            if (wrap.length > 0 && /\(esc\)\s*$/i.test(m[2])) return null
            opts.unshift({ num: Number(m[1]), text: [m[2].trim(), ...wrap].join(" "), raw: l })
            wrap = []
        } else {
            if (l.endsWith("?") || SHELL_PROMPT.test(l) || wrap.length >= MAX_WRAP) return null
            wrap.unshift(l)
        }
        i--
    }
    if (opts[0].num !== 1 || opts.length < 2 || wrap.length > 0) return null
    if (repaints > 0 && !opts.some((o) => o.raw.startsWith(REPAINT_POINTER))) return null
    // `i` is the row above option 1: the question when it is one.
    const above = i >= 0 ? lines[i] : ""
    const question = above.endsWith("?") ? above : null
    return { opts, question, top: question ? i : i + 1 }
}
