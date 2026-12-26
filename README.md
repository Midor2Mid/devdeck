# DevDeck

> A Windows desktop cockpit for driving Claude Code, Codex, or Gemini across more than one project at once — one deck that shows every terminal and agent session you have running. Herdr and Pane will already tell you which one needs you; this one also tells you whether that came from a hook the CLI sent or a guess from watching the terminal, and says nothing when it can't tell, rather than picking one.

See `PRODUCT.md` for the problem and target user, and `ROADMAP.md` for the milestone history and the live plan.

## What DevDeck is not

Not a replacement for a full IDE — there's no language server or debugger. Not a
packet analyzer. Not cross-platform: DevDeck runs on **Windows only**, on
purpose, because it drives a real Windows shell and a real pty. macOS and Linux
are not planned.

## Project policy

One maintainer. Issues are open for bug reports. Discussions are off. There is
no `CONTRIBUTING.md`, because there is no contribution process — pull requests
are accepted only to fix behavior DevDeck already ships, by invitation. Open an
issue first.

## Status

`v0.14.0` is built, signed, and published as a
[GitHub release](https://github.com/Midor2Mid/devdeck/releases/tag/v0.14.0) —
the first downloadable build this project has ever had. Downloadable is not
launched: nobody outside the machine that built it has installed it yet, and
this release exists to hand a candidate an installer instead of a `git clone`
when they're individually invited — see "Get DevDeck" below for what that
means today. Milestone 1 (terminal + project core) closed long ago; see
`ROADMAP.md` for what shipped since, and its "Next" section for the live plan
— recruiting 5–10 real users, one at a time, not a public launch and not
revenue.

## Before you install: what DevDeck needs from you

DevDeck does not install AI agents for you. It drives CLIs you install
yourself and finds on your PATH:

- [Claude Code](https://docs.claude.com/en/docs/claude-code) — `claude`
- [OpenAI Codex CLI](https://github.com/openai/codex) — `codex`
- [Gemini CLI](https://github.com/google-gemini/gemini-cli) — `gemini`

You need at least one of these for the agent-session features; DevDeck's
terminal and editor work without any of them. To check what you have, open
PowerShell and type the command name (`claude`, `codex`, `gemini`) — if it
isn't recognized, install that CLI first. DevDeck does its own version of this
same check on launch and tells you plainly what it found: see "The first five
minutes" below.

## Get DevDeck

The [v0.14.0 release](https://github.com/Midor2Mid/devdeck/releases/tag/v0.14.0)
has a signed `DevDeck-Setup-0.14.0.exe` installer and a portable
`DevDeck-Portable-0.14.0.exe`, both built and signed on 2026-09-14. An earlier
`v0.13.0` draft was deleted rather than published — it predated the panel
removal, a notification toggle that had never worked, and a diagnostics record
that leaked the reporter's home path, so shipping it would have handed you a
worse app than this one.

This isn't a public launch — see "Status" above. The release exists so a
candidate who's been individually invited into the beta has something to
download; it is not an announcement, and there's nowhere on this page or the
project site asking a stranger to install it. If you found this repo on your
own and want to run DevDeck anyway, building from source (below) works the
same as it always did.

Expect Windows to show **"Windows protected your PC."** on first run. That's
Microsoft Defender SmartScreen, not a warning about the installer's contents —
the fix is **More info**, then **Run anyway**. The certificate that signs it
is self-signed, trusted today only on the machine that made it; a free
certificate for open-source projects from the SignPath Foundation would clear
that warning for everyone, but hasn't been filed for yet. (The repository
itself is public now, which is what the Foundation requires — filing it is
separate work that hasn't happened.)

## The first five minutes

With no project open, every view in DevDeck resolves to one screen: the name,
one line about what it does, and a single button, **Open folder…**. Below it:
which agent CLIs DevDeck expects, and a line reporting what it actually found
on your PATH just now — `Found on your PATH: claude, codex, gemini.`, or, if
none were found, that they weren't in PowerShell's PATH (the one DevDeck
reads — they still run from Git Bash, WSL, or an alias, but a launch that does
nothing is usually this). That sentence renders nothing until the check has
actually run — it never guesses.

1. Click **Open folder…** and pick a folder in the normal Windows dialog.
   DevDeck opens it and lands on **Mission**, its overview screen (agent
   sessions, uncommitted changes across your projects, listening ports on
   this machine).
2. Switch to **Terminal** — the second key in the deck along the bottom of
   the window, or `Ctrl+2`. The deck is five keys now: **Mission · Terminal ·
   Browser · Editor · Tasks** (`Ctrl+1` … `Ctrl+5`). With no terminals yet, Terminal shows **New
   terminal** plus one launch card per configured agent (**Claude**, **Claude
   Opus**, **Claude (no permission prompts)**, **Codex**, **Gemini** by
   default).
3. Click **New terminal** (or press `Ctrl+Shift+T`) for a plain shell, or
   click an agent's card to start that CLI in the project's directory.
   `Ctrl+Shift+Enter` starts your primary agent from anywhere in the Terminal
   view.
4. Once something is running, the deck bar tells you who needs you: a
   **⚑ N wants you** control appears next to the view keys the moment any
   agent session is asking a question, has finished a turn, or has gone
   quiet mid-task — it's absent when nothing does, and clicking it (or
   `Ctrl+Shift+J`) jumps straight to whichever has been waiting longest. When
   DevDeck isn't the focused window, the same count sits on its Windows
   taskbar icon.
5. `Ctrl+K` finds anything later — a session, a project or a command. `F1` opens the complete, current
   keyboard-shortcut reference at any time — it's the source of truth, ahead
   of anything below.

If a card reads **not found on your PATH**, it still launches — DevDeck can't
see a shell alias or function, only what a real PATH walk finds — but if
nothing happens when you launch it, that's why.

By default DevDeck reads the terminal itself to work out who needs you —
output, silence, the bell. If your agent CLI supports hooks, it can tell
DevDeck directly instead; see `docs/attention-hooks.md` for how to wire that
up. Everything above works without doing that.

## Building from source

Requires Node **^20.19 || >=22.12** on Windows (what Vite 7 and electron-vite
5 ask for). Built and verified on **Node 22.23.2**.

```bash
cd devdeck
npm install        # @lydell/node-pty ships prebuilt binaries — no C++ compiler needed
npm run dev        # launch DevDeck in development (hot reload)
```

To build the bundled output:

```bash
npm run build      # bundle main + preload + renderer into out/
```

To package an installable Windows app:

```bash
npm run package        # NSIS installer + portable .exe in release/
npm run package:dir    # just the unpacked app in release/win-unpacked/ (faster)
```

To produce a **signed** build (self-signed, trusted only on the machine that
made the cert — see "Get DevDeck" above for what that's worth to anyone else):

```bash
npm run cert:make      # once, creates the local signing cert
npm run package:signed # builds, packages, signs, and verifies the signatures
```

Native deps (`@lydell/node-pty`, `@xterm/xterm`) are unpacked from the asar
archive automatically (see the `build` field in `package.json`).

## Checking a change actually works

```bash
npm test                  # ~1,900 unit tests
npm run verify:terminal    # drives the DEV build over CDP: 15 checks
npm run build && npm run verify:packaged   # drives the PACKAGED app: 4 checks
```

`verify:terminal` and `verify:packaged` launch a real window on an isolated
`--user-data-dir` and press real keys, because the things they cover cannot be
reached from a unit test: keyboard chords, pane geometry, and whether a pty actually
spawns. Both seed `cmd` rather than the default shell, since a shell that never
starts leaves a blank pane that a negative assertion would happily pass - which is a
mistake this harness has already made once. `verify:packaged` **skips** (exit 0)
when there is no build in `release/`, so it is safe to chain.

Run `npm run typecheck` before committing — the build does not typecheck on
its own, so nothing else catches a type error.

## What works today

- **Projects in the deck** — add a folder as a project; the deck along the bottom of the window carries one strip per project with its live sessions, and `Ctrl+K` finds and switches between them. Persisted across restarts.
- **Multi-terminal** — real shells via xterm.js + pty, tabbed, each spawned in the active project's directory.
- **Split panes** — split any terminal right (⇆) or down (⇅) to see multiple terminals at once; close panes and the layout collapses cleanly.
- **Multi-agent sessions** — configurable agent presets (Claude, Claude (no permission prompts), Codex, Gemini, or a custom command) launched per project, each with a type badge; `+` for the primary agent, `▾` menu for the rest (with resume). The model is a per-launch choice from a short "Models you use" list, and each Claude session's deck key and Mission tile show the model it actually ran, read from its transcript (or "model not reported yet"). DevDeck checks each command against your shell's PATH and says so on the card, rather than launching into a pane that silently fails. Configure in Settings → Agents.
- **⚑ wants you** — a control on the deck bar that appears only when at least one agent session needs you (asking a question, stalled, or finished a turn), names how many, and jumps to whichever has waited longest (`Ctrl+Shift+J`). The same count sits on the Windows taskbar icon when DevDeck isn't focused. By default it's read from the terminal (output, silence, the bell); an agent CLI that supports hooks can report its state directly instead — see `docs/attention-hooks.md`.
- **Desktop notifications** — Settings → Notifications; a session that needs you raises a real Windows toast, from the main process, even when DevDeck is minimized.
- **Task board + dispatch rules** — cards move through doing/review/done on real evidence (a snapshot of the project's git state, not just a quiet terminal); a Dispatch button routes a card to an agent by rule (title match, glob, or project) instead of always picking the first preset. Reached from the deck's **More** menu, not a view key.
- **Prompt composer** — `Ctrl+Shift+I` opens a rich prompt box with `@file` and `/snippet` autocomplete (snippets defined in Settings) to compose and send to the focused agent session.
- **Terminal layouts** — three ways to arrange sessions: **Tabs**, a **Grid** of every terminal in the project, and an **Overview** across every project at once.
- **One search surface** — `Ctrl+K` opens a single searchable list of every **session**, every **project** and every **command**, in three fixed sections that a query filters but never re-orders. Session rows carry the same status dot and the same "needs you" word as the deck; project rows carry live session counts and `⚑ n want you`. Projects can also be organized into collapsible groups on the deck.
- **Status bar** — the **focused session's** git branch and uncommitted-change count (a session started in a git worktree says `WORKTREE` and reports that tree, not the project root's), **git identity** (click to switch account), attention flag, remote indicator.
- **Git accounts** — define work/personal identities (name, email, custom SSH command) in Settings → Git and apply one per project (writes the repo's local `git config`).
- **SSH hosts** — define SSH profiles in Settings → SSH and open a connected terminal from the terminal `▾` menu.
- **MCP servers** — manage the active project's `.mcp.json` (command/args/env) from Settings → MCP, read by Claude Code and other agents. DevDeck's own local MCP server ships **off**; turn it on in Settings → MCP server.
- **Agent awareness** — every agent session (across all projects) sits in its project's deck strip with a live status: idle, working, waiting, needing attention, or not running. Inferred from output activity and the terminal bell by default, or read directly from a hook when one is wired (`docs/attention-hooks.md`) — no fragile output parsing either way.
- **Usage & cost** — a per-run ledger, priced from Claude Code's own transcripts (real tokens and USD, not an estimate), kept independent of whatever spent the money — deleting the card or pipeline that ran it doesn't delete the record.
- **Send file → Claude** — from the editor, send the current file's `@path` into the last-focused Claude session.
- **Sessions survive switches** — switching project/tab/pane keeps every pty running; panes re-attach and replay recent output (no lost work). Sessions end only when you close them.
- **Layout persists** — your tabs and split layout per project are restored on relaunch (as fresh shells/agent sessions in the same arrangement).
- **Rename tabs** — double-click a tab to rename it.
- **In-terminal find** — ⌕ / `Ctrl+Shift+F` to search the focused terminal.
- **Browser** — embedded web browser with a **Comment Mode**: click any element to annotate it, then send grouped feedback to your focused agent — element selector + note + URL, recent **console errors/warnings**, captured **network requests** (failed/4xx/5xx), and a **page screenshot**.
- **Editor** — Monaco-powered: file tree, multi-file tabs, syntax highlighting, dirty indicators, `Ctrl+S` to save.
- **Themes** — 3 color themes (Slate, Sumi, Washi) × 2 design styles (Modern Pro, Wabi-sabi), switchable independently in Settings → Appearance and applied across UI, terminal, and editor; default is Slate + Modern Pro.
- **Diagnostics** — a capped, deduped, redacted crash log with a *Copy diagnostics* button on crash cards and in Settings → About, for handing someone the actual reason something broke. Nothing is sent anywhere; it goes to your clipboard, and the button tells you so. See `SECURITY.md` for exactly what is and isn't redacted.
- **Settings** (⚙ in the deck's tool cluster, bottom right) — Appearance, Terminal (default shell: PowerShell/cmd/Git Bash/WSL/custom + font), Editor (font/tab/wrap/minimap), Agents (startup commands, each AI preset's default model, model env var and stored API key, the "Models you use" list, routing), Ideas, Snippets, Pipelines, Git, SSH, MCP, Remote (mobile access), Corporate proxy, Notifications, Shortcuts reference, About. Persisted to `settings.json`.
- **Remote / mobile access** — turn on a token-guarded server (Settings → Remote) and open the shown URL/QR on your phone to view and drive your terminals + agent sessions, including approving or denying an agent's permission prompt from your phone. Start a new agent **or shell** from the phone; the terminal fits your phone screen while you're on it and the desktop pane gets its size back when you leave (tap **Fit** to mirror the desktop grid instead, **A−/A+** to zoom). The key bar has latching **ctrl**/**alt**, esc, tab, arrows, home/end, pgup/pgdn, paste and common symbols. The page reconnects and re-attaches by itself after the phone sleeps or switches network, and can be added to your home screen to open full-screen like an app. Off by default; bind is token-gated. For access *anywhere*, either run [Tailscale](https://tailscale.com) on this PC and your phone (no public exposure; the URL uses your Tailscale IP automatically when present), or pick **Anywhere (Microsoft Dev Tunnels)** under Settings → Remote → Network: install the CLI once (`winget install Microsoft.devtunnel`), sign in with GitHub or Microsoft, and open the link on your phone signed in to the same account. That tunnel is private to your account and the pairing token is still required, but Microsoft runs the relay and can read the traffic. Settings says so before you turn it on.

> **Security:** a remote terminal can run commands on this machine. Keep the token private, prefer Tailscale over any public tunnel, and disable Remote when you don't need it. Both the remote server and the local MCP server ship off by default — see `SECURITY.md` for the full policy, including how to report a vulnerability.

### Terminal keyboard shortcuts

A quick reference; press **F1** in the app for the complete, current list (global, terminal, and editor).

| Shortcut | Action |
|---|---|
| `Ctrl+1` … `Ctrl+4` | Switch view (Mission … Editor) |
| `Ctrl+Shift+T` | New shell tab |
| `Ctrl+Shift+Enter` | New agent session |
| `Ctrl+Shift+W` | Close focused pane |
| `Ctrl+Shift+\` | Split right |
| `Ctrl+Shift+-` | Split down |
| `Ctrl+Shift+]` / `[` | Next / previous tab |
| `Ctrl+Shift+F` | Find in terminal |
| `Ctrl+Shift+I` | Prompt composer |
| `Ctrl+Shift+J` | Jump to the agent waiting on you longest |
| `Ctrl+K` | Find anything — a session, a project, a command |

## Architecture

```
src/
├── main/        # Electron main process — pty spawning, project store, IPC handlers
├── preload/     # contextBridge — safe typed API exposed to the renderer
└── renderer/    # React UI — workspace shell, deck, terminal/editor/browser panels
```

- Terminals: `@lydell/node-pty` (main) ↔ `@xterm/xterm` (renderer), streamed over IPC.
- Layout: `allotment` resizable split panes.
- State: project list persisted to Electron `userData`.
