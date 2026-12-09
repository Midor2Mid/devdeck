/**
 * The "Pair this device" page the remote server answers an unauthenticated
 * GET "/" with, instead of a bare text 401.
 *
 * Why it exists: on iOS a web app added to the Home Screen gets its OWN cookie
 * jar, isolated from Safari's. The device cookie Safari earned by opening the
 * QR link is not there, so the icon's first launch lands on "/" with no
 * credential - and a standalone home-screen app has no address bar and cannot
 * scan a QR code, so a text "Unauthorized" strands the user for good. This page
 * lets them paste the pairing link (or the bare token) and re-enters the
 * existing `/?token=` enrolment path from INSIDE the installed app, so the
 * resulting cookie lands in the app's own jar.
 *
 * What it is not: an auth path. It submits to the same `/?token=` route a QR
 * scan uses, through the same `authFor` (lockout, failure charging, cookie
 * precedence all unchanged). It is served to every unauthenticated GET "/",
 * locked-out clients included, so it reveals nothing about why auth failed.
 *
 * It is a compile-time constant and must stay one: nothing from the request
 * (URL, query, cookie, error) is ever interpolated into it, which is what lets
 * it be served to anyone without becoming a reflection vector.
 */
import { createHash } from "crypto"

/**
 * Pull a pairing token out of whatever was pasted: the full pairing link
 * (`http(s)://host:port/?token=...`), a link fragment, or the bare token.
 * Kept as a top-level function declaration so tests can evaluate the script
 * and call it directly. ES5 on purpose - older iOS Safari is a real client.
 */
const PAIR_SCRIPT = `
function pairTokenFrom(raw) {
  var s = String(raw == null ? '' : raw).replace(/^\\s+|\\s+$/g, '');
  if (!s) return '';
  var m = s.match(/[?&#]token=([^&#\\s]*)/);
  if (m) {
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }
  // Something link-shaped with no token in it is not a token; sending it
  // would only spend one of this client's failed-auth attempts.
  if (/[\\/:?#&=\\s]/.test(s)) return '';
  return s;
}
(function () {
  // Arriving here WITH a token means the server just refused it (stale or
  // regenerated link). Say so; the client already knows what it sent.
  var refused = /[?&]token=/.test(location.search);
  // A refused ?token= must not linger in history.
  if (location.search) history.replaceState(null, '', location.pathname);
  var form = document.getElementById('pair');
  if (!form) return;
  var input = document.getElementById('link');
  var err = document.getElementById('err');
  var badText = err.textContent;
  if (refused) {
    err.textContent = 'That link did not work. It may be old: copy a fresh one from Settings → Remote.';
    err.hidden = false;
  }
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var tok = pairTokenFrom(input.value);
    if (!tok) {
      err.textContent = badText;
      err.hidden = false;
      input.focus();
      return;
    }
    err.hidden = true;
    // Same origin, relative URL: the installed app stays standalone and the
    // device cookie is set in its own jar, not Safari's.
    location.assign('/?token=' + encodeURIComponent(tok));
  });
})();
`

const PAIR_STYLE = `
  :root{--bg:#1b1a18;--bg2:#211f1c;--bg3:#141312;--bd:#322e28;--tx:#e4ddcf;--mu:#8f8678;--ac:#b8895c;}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;min-height:100%;background:var(--bg);color:var(--tx);font-family:system-ui,sans-serif;font-size:15px}
  main{max-width:440px;margin:0 auto;
    padding:max(24px, env(safe-area-inset-top)) max(18px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(18px, env(safe-area-inset-left))}
  h1{font-size:20px;margin:8px 0 12px}
  p{line-height:1.5;color:var(--mu);margin:0 0 12px}
  ol{line-height:1.6;color:var(--tx);padding-left:20px;margin:0 0 18px}
  b{color:var(--tx);font-weight:600}
  label{display:block;font-size:13px;color:var(--mu);margin-bottom:6px}
  input{width:100%;background:var(--bg3);border:1px solid var(--bd);color:var(--tx);border-radius:8px;padding:12px;font-size:16px;font-family:monospace}
  input:focus{outline:2px solid var(--ac);outline-offset:1px}
  button{margin-top:12px;width:100%;background:var(--ac);color:#14110d;border:none;border-radius:8px;padding:12px 16px;font-size:16px;font-weight:600}
  .err{color:var(--ac);font-size:13px;margin:8px 0 0}
`

/** CSP source for an inline block: the exact bytes between the tags, hashed. */
function cspHash(body: string): string {
    return `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`
}

/**
 * The page's Content-Security-Policy. Hash-pinned script and style, so the
 * only code that can run is the block above - which matters less for this
 * static page than for keeping the policy honest if someone later templates
 * something into it. `form-action 'self'` and `frame-ancestors 'none'` close
 * the two remaining ways a static page can be abused (posting elsewhere, being
 * framed for clickjacking).
 */
export const PAIR_CSP = [
    "default-src 'none'",
    `script-src ${cspHash(PAIR_SCRIPT)}`,
    `style-src ${cspHash(PAIR_STYLE)}`,
    "img-src 'self'",
    "manifest-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'"
].join("; ")

/**
 * The form also works without its script: a plain GET to "/" with
 * `token=<input>` is exactly the enrolment URL, so pasting a bare token still
 * pairs if script is somehow blocked. The script only adds pulling the token
 * out of a pasted full link.
 */
export const PAIR_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#211f1c" />
<meta name="referrer" content="no-referrer" />
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="icon" href="/icon.svg" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black" />
<meta name="apple-mobile-web-app-title" content="DevDeck" />
<title>Pair this device - DevDeck</title>
<style>${PAIR_STYLE}</style>
</head>
<body>
<main>
<h1>Pair this device</h1>
<p>This device is not paired with DevDeck, or its pairing has expired. An app added to the Home Screen keeps its own sign-in, separate from the browser, so it needs pairing once on its own.</p>
<ol>
<li>Open DevDeck on your PC.</li>
<li>Go to <b>Settings</b> &rarr; <b>Remote (Mobile)</b> and press <b>Copy link</b>.</li>
<li>Get the link onto this device and paste it below.</li>
</ol>
<form id="pair" method="get" action="/" autocomplete="off">
<label for="link">Pairing link or token</label>
<input id="link" name="token" type="text" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" required />
<p id="err" class="err" role="alert" hidden>That does not look like a pairing link or token.</p>
<button type="submit">Pair</button>
</form>
</main>
<script>${PAIR_SCRIPT}</script>
</body>
</html>
`

/** Exported for the test that the served page's script actually parses and runs. */
export const PAIR_SCRIPT_SOURCE = PAIR_SCRIPT
