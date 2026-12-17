import type { UsageBucket } from "../../preload/index"

/**
 * The dollar figure for a Usage panel bucket, honest about unpriced tokens.
 *
 * A bucket made only of tokens from models DevDeck has no price for (the
 * retired Claude 3 family, an unrecognisable id) has no figure at all: "$0.00"
 * would read as free. A bucket with some unpriced tokens shows its priced
 * total with a "+", and the tip says what the figure leaves out.
 */
export function bucketCost(b: UsageBucket): { text: string | null; tip?: string } {
    const unpriced = b.unpriced ?? 0
    if (unpriced <= 0) return { text: `$${b.cost.toFixed(2)}` }
    if (unpriced >= b.tokens) {
        return { text: null, tip: "No estimate: every token here is from a model DevDeck has no price for." }
    }
    return {
        text: `$${b.cost.toFixed(2)}+`,
        tip: `Leaves out ${unpriced.toLocaleString("en-US")} tokens from a model DevDeck has no price for.`
    }
}
