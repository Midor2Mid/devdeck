# Remote anywhere: the phone reaches DevDeck without the same Wi-Fi or Tailscale

Status: **proposal, not decided.** Written 2026-12-10 at the owner's request, to be
compared with a friend's product that pairs a phone app and a desktop app over the internet.

## Why

Today the phone remote (`src/main/server.ts`) is reachable two ways: the same
network (`bind: "lan"`) or Tailscale (`bind: "tailscale"`). Tailscale is the
documented answer for "anywhere", but it asks for an account and an app on
**both** devices. The owner asked for a built-in way.

The pain is real but has n=1 evidence. The owner wants it; no beta user has asked
yet. That decides the order below: prove that the owner uses remote access from
outside the house before building infrastructure for strangers.

## What must stay true (the threat model)

A remote session is a **full terminal on this PC**, so anyone who reaches it can
run commands here. Today three things guard it: who can reach the port at all, a
per-device token (`devices.ts`: revocable, idle-expiring, stored encrypted), and
the pairing token that only a QR scan delivers. Any route off the local network:

1. **Never makes the token the only lock.** A public URL protected by a token alone
   is what README and SECURITY.md already tell users not to do with ngrok.
2. **Says who can read the traffic.** If a third party can read terminal bytes,
   the UI says so in words before the user turns it on. It is not buried in docs.
3. **Is off by default**, like Remote and the MCP server today, and turning it off
   closes the route immediately.
4. **Leaves pairing as one QR scan.** No new account on the phone if it can be avoided.
5. **Fails loudly.** If the route is down, the phone page and Settings say why
   ("tunnel signed out", "relay unreachable"). The page never just spins.

## Route A: Microsoft Dev Tunnels (the smallest thing that works)

DevDeck runs Microsoft's `devtunnel` CLI (or its SDK) to expose the existing
server on a `*.devtunnels.ms` HTTPS URL. The PC makes an outgoing connection, so
nothing changes on the router.

