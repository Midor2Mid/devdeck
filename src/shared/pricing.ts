/**
 * Local list-price table for estimating what agent tokens cost. Pure: no fs,
 * no network, no billing calls. Shared so main (the Usage dashboard) and the
 * Board's per-card figure price a token the same way.
 *
 * Every figure here is an ESTIMATE at Anthropic first-party list prices. It
 * is not a bill: a subscription plan bills nothing per token, Bedrock and
 * Vertex price separately, and fast mode, batch and the US-only 1.1x are not
 * modelled. Every surface that shows a figure from here labels it "est.".
 *
 * Prices checked 2026-12-17 against platform.claude.com/docs/en/about-claude/pricing
 * ("Model pricing" and "Prompt caching"), which agrees with the Claude API
 * skill's model notes. Cache reads are 0.1x input except where that page
 * states otherwise (Fable/Mythos 5.1 and 5.2 at 0.025x, Opus 5.5 and Sonnet 5.5
 * at 0.05x). Cache writes are 1.25x input for the 5-minute cache and 2x for the
 * 1-hour cache, on every model.
 *
 * A model the page does not price returns null, and callers show tokens
 * without a dollar figure: the retired Claude 3 family is no longer listed, so
 * any price for it would be remembered rather than checked.
 */

export interface Rate {
    input: number
    output: number
    cacheRead: number
    /** 5-minute cache write. */
    cacheCreate: number
    /** 1-hour cache write. */
    cacheCreate1h: number
}

/** One record of token usage, as the transcripts carry it. */
export interface UsageTokens {
    model: string
    input: number
    output: number
    cacheRead: number
    /** All cache-write tokens, both durations. */
    cacheCreate: number
    /**
     * How many of `cacheCreate` went to the 1-hour cache. Absent when the
     * transcript did not split the write by duration: then every write is
     * priced as 5-minute, the API's default TTL, so an unsplit row can only be
     * understated (by 0.75x input per token at worst), never overstated.
     */
    cacheCreate1h?: number
}

/** USD per million tokens. */
function rate(input: number, output: number, cacheRead: number = input * 0.1): Rate {
    return { input, output, cacheRead, cacheCreate: input * 1.25, cacheCreate1h: input * 2 }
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
    // Mythos 5.2 / 5.1 / 5 are priced exactly as the Fable of the same number.
    "fable-5-2": rate(8, 40, 0.2),
    "fable-5-1": rate(10, 50, 0.25),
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
    // Introduced at $2/$10 "through August 31, 2026"; the page now says that
    // became the standard price and the move to $3/$15 will not happen.
    "sonnet-5": rate(2, 10),
    "sonnet-4-6": rate(3, 15),
    "sonnet-4-5": rate(3, 15),
    "sonnet-4": rate(3, 15),
    "haiku-5-5": rate(0.1, 0.5),
    "haiku-4-5": rate(1, 5)
}

/**
 * Haiku 5.5 bills a request whose prompt (input + cache read + cache write)
 * is over 100,000 tokens at these prices instead, for the whole request.
 */
const HAIKU_5_5_LONG: Rate = rate(0.5, 2.5)
const HAIKU_5_5_LONG_OVER = 100_000

/** Does `model` name this family at this version — and not a longer version? */
function isVersion(model: string, family: string, version: string): boolean {
    // `opus-5-5` must not read as `opus-5`; a date suffix (`-20250514`, eight
    // digits) is not a minor version and still matches.
    return new RegExp(`${family}-${version}(?:$|[^0-9])`).test(model) && !new RegExp(`${family}-${version}-\\d(?:$|[^0-9])`).test(model)
}

/**
 * Resolve a model id to a pricing key, or null when the price is not known.
 *
 * The longest version is tested first. An unrecognised NEWER member of a
 * known family resolves to that family's current generation — guessing cheap
 * for an unknown future model understates a little, where guessing expensive
 * overstated by 3x and did so silently for weeks. Anything else that cannot be
 * placed (the retired Claude 3 family, Mythos Preview, an id with no family in
 * it) is null, never a neighbour's price.
 */
export function pricingKey(model: string): string | null {
    const m = model.toLowerCase().trim().replace(/^anthropic[/:]/, "").replace(/\./g, "-")
    // Claude 3 ids put the version first (`claude-3-5-haiku-20241022`), and
    // the bare-family fallbacks below would otherwise price them as the
    // current generation: a $0.80/$4 Haiku 3.5 read as Haiku 5.5's $0.10/$0.50.
    if (/claude-3(?:-\d)?-(?:opus|sonnet|haiku)/.test(m) || /(?:opus|sonnet|haiku)-3(?:$|[^0-9])/.test(m)) return null
    if (m.includes("mythos-preview")) return null
    for (const family of ["fable", "mythos"]) {
        for (const v of ["5-2", "5-1", "5"]) {
            if (isVersion(m, family, v)) return `fable-${v}`
        }
    }
    if (m.includes("fable") || m.includes("mythos")) return "fable-5-2"
    for (const v of ["5-5", "5", "4-8", "4-7", "4-6", "4-5", "4-1"]) {
        if (isVersion(m, "opus", v)) return `opus-${v}`
    }
    // Bare `opus-4`, or `opus-4-20250514`: the legacy generation.
    if (/opus-4(?:$|-thinking$|-20\d{6}|@20\d{6})/.test(m)) return "opus-4"
    if (m.includes("opus")) return "opus-5-5"
    for (const v of ["5-5", "5", "4-6", "4-5"]) {
        if (isVersion(m, "sonnet", v)) return `sonnet-${v}`
    }
    if (/sonnet-4(?:$|[^0-9])/.test(m)) return "sonnet-4"
    if (m.includes("sonnet")) return "sonnet-5-5"
    for (const v of ["5-5", "4-5"]) {
        if (isVersion(m, "haiku", v)) return `haiku-${v}`
    }
    if (m.includes("haiku")) return "haiku-5-5"
    return null
}

/** The rate for a model id, or null when DevDeck has no price for it. */
export function priceFor(model: string): Rate | null {
    const key = pricingKey(model)
    return key === null ? null : MODEL_RATES[key]
}

/** Prompt size of a record: what Haiku 5.5's long-prompt tier is decided on. */
export function promptTokens(r: UsageTokens): number {
    return r.input + r.cacheRead + r.cacheCreate
}

/**
 * Estimated USD cost of one usage record, or null when its model is unpriced.
 *
 * `prompt` is the request's full prompt size, for Haiku 5.5's long-prompt
 * tier. It defaults to the record's own; a caller pricing only the growth of
 * a streamed message passes the whole row's, since the tier belongs to the
 * request rather than to the slice being added.
 */
export function costOf(r: UsageTokens, prompt: number = promptTokens(r)): number | null {
    const key = pricingKey(r.model)
    if (key === null) return null
    const p = key === "haiku-5-5" && prompt > HAIKU_5_5_LONG_OVER ? HAIKU_5_5_LONG : MODEL_RATES[key]
    const oneHour = Math.min(Math.max(r.cacheCreate1h ?? 0, 0), r.cacheCreate)
    return (
        (r.input * p.input +
            r.output * p.output +
            r.cacheRead * p.cacheRead +
            (r.cacheCreate - oneHour) * p.cacheCreate +
            oneHour * p.cacheCreate1h) /
        1_000_000
    )
}
