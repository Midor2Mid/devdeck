import type { WebContents } from "electron"
import { validatePick, type PickedElement } from "../shared/browserPick"
import { ownWebview } from "./browserSession"

// Comment mode's element picker.
//
// It used to be injected into the page's MAIN world and report through
// console.log with a nonce. That cannot hold: the page shares that world's
// globals and prototypes, so it could steal the nonce (hook
// Object.defineProperty), rewrite a real pick (patch JSON.stringify or
// console.log) or fire one itself (el.click()). See
// .superpowers/loop/round-2-ui-review.md C1.
//
// Now main runs the picker with executeJavaScriptInIsolatedWorld. An isolated
// world shares the DOM with the page but not its JavaScript: the page cannot
// read or replace the picker's globals, its built-ins or its prototypes, and
// the result comes back as the script's own return value, not through any
// channel the page can write to. What remains page-controlled is the DOM
// itself (the clicked element's id, class and text) and the events: a
// synthetic el.click() still reaches isolated-world listeners, which is why
// the picker accepts only `isTrusted` events. `isTrusted` is unforgeable
// ([LegacyUnforgeable] in the DOM spec), so the page cannot fake it.
//
// What a page CAN still do: stop a real click reaching the picker (its own
// capture listener on window, registered first, calling
// stopImmediatePropagation). That fails closed: no pick, never a forged one.

/**
 * The isolated world the picker runs in. Any id other than 0 (the main world)
 * is isolated. The guest has no preload (hardenWebviewPreferences strips it),
 * so no other code shares this world; the id only has to be fixed so that the
 * cancel script lands in the same world as the picker.
 */
export const PICK_WORLD_ID = 1001

/**
 * The picker. Evaluates to a Promise that resolves with ONE element
 * description on the first trusted click, or null on a trusted Escape or when
 * cancelled. All listeners and the hover overlay are removed when it resolves.
 * A second picker in the same document ends the first with null, so only one
 * is ever listening.
 *
 * `window.__ddPickCancel` lives on the isolated world's global, which the page
 * cannot see. It is read only as an OWN property: DOM named properties (an
 * element with that id) still resolve on window in every world, through the
 * prototype chain, and a legacy-callable <object>/<embed> can even report
 * typeof "function" (review N1). `Object.prototype.hasOwnProperty` here is the
 * isolated world's own built-in, which the page cannot replace. It is removed
 * with delete, not set to undefined, so it never lingers as an own property.
 *
 * The hover outline is a fixed amber (Slate's default accent), not the user's
 * accent: it paints on a third-party page, not on a DevDeck ground, and
 * threading a settings value into code injected into that page is not worth
 * a tint.
 */
export const PICKER_CODE = `(function(){
  if (Object.prototype.hasOwnProperty.call(window, "__ddPickCancel") && typeof window.__ddPickCancel === "function") window.__ddPickCancel();
  return new Promise(function(resolve){
    var done = false;
    var hl = document.createElement("div");
    hl.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #ffa94d;background:rgba(255,169,77,.12);display:none;border-radius:3px";
    document.documentElement.appendChild(hl);
    function sel(el){
      if (el.id) return "#" + el.id;
      var path = [];
      while (el && el.nodeType === 1 && path.length < 5) {
        var n = el.tagName.toLowerCase();
        if (typeof el.className === "string" && el.className.trim()) { var c = el.className.trim().split(/\\s+/)[0]; if (c) n += "." + c; }
        var p = el.parentNode;
        if (p && p.children) { var sibs = [].filter.call(p.children, function(s){ return s.tagName === el.tagName; }); if (sibs.length > 1) n += ":nth-of-type(" + (sibs.indexOf(el) + 1) + ")"; }
        path.unshift(n);
        el = p;
      }
      return path.join(" > ");
    }
    function onMove(e){
      if (!e.isTrusted) return;
      var el = e.target;
      if (!el || el === hl || !el.getBoundingClientRect) return;
      var r = el.getBoundingClientRect();
      hl.style.display = "block"; hl.style.left = r.left + "px"; hl.style.top = r.top + "px";
      hl.style.width = r.width + "px"; hl.style.height = r.height + "px";
    }
    function onClick(e){
      if (!e.isTrusted) return;
      var el = e.target;
      if (!el || el.nodeType !== 1) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      finish({ selector: sel(el), tag: el.tagName.toLowerCase(), text: String(el.innerText || "").trim().slice(0, 120), url: String(location.href) });
    }
    function onKey(e){
      if (!e.isTrusted || e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation();
      finish(null);
    }
    function cancel(){ finish(null); }
    function finish(v){
      if (done) return;
      done = true;
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey, true);
      if (hl.remove) hl.remove();
      if (Object.prototype.hasOwnProperty.call(window, "__ddPickCancel") && window.__ddPickCancel === cancel) delete window.__ddPickCancel;
      resolve(v);
    }
    window.__ddPickCancel = cancel;
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey, true);
  });
})()`

/** Ends the pending picker in this document, if there is one. */
export const PICK_CANCEL_CODE = `(function(){ if (Object.prototype.hasOwnProperty.call(window, "__ddPickCancel") && typeof window.__ddPickCancel === "function") window.__ddPickCancel(); })()`

/**
 * Events after which the pick can never answer: the document (and with it the
 * isolated world's state) is gone. Whether Electron settles a pending
 * executeJavaScriptInIsolatedWorld promise on navigation is not something this
 * code relies on; it ends the pick itself.
 */
const ENDS_PICK = ["did-navigate", "destroyed", "render-process-gone"] as const

function untilGone<T>(wc: WebContents, p: Promise<T>): Promise<T | null> {
    return new Promise((resolve) => {
        const end = (v: T | null): void => {
            for (const ev of ENDS_PICK) wc.removeListener(ev as "destroyed", gone)
            resolve(v)
        }
        const gone = (): void => end(null)
        for (const ev of ENDS_PICK) wc.once(ev as "destroyed", gone)
        p.then(end, () => end(null))
    })
}

/**
 * The browser:pick / browser:pickCancel handlers. Each is gated by
 * `ownWebview`, an ADDRESSING check: it keeps one window from running the
 * picker in a webview it does not host. It is not what stops a page forging a
 * pick; the isolated world and `isTrusted` are.
 */
export function pickHandlers(fromId: (id: number) => WebContents | undefined): {
    pick(sender: { id: number }, id: unknown): Promise<PickedElement | null>
    cancel(sender: { id: number }, id: unknown): Promise<void>
} {
    return {
        async pick(sender, id) {
            const wc = ownWebview(sender, id, fromId)
            if (!wc) return null
            let raw: unknown
            try {
                raw = await untilGone(wc, wc.executeJavaScriptInIsolatedWorld(PICK_WORLD_ID, [{ code: PICKER_CODE }], false))
            } catch {
                return null
            }
            return validatePick(raw)
        },
        async cancel(sender, id) {
            const wc = ownWebview(sender, id, fromId)
            if (!wc) return
            try {
                await wc.executeJavaScriptInIsolatedWorld(PICK_WORLD_ID, [{ code: PICK_CANCEL_CODE }], false)
            } catch {
                /* the document is gone, and the pick with it */
            }
        }
    }
}
