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

/** The pill on a card: "12k tok · est. $0.42". */
export function cardCostText(u: CardUsage): string {
    return `${formatTokens(usageTokens(u))} tok · est. ${formatCost(u.cost)}`
}

/** The pill's tooltip: where the figure comes from, the breakdown, and what it is not. */
export function cardCostTip(u: CardUsage, partial: boolean, running: boolean): string {
    const n = (x: number): string => x.toLocaleString("en-US")
    return [
        `This card's own agent session${running ? " so far" : ""}, from its local transcript.`,
        `${n(usageTokens(u))} tokens: ${n(u.input)} input · ${n(u.output)} output · ${n(u.cacheRead)} cache read · ${n(u.cacheCreate)} cache write.`,
        ...(partial ? ["The transcript was too long to read in full, so the real figure is higher than this."] : []),
        PRICE_NOTE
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
        text: `${formatTokens(usageTokens(sum.usage))} tok · est. ${formatCost(sum.usage.cost)} on ${cards}`,
        tip: [
            `Total of the agent sessions matched to ${cards} on this board.`,
            ...(unmatched > 0
                ? [
                      `${unmatched} dispatched ${unmatched === 1 ? "card has" : "cards have"} no matched session and ${unmatched === 1 ? "is" : "are"} not counted.`
                  ]
                : []),
            ...(partial ? ["Some transcripts were too long to read in full, so the real figure is higher."] : []),
            PRICE_NOTE
        ].join("\n")
    }
}
