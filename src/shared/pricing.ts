/**
 * Local list-price table for estimating what agent tokens cost. Pure: no fs,
 * no network, no billing calls. Shared so main (the Usage dashboard) and the
 * Board's per-card figure price a token the same way.
 *
 * Every figure here is an ESTIMATE at Anthropic first-party list prices. It
 * is not a bill: a subscription plan bills nothing per token, Bedrock and
 * Vertex price separately, and a long-context or fast-mode surcharge is not
 * modelled. Every surface that shows a figure from here labels it "est.".
 *
 * Prices checked 2026-12-17 against the model table bundled with the Claude
 * API skill (itself cached 2026-11-03). Where that table states a cache-read
 * price it is used as given; otherwise cache read is 0.1x input. Cache WRITE
 * is 1.25x input (the 5-minute write) for every model: no newer figure was
 * available to check it against.
 */

export interface Rate {
    input: number
    output: number
    cacheRead: number
    cacheCreate: number
}

/** One record of token usage, as the transcripts carry it. */
export interface UsageTokens {
    model: string
    input: number
    output: number
    cacheRead: number
    cacheCreate: number
}

/** USD per million tokens: list pricing, cache read at 0.1x input unless stated, cache write at 1.25x. */
function rate(input: number, output: number, cacheRead: number = input * 0.1): Rate {
    return { input, output, cacheRead, cacheCreate: input * 1.25 }
}

/**
 * List pricing per model id, not per family.
 *
 * Pricing is not a property of the word "opus" — Opus 4 and 4.1 billed at
 * $15/$75, Opus 4.5 through 5 at $5/$25, and Opus 5.5 at $4/$20. A family-wide
 * table priced this machine's week at $14,672 when the correct list figure was
 * $2,484: three times over on rates, on top of the 1.9x from counting stream
 * rows twice (see `parseUsageLines`). Keyed by id, an old model keeps its old
 * price and a new one cannot silently inherit it.
 */
export const MODEL_RATES: Record<string, Rate> = {
    "fable-5-2": rate(8, 40, 0.2),
    "fable-5-1": rate(10, 50),
    "fable-5": rate(10, 50),
    "opus-5-5": rate(4, 20, 0.2),
    "opus-5": rate(5, 25),
    "opus-4-8": rate(5, 25),
    "opus-4-7": rate(5, 25),
    "opus-4-6": rate(5, 25),
    "opus-4-5": rate(5, 25),
    // Opus 4 and 4.1 are the expensive generation, and stay that way.
    "opus-4-1": rate(15, 75),
    "opus-4": rate(15, 75),
    "sonnet-5-5": rate(2, 10, 0.1),
    // Sonnet 5 was first published at an introductory $2/$10; the 2026-11-03
    // table still lists it at $2/$10, so that is what this carries.
    "sonnet-5": rate(2, 10),
    "sonnet-4-6": rate(3, 15),
    "sonnet-4-5": rate(3, 15),
    "sonnet-4": rate(3, 15),
    "sonnet-3-7": rate(3, 15),
    "sonnet-3-5": rate(3, 15),
    // Haiku 5.5's price doubles past 100K prompt tokens; not modelled.
    "haiku-5-5": rate(0.1, 0.5),
    "haiku-4-5": rate(1, 5),
    "haiku-3-5": rate(0.8, 4),
    "haiku-3": rate(0.25, 1.25)
}

/** Does `model` name this family at this version — and not a longer version? */
function isVersion(model: string, family: string, version: string): boolean {
    return new RegExp(`${family}-${version}(?:$|[^0-9])`).test(model) && !new RegExp(`${family}-${version}-\\d(?:$|[^0-9])`).test(model)
}

/**
 * Resolve a model id to a pricing key.
 *
 * The longest version is tested first, and `isVersion` refuses a match that
 * continues with a single-digit minor (`opus-5-5` is not `opus-5`), so a point
 * release can never inherit its predecessor's price. A date suffix
 * (`-20250514`) is not a minor and still matches. An unrecognised member of a
 * known family resolves to that family's **current** generation rather than
 * its oldest — guessing cheap for an unknown future model understates a
 * little, where guessing expensive overstated by 3x and did so silently for
 * weeks.
 */
export function pricingKey(model: string): string {
    const m = model.toLowerCase().trim().replace(/^anthropic[/:]/, "").replace(/\./g, "-")
    for (const v of ["5-2", "5-1", "5"]) {
        if (isVersion(m, "fable", v)) return `fable-${v}`
    }
    if (m.includes("fable") || m.includes("mythos")) return "fable-5-2"
    for (const v of ["5-5", "5", "4-8", "4-7", "4-6", "4-5", "4-1"]) {
        if (isVersion(m, "opus", v)) return `opus-${v}`
    }
    // Bare `opus-4`, or `opus-4-20250514`: the legacy generation.
    if (/opus-4(?:$|-thinking$|-20\d{6}|@20\d{6})/.test(m)) return "opus-4"
    if (m.includes("opus")) return "opus-5-5"
    for (const v of ["5-5", "5", "4-6", "4-5", "3-7", "3-5"]) {
        if (isVersion(m, "sonnet", v)) return `sonnet-${v}`
    }
    if (/sonnet-4(?:$|[^0-9])/.test(m)) return "sonnet-4"
    if (m.includes("sonnet")) return "sonnet-5-5"
    for (const v of ["5-5", "4-5", "3-5"]) {
        if (isVersion(m, "haiku", v)) return `haiku-${v}`
    }
    if (/haiku-3(?:$|[^0-9])/.test(m)) return "haiku-3"
    if (m.includes("haiku")) return "haiku-5-5"
    // Nothing recognisable. Sonnet is the middle of the range, so a wrong guess
    // here is wrong by the least in either direction.
    return "sonnet-5-5"
}

/** Pick the rate for a model id. */
export function priceFor(model: string): Rate {
    return MODEL_RATES[pricingKey(model)]
}

/** Estimated USD cost of one usage record. */
export function costOf(r: UsageTokens): number {
    const p = priceFor(r.model)
    return (r.input * p.input + r.output * p.output + r.cacheRead * p.cacheRead + r.cacheCreate * p.cacheCreate) / 1_000_000
}
