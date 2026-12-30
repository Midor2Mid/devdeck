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
const OPTION = /^[❯›»▶>*\s-]*(\d+)[.)]\s+(\S.*)$/
const YES = /^(yes|allow|proceed|approve|continue|run|grant|ok)\b/i
const NO = /^(no|deny|cancel|reject|don'?t|stop|skip|abort)\b/i
// A y/n prompt token: "(y/n)", "[y/n]", "y / n", "(yes/no)".
const YESNO = /(?:^|[\s([])y\s*\/\s*n(?:[)\]]|\b)|\(yes\/no\)/i

/** Wrapped lines a last option may span (a ~46-column phone fit needs 1-2). */
const MAX_WRAP = 2
// An idle shell's prompt: "PS C:\\x>", "user@host:~/x$", "C:\\x>". Never part of
// an option, so it is never joined to one as a "wrap".
const SHELL_PROMPT = /^(PS\s.*>|[A-Za-z]:\\.*>|\S*[@:~]\S*[$#%])\s*$/
// A key-hint footer: "Esc to cancel · Tab to amend", "Enter to confirm".
const KEY_HINT = /\b(esc|enter|tab|ctrl\+\w+|shift\+\w+|↑|↓)\b.*\bto\b/i

/** A line that is TUI chrome, not content: no letter or digit, or a key hint. */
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
export function detectApprovalBlock(tail: string): { prompt: ApprovalPrompt; block: string[] } | null {
    const lines = tail
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
    if (lines.length === 0) return null
    const last = lines[lines.length - 1]

    // --- Numbered menu (Claude Code / Codex permission prompt) ---
    const opts: { num: number; text: string; line: number }[] = []
    lines.forEach((l, i) => {
        const m = l.match(OPTION)
        if (m) opts.push({ num: Number(m[1]), text: m[2].trim(), line: i })
    })
    // Re-join each option with the lines it wrapped onto.
    //
    // An option is not one line: a terminal hard-wraps it at `cols`, and the
    // phone's own `fit()` resizes the host pty to roughly 46 columns on a 390px
    // screen. At that width "3. No, and tell Claude what to do differently
    // (esc)" wraps, the `(esc)` lands on a continuation line that matches no
    // OPTION, and this function used to read the option as truncated - so
    // `escMarker` went false and Deny silently stopped sending Esc and started
    // sending the digit of the No option. Esc rejects and returns; that digit is
    // "No, and tell Claude what to do differently", which is a different thing
    // to do to a live agent, under the same button.
    //
    // Conservative, per this module's contract: a continuation is only a line
    // that sits BETWEEN two options (or after the last one), matches no OPTION
    // itself, and is not a question. Nothing here loosens a gate - the joined
    // text still has to satisfy YES/NO, `live` and the question/marker rule.
    //
    // The LAST option is the one whose "continuation" can be the agent's next
    // output rather than a wrap, so it is held to more: no more than
    // MAX_WRAP lines, never past an option that already ends in its `(esc)`
    // marker (the marker is the end of the option), and never a shell prompt.
    let lastEnd = -1
    for (let k = 0; k < opts.length; k++) {
        const isLast = k + 1 === opts.length
        const from = opts[k].line + 1
        const to = isLast ? lines.length : opts[k + 1].line
        const parts: string[] = []
        let i = from
        for (; i < to; i++) {
            const l = lines[i]
            if (OPTION.test(l) || l.endsWith("?")) break
            if (isLast) {
                const sofar = `${opts[k].text} ${parts.join(" ")}`
                if (parts.length >= MAX_WRAP || /\(esc\)\s*$/i.test(sofar) || SHELL_PROMPT.test(l) || isChrome(l)) break
            }
            parts.push(l)
        }
        if (parts.length > 0) opts[k].text = `${opts[k].text} ${parts.join(" ")}`.trim()
        if (isLast) lastEnd = i
    }
    if (opts.length >= 2) {
        // The options must be the last thing on screen. Below them only the
        // TUI's own chrome may follow -- a box border, a lone pointer glyph, a
        // key-hint line. Anything else (a line of output, a shell prompt) means
        // the agent already moved past the prompt and it is stale. This used to
        // allow ANY two lines, which let "Done." plus an idle shell prompt under
        // an answered menu read as a live question (UX pass 7, item 1).
        const live = lastEnd >= 0 && lines.slice(lastEnd).every(isChrome)
        const yes = opts.find((o) => YES.test(o.text))
        const no = opts.find((o) => NO.test(o.text) || /\(esc\)/i.test(o.text))
        const escMarker = opts.some((o) => /\(esc\)/i.test(o.text))
        // A preceding question ("Do you want to proceed?") or the "(esc)" marker
        // is what separates a real prompt from a numbered list in prose.
        const questionLine = lines.slice(0, opts[0].line).reverse().find((l) => l.endsWith("?"))
        if (live && yes && no && (escMarker || questionLine)) {
            return {
                prompt: {
                    kind: "menu",
                    question: questionLine ?? "Permission requested",
                    approve: String(yes.num), // number key selects+confirms in the TUI
                    deny: escMarker ? "\x1b" : String(no.num) // Esc = the "(esc)" reject option
                },
                block: [...(questionLine ? [questionLine] : []), ...lines.slice(opts[0].line, lastEnd)]
            }
        }
    }

    // --- Simple y/n prompt (raw shell / tools) ---
    if (YESNO.test(last)) {
        return { prompt: { kind: "yesno", question: last, approve: "y\r", deny: "n\r" }, block: [last] }
    }
    return null
}
