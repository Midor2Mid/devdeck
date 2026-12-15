import { useSettings } from "../settings"
import { Icon, type IconName } from "./Icon"
import { clickFoundNoClaude, leakCopy, type Attempt, type ViewState } from "../ideas"
import type { IdeasReport, IdeasStatus } from "../../../shared/ideas"

/**
 * The `.notice-bar` grammar (DESIGN.md): `--bg-2`, a `--border-strong` stripe,
 * a `--muted` glyph and the sentence. Never `--danger`; an action only where
 * the spec gives the state one.
 */
export function NoticeBar({
    icon,
    head,
    children,
    action
}: {
    icon: IconName
    head: string
    children?: React.ReactNode
    action?: { label: string; onClick: () => void }
}): JSX.Element {
    return (
        <div className="notice-bar ideas-notice" role="status">
            <Icon name={icon} size={16} />
            <div className="notice-bar-text">
                <div className="ideas-notice-head">{head}</div>
                {children}
            </div>
            {action && (
                <button type="button" className="notice-bar-action" onClick={action.onClick}>
                    {action.label}
                </button>
            )}
        </div>
    )
}

const PATH_TAIL =
    "Ideas runs use your own claude sign-in, so DevDeck can't generate a report without it. Once claude is on your PATH, restart DevDeck."
const NPM_TAIL =
    "DevDeck starts claude without a shell, and couldn't work out how to start this npm install that way. Install the native Claude Code build (run claude install in a terminal), then restart DevDeck."

/**
 * Spec §6's state block for the shown report: A's first-run panel, B–E's
 * notice bars, F's "nothing made it" and G's incomplete bar. H draws nothing.
 */
export function IdeasStateBlock({
    state,
    report,
    attempt,
    claude,
    onGenerate,
    onRunDetails,
    onSettings
}: {
    state: ViewState
    report: IdeasReport | undefined
    attempt: Attempt | null
    claude: IdeasStatus["claude"]
    onGenerate: () => void
    onRunDetails: () => void
    onSettings: () => void
}): JSX.Element | null {
    const autoOn = useSettings((s) => s.ideas.enabled)

    switch (state) {
        case "A":
            return (
                <div className="ideas-first">
                    <div className="ideas-heading">No ideas report yet</div>
                    <p className="ideas-first-body">
                        A run reads how you use DevDeck — and your recent prompts, if you allow it — then four agents
                        propose features and two reviewers pick at most five. Nothing is built: accepting an idea only
                        adds a card to your Task board.
                    </p>
                    <p className="ideas-facts">Uses up to 8 Claude sessions on your own plan.</p>
                    {autoOn ? (
                        <p className="ideas-first-body">DevDeck also runs this by itself about once a day.</p>
                    ) : (
                        <p className="ideas-first-body">
                            Automatic runs are off.{" "}
                            <button type="button" className="btn-min" onClick={onSettings}>
                                Settings
                            </button>
                        </p>
                    )}
                    <div>
                        <button
                            type="button"
                            className="accent"
                            data-tip="Start a run now. It uses up to 8 Claude sessions on your own plan."
                            onClick={onGenerate}
                        >
                            Generate now
                        </button>
                    </div>
                </div>
            )
        case "B":
            // claude IS on PATH as an npm install: never say it isn't.
            if (claude === "unsupported") {
                return (
                    <NoticeBar
                        icon="help"
                        head={
                            clickFoundNoClaude(attempt, claude)
                                ? "claude is installed through npm, and DevDeck couldn't start it when you pressed Generate now, so no report was made."
                                : "claude is installed through npm, and DevDeck couldn't start it."
                        }
                    >
                        <p>{NPM_TAIL}</p>
                    </NoticeBar>
                )
            }
            return (
                <NoticeBar
                    icon="help"
                    head={
                        clickFoundNoClaude(attempt, claude)
                            ? "DevDeck looked for claude when you pressed Generate now and didn't find it on your PATH, so no report was made."
                            : "Claude Code was not found on your PATH."
                    }
                >
                    <p>{PATH_TAIL}</p>
                </NoticeBar>
            )
        case "C": {
            // Legacy: only a report written before the leak check switched to
            // redact-and-continue (2026-12-15) reaches this state.
            const leak = report?.stages.find((s) => s?.stage === "leak")
            const { section, names } = leakCopy(leak?.note)
            return (
                <NoticeBar icon="shield" head="Stopped before the brief was shared">
                    <p>
                        {section ? `The ${section} section of the brief mentioned ` : "The brief mentioned "}
                        {names} DevDeck treats as private — a project, a folder under <code>~/.claude/projects</code>, or
                        your own name — so the run stopped there. The brief never reached the agents that propose ideas,
                        and nothing went to web search.
                    </p>
                    <p className="idea-muted">
                        Briefs aren't kept, so DevDeck can't show which name matched. A new run writes a new brief.
                        {section?.includes("conversations") &&
                            " If this keeps happening, turning off Include my agent conversations keeps your prompts out of the brief."}
                    </p>
                </NoticeBar>
            )
        }
        case "D":
            return (
                <NoticeBar icon="user" head="Claude Code isn't signed in">
                    <p>
                        Ideas runs use your own claude sign-in, and claude reported that it isn't signed in. Run claude in
                        a terminal and sign in, then press Generate now.
                    </p>
                </NoticeBar>
            )
        case "E":
            return (
                <NoticeBar icon="help" head="This run made no ideas">
                    {report?.incomplete.map((l, i) => <p key={i}>{l}</p>)}
                </NoticeBar>
            )
        case "F":
            return (
                <div className="ideas-first">
                    <div className="ideas-heading">No idea met the bar this time</div>
                    <p className="ideas-first-body">
                        {report && report.dropped.length > 0
                            ? "Ideas need evidence from your usage, your conversations or a cited source, and must fit DevDeck. Every idea in this run was dropped — the reasons are under Considered and dropped."
                            : "No proposer returned an idea backed by evidence."}
                    </p>
                </div>
            )
        case "G":
            return (
                <NoticeBar icon="help" head="This report is incomplete" action={{ label: "Run details", onClick: onRunDetails }}>
                    {report?.incomplete.map((l, i) => <p key={i}>{l}</p>)}
                </NoticeBar>
            )
        default:
            return null
    }
}
