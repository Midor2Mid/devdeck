/**
 * The session the Browser panel's <webview> runs in. Its own partition, not the
 * default session: the app itself loads from file://, so `file:` can only be
 * refused for browsed pages if they live in a session the app does not.
 * main forces every attached webview onto it (see main/browserSession.ts), so a
 * renderer that omits or changes the `partition` attribute still lands here.
 */
export const BROWSER_PARTITION = "persist:devdeck-browser"