Facts this relies on, from Microsoft's docs ([FAQ](https://learn.microsoft.com/azure/developer/dev-tunnels/faq),
[security](https://learn.microsoft.com/azure/developer/dev-tunnels/security)):
- Tunnels are **private by default**. Only the account that created the tunnel
  (Microsoft, Entra ID or GitHub) can host or connect. Anonymous access is opt-in,
  and we never use it.
- **Creating a tunnel needs a signed-in account.** The owner signs in once, on the PC.
- **Access tokens** can grant a client connect access without opening the tunnel
  to the public. DevDeck would put a connect-only token in the pairing QR, so the
  phone does not sign in.
- Tunnels expire after 30 days idle by default. Usage limits exist, but the
  free-tier figures were not in what we read. **Check the limits page before building.**

Shape:
- New `bind` mode: `"tunnel"`. `start()` binds localhost only, then hosts the
  tunnel to that port. A tunnel can therefore never also expose the LAN.
- Settings → Remote gains "Anywhere (Microsoft Dev Tunnels)", with a sign-in step
  and a plain sentence on what it means. The QR code carries the tunnel URL, the
  DevDeck pairing token and the tunnel connect token.
- The device tokens, idle expiry, lockout and revocation all stay as they are.

**The honest cost:** Microsoft terminates TLS at its edge, so **Microsoft can read
the terminal traffic.** It also serves the phone page's JavaScript through its
relay, so end-to-end encryption added on top would not hold against Microsoft
itself: an altered page could take the key. Route A protects you from
strangers on the internet, not from the relay operator. The Settings sentence must
say exactly that.

- **Effort:** S–M, about a week. Most of it is the CLI lifecycle (install check,
  sign-in, host, restart, expiry) and failure wording, not networking.
- **Running cost:** none for us. It depends on Microsoft's free tier staying free.
- **The owner's setup:** sign in once on the PC, then scan the QR code. No phone app.

## Route B: direct peer-to-peer, our own small server (what the friend's app likely is)

The phone and the PC connect directly with WebRTC, the technology video calls use.
A small **signalling** server only introduces them. When a network blocks
direct connections (some mobile carriers and office networks do), a **TURN**
relay carries the traffic.

Why this is the stronger design:
- **End-to-end encryption is built into the protocol.** WebRTC data channels are
  always DTLS-encrypted between the two devices, so neither the signalling server
  nor TURN can read the terminal.
- **The QR code pins the PC's identity.** The QR code carries the desktop's DTLS
  certificate fingerprint, and the phone refuses any other. A compromised signalling
  server can't stand in the middle.
- **The phone page is not served through the relay.** It is a static page (on the
  existing `site/` GitHub Pages deploy, or cached by the installed PWA). That
  closes the page-tampering hole that Route A can't close.
- **No native dependency on the desktop.** Electron already has WebRTC in
  Chromium, so the peer can run in a hidden renderer instead of a native Node
  module.

Shape:
- **Signalling:** a tiny service, for example a Cloudflare Worker with a Durable
  Object per pairing. It stores nothing beyond a session rendezvous. Free or close
  to free at this scale.
- **TURN:** a metered service such as Cloudflare's or Twilio's. This is the one
  real running cost, and it scales with relayed traffic.
- **Desktop:** a new transport that speaks the same messages the WebSocket server
  speaks today (sessions, input, resize, approve/deny), so `remoteClient.ts` keeps one
  protocol with two transports.
- **Device tokens:** still checked over the data channel, as a second lock after the
  pinned fingerprint.

The honest cost:
- **Effort:** L, several weeks. That covers WebRTC plumbing on both ends, the
  signalling service, TURN credentials, reconnect after the phone sleeps or
  changes network, and a phone page that now lives on two origins.
- **Running cost:** a small service someone has to keep running. If it is down,
  remote access stops for **everyone**, and DevDeck becomes a product with a backend.
- **Not public until security-reviewed:** the security-engineer agent writes the
  exploits (spoofed signalling, replayed offers, stolen QR) before strangers use it.

## Not chosen

- **Tailscale embedded in DevDeck (tsnet):** removes the PC-side app only. The phone
  still needs the Tailscale app, and DevDeck would ship a separate Go program.
- **Cloudflare Tunnel with Cloudflare Access:** works with no app (email code), but
  needs a Cloudflare account **and a domain**. Too much setup for a stranger.
- **Plain public tunnel (ngrok) or port forwarding:** the token alone guards a shell
  on the open internet. Ruled out by the threat model.
- **A native phone app:** WebRTC works from a web page, so the existing PWA is
  enough. A native app would add App Store review, an Apple developer fee and a
  second codebase for nothing the user needs yet, except push notifications.
  Revisit if notifications to a locked phone become the ask.

## Recommendation

1. **Build Route A first, as a personal experiment,** behind a setting that is
   off by default and with the "Microsoft can read this" sentence. It answers the
   real question cheaply: does the owner actually use DevDeck from outside the house?
2. **Log usage.** Record when a remote session comes over the tunnel, as one line
   in the existing run ledger. After four weeks, look at the count.
3. **Build Route B only if remote access from outside is used** and strangers are
   about to get it. Route B is the one to offer the public, because it is end-to-end
   encrypted and has no third party that can read terminals.

## Questions for the owner

- **How does the friend's app connect?** Peer-to-peer or through their server? Is it
  end-to-end encrypted? If they already run signalling and TURN, Route B costs less.
- **Is Microsoft being able to read your terminal traffic acceptable for a
  personal experiment?** If not, skip Route A and go straight to B.
- **Who pays for and runs the server if Route B ships to others?**

## Success

- **Route A:** from mobile data, with the PC on home Wi-Fi, the owner scans once and
  drives a terminal. A wrong or missing token is refused. Turning the setting off
  makes the URL stop answering within seconds. Settings shows why when the tunnel is down.
- **Route B:** the same, plus a packet capture at the signalling server and at TURN
  shows no readable terminal bytes, and a forged answer from a tampered signalling
  server is refused because its fingerprint doesn't match.
