/**
 * DevDeck's own words, one honest line each.
 *
 * A first-run user met "Mission", "Lenses", "Dispatch", "Pipelines", "worktree"
 * and "BYPASS" with nothing anywhere saying what they were (audit2 NEWUSER-14).
 * This is the one list: the Help → Glossary window renders all of it, and the
 * places those words appear read their tooltip from here by id, so the two can
 * never say different things.
 *
 * Each line states what the thing DOES, including when it starts a paid agent
 * session - that is the fact a stranger most needs before clicking. Nothing
 * here may describe behaviour the code does not have; if a feature changes,
 * change its line.
 */
export interface Term {
    id: string
    word: string
    means: string
}

export const GLOSSARY: Term[] = [
    {
        id: "mission",
        word: "Mission",
        means: "The overview of all your projects: running agent sessions, uncommitted changes and listening ports (Ctrl+1)."
    },
    {
        id: "liveboard",
        word: "Live board",
        means: "Every terminal from every project on one screen, so you can watch several agents at once."
    },
    {
        id: "atrest",
        word: "Projects at rest",
        means: "Projects with no agent session running. Plain shells and dev servers may still be running there."
    },
    {
        id: "agent",
        word: "Agent session",
        means: "A terminal running an AI coding CLI (Claude, Codex, Gemini). It uses your own account or plan with that provider."
    },
    {
        id: "bypass",
        word: "BYPASS",
        means: "An agent started with its permission prompts turned off: it can run commands and edit files without asking you."
    },
    {
        id: "worktree",
        word: "Worktree",
        means: "A second checkout of the same git repo in its own folder and branch, so an agent can work without touching your files."
    },
    {
        id: "lenses",
        word: "Review with agents (lenses)",
        means: "Starts one agent session per lens you tick (correctness, security, tests…) to review your uncommitted changes."
    },
    {
        id: "dispatch",
        word: "Dispatch",
        means: "Starts an agent session on a task card, choosing the agent by your routing rules in Settings → Startup commands."
    },
    {
        id: "pipelines",
        word: "Pipelines",
        means: "A saved series of prompts sent to agent sessions one step at a time, each waiting for the last to finish. Set up in Settings → Pipelines."
    },
    {
        id: "context",
        word: "Agent context files",
        means: "The instruction files agents read at the project root: CLAUDE.md, AGENTS.md and GEMINI.md."
    },
    {
        id: "snippets",
        word: "Snippets",
        means: "Reusable text from Settings → Snippets, inserted with /name in the prompt composer or from the editor's Snippet… menu."
    },
    {
        id: "ideas",
        word: "Ideas",
        means: "Suggestions for what to build next, generated from how you use DevDeck. Turned on and off in Settings → Ideas."
    },
    {
        id: "mcp",
        word: "MCP",
        means: "Model Context Protocol: extra tools for agents. DevDeck edits the project's .mcp.json and has its own MCP server, off by default."
    },
    {
        id: "remote",
        word: "Remote (mobile)",
        means: "An optional server, off by default, that lets your phone view and drive your terminals after pairing with a token."
    },
    {
        id: "proxy",
        word: "Proxy",
        means: "Corporate proxy settings passed to newly opened terminals and the tools they run (npm, git, gh)."
    }
]

const BY_ID = new Map(GLOSSARY.map((t) => [t.id, t] as const))

/** The one-line explanation for a word, for a `data-tip` where it appears. */
export function glossaryTip(id: string): string {
    const t = BY_ID.get(id)
    // A missing id is a programming error; failing loud in tests beats a blank tip.
    if (!t) throw new Error(`glossary: no term "${id}"`)
    return t.means
}
