import { formatTokens, sumUsage, usageTokens, type CardUsage } from "../../shared/cardUsage"
import { formatCost, type BoardTask } from "./board"

/**
 * Words for the Board's token + cost figures. Pure, so the copy is tested.
 *
 * Every dollar figure says "est." on its face, not only in a tooltip: it is a
 * local list-price estimate, and a subscription user is not billed per token
 * at all. A guess is never shown as a fact.
 */

const PRICE_NOTE =
    "Estimated at public API list prices from a table kept in DevDeck. Not a bill: a subscription plan is not charged per token."

/** What the per-session figure leaves out; both only ever make it lower. */
const SCOPE_NOTE =
    "Counts the card's current session only: work before a /clear or resume, and subagents that write their own transcript, are not included."

/** Some tokens came from a model with no price, so no dollar figure is shown. */
const hasUnpriced = (u: CardUsage): boolean => (u.unpriced ?? 0) > 0

function unpricedLine(u: CardUsage): string {
    return `${(u.unpriced ?? 0).toLocaleString("en-US")} tokens are from a model DevDeck has no price for, so no estimate is shown.`
}

/** The pill on a card: "12k tok · est. $0.42", or tokens alone when part is unpriced. */
export function cardCostText(u: CardUsage): string {
    const tok = `${formatTokens(usageTokens(u))} tok`
    return hasUnpriced(u) ? tok : `${tok} · est. ${formatCost(u.cost)}`
}

function breakdown(u: CardUsage): string {
    const n = (x: number): string => x.toLocaleString("en-US")
    const oneHour = u.cacheCreate1h ?? 0
    const write = oneHour > 0 ? `${n(u.cacheCreate)} cache write (${n(oneHour)} to the 1-hour cache)` : `${n(u.cacheCreate)} cache write`
    return `${n(usageTokens(u))} tokens: ${n(u.input)} input · ${n(u.output)} output · ${n(u.cacheRead)} cache read · ${write}.`
}

/** The pill's tooltip: where the figure comes from, the breakdown, and what it is not. */
export function cardCostTip(u: CardUsage, partial: boolean, running: boolean): string {
    return [
        `This card's own agent session${running ? " so far" : ""}, from its local transcript.`,
        breakdown(u),
        ...(partial ? ["The transcript was too long to read in full, so the real figure is higher than this."] : []),
        SCOPE_NOTE,
        hasUnpriced(u) ? unpricedLine(u) : PRICE_NOTE
    ].join("\n")
}

/**
 * The board's project total over cards whose session was matched. Null when
 * none was, so the board shows nothing rather than "$0".
 */
export function boardCostTotal(
    tasks: BoardTask[],
    projectId: string
): { text: string; tip: string } | null {
    const mine = tasks.filter((t) => t.projectId === projectId)
    const sum = sumUsage(mine.map((t) => t.activity?.usage))
    if (!sum) return null
    const dispatched = mine.filter((t) => t.dispatchedAt).length
    const partial = mine.some((t) => t.activity?.usage && t.activity.partial)
    const cards = sum.cards === 1 ? "1 card" : `${sum.cards} cards`
    const unmatched = dispatched - sum.cards
    return {
        text: `${cardCostText(sum.usage)} on ${cards}`,
        tip: [
            `Total of the agent sessions matched to ${cards} on this board.`,
            ...(unmatched > 0
                ? [
                      `${unmatched} dispatched ${unmatched === 1 ? "card has" : "cards have"} no counted session yet and ${unmatched === 1 ? "is" : "are"} not included.`
                  ]
                : []),
            ...(partial ? ["Some transcripts were too long to read in full, so the real figure is higher."] : []),
            hasUnpriced(sum.usage) ? unpricedLine(sum.usage) : PRICE_NOTE
        ].join("\n")
    }
}
