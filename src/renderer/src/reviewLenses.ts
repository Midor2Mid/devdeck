export interface Lens {
    id: string
    label: string
    /** The concern this reviewer focuses on (embedded verbatim in the prompt). */
    focus: string
}

export const LENSES: Lens[] = [
    {
        id: "correctness",
        label: "Correctness",
        focus: "correctness bugs, logic errors, and unhandled edge cases"
    },
    {
        id: "security",
        label: "Security",
        focus: "security vulnerabilities (injection, auth/authz, unsafe input, leaked secrets)"
    },
    {
        id: "dotnet",
        label: ".NET idioms",
        focus: "C#/.NET best practices, idioms, async/dispose correctness, and API misuse"
    },
    {
        id: "performance",
        label: "Performance",
        focus: "performance problems (N+1 queries, needless allocations, hot-path inefficiencies)"
    },
    {
        id: "tests",
        label: "Tests",
        focus: "missing or weak test coverage for the changed behavior"
    }
]

export const DEFAULT_LENSES = ["correctness", "security"]

/** File types a .NET reviewer has something to say about. */
const DOTNET_FILE = /\.(cs|csx|fs|fsx|vb|csproj|fsproj|vbproj|sln|props|targets|razor|cshtml|xaml)$/i

/**
 * The lenses worth offering for these changes.
 *
 * The panel offered ".NET idioms" on a JavaScript repo (audit2 NEWUSER-5): a
 * paid reviewer pointed at a language that is not there. The .NET lens now
 * needs a .NET file among the changes. When the file list could not be read
 * (`null`) every lens stays: hiding one on the strength of a failed read would
 * be the app deciding on evidence it does not have.
 */
export function lensesFor(changedPaths: string[] | null): Lens[] {
    if (changedPaths === null) return LENSES
    const dotnet = changedPaths.some((p) => DOTNET_FILE.test(p))
    return LENSES.filter((l) => l.id !== "dotnet" || dotnet)
}

/**
 * Build the prompt for one review lens. The agent reads the repo's uncommitted
 * changes itself (no huge diff piped in) and reports concrete, located findings.
 */
export function reviewPrompt(lens: Lens): string {
    return (
        `Run \`git diff HEAD\` to see the uncommitted changes in this repository, ` +
        `then review ONLY those changes with a focus on ${lens.focus}. ` +
        `Report concrete findings as a short list, each with a file:line reference and ` +
        `a one-line explanation. Do not edit any files — this is a review only. ` +
        `If you find nothing in your area, say so briefly.`
    )
}
