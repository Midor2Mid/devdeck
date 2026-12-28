/**
 * "1 project", "3 projects". A count beside a noun is copy the app prints in a
 * dozen places, and the plural was handled by hand in each - so the Live board
 * said "1 projects" beside a correctly singular "1 terminal".
 */
export function plural(n: number, one: string, many = one + "s"): string {
    return `${n} ${n === 1 ? one : many}`
}
