/**
 * How Settings shows the remote pairing token while it is hidden.
 *
 * The token used to sit in plain text in Settings permanently (B9), and again
 * inside the "Open on your phone" link - so a screenshot, a screen share or
 * someone behind the chair had it. It never expires and enrols any number of
 * devices, and enrolment is terminal access to this machine.
 *
 * Hidden by default, revealed on request. The last four characters stay
 * visible so a token can be told apart from the previous one after
 * Regenerate - four characters of a 256-bit token give a guesser nothing.
 * The QR is left alone: it exists to be scanned, and hiding it would make the
 * pairing flow a two-step one for no gain over hiding the text beside it.
 */

const DOTS = "••••••••••••"

/** The token as shown when hidden: dots, then its last four characters. */
export function maskToken(token: string): string {
    if (!token) return ""
    return DOTS + token.slice(-4)
}

/**
 * A connect link with its `token` query value masked, for display only. The
 * copy button copies the real link. A link with no token is returned as is.
 */
export function maskTokenInUrl(url: string): string {
    return url.replace(/([?&]token=)([^&#]*)/, (_m, key: string, value: string) => key + maskToken(value))
}
