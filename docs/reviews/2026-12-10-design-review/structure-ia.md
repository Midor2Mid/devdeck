# Structure and information architecture review

Reviewer lane: structure, navigation, surface inventory, labelling. Visual tokens and step-by-step journeys are covered in sibling files. Read-only audit of `main` at `71473fa`, plus shots `01` and `02` from this review's `shots/` folder.

## Verdict

The shell is sound, and the deck bar is the best-argued part of the app: four view keys, then the wants-you control, then repo facts, then tools. Reading order matches tab order, and every key has a chord. The trouble sits one level down. Two years of deletions and demotions (D1, the switcher merge, the rail removal) left the remaining surfaces with no single home rule. Project-scoped configuration is spread across a right-click menu, a global Settings modal and the status bar. "Review changes" names two different surfaces. Supervising every project's agents has two homes (Mission and Terminal's third layout). A demoted view (Tasks) still behaves like a view but has no key, no crumb and no chord. The headline promise, "pick a project and every panel snaps to it", holds for terminals but apparently not for Editor or Browser. None of this needs new surfaces. It needs three or four merges and one rule: **project things live on the project, app things live in Settings, supervision lives in Mission.**

## Site map (as built)

```
Window
├─ Native menu (File: Open Folder… / Switch Project… [=Ctrl+K palette] / Open Recent ▸ / Exit;
│               Help: Keyboard Shortcuts / About)
├─ Topbar
│  ├─ Ensō (inert)
│  ├─ Run project ▶ (detected start command; topbar only)
│  ├─ Project chip + name + ▾  → opens the palette (not a dropdown)
│  ├─ "/ <view name>" crumb      (blank on Tasks)
│  └─ "Search or run…" pill      → opens the palette (same surface as the chip)
├─ Main panel (one at a time; all stay mounted)
│  ├─ [no projects] NoProjects first-run panel
│  ├─ Mission       Ctrl+1  AGENTS tiles · Uncommitted changes (Diff | Lenses) · IN-FLIGHT CHANGES · Ports
│  ├─ Terminal      Ctrl+2  tab bar · + shell · + primary agent · ⑂ launch options (worktree) · Resume ·
│  │                        ▾ more agents/SSH/pipelines · layout cycle [Tabs → Grid → Overview] ·
│  │                        split ⇆ ⇅ · zoom · find · ⋯ (Worktrees, "Review changes"=diff)
│  │   └─ Overview layout: cross-project Focus+rail | Grid, approve/deny
│  │   └─ CommandLauncher empty state · PromptComposer (Ctrl+Shift+I)
│  ├─ Browser       Ctrl+3  address bar · Comment mode → comment modal → send to agent
│  ├─ Editor        Ctrl+4  file tree · tabs · send file to agent
│  └─ Tasks         (no key, no chord; More menu / palette) task board, Dispatch
├─ Deck
│  ├─ Strips: one per project with sessions (label: click=activate, right-click=project menu)
│  │   ├─ Agent keys (click=jump, dbl-click=rename)
│  │   └─ + → LaunchOptions picker (asks; no worktree)
│  │   Project menu: Open · Environment variables… · Saved commands… · Appearance… ·
│  │                 Move to group… · Save layout as preset / Open / Delete preset · Remove project
│  └─ Bar: View keys | ⚑ n want you | branch · pull · changes(→Diff) · identity(→account picker) · remote |
│          Scripts popover (package.json scripts + saved commands) · Settings · More
│          More: Tasks · Agent context files (popover) · AI usage (modal) · Activity (drawer) · Shortcuts (F1)
├─ Floating / overlays
│  ├─ Palette Ctrl+K (Sessions · Projects · Commands: Go to, New, Layout, Theme, Style, Actions, Pipelines, Help)
│  ├─ Settings modal: Appearance · Terminal · Editor · Agents(+Dispatch rules) · AI · Snippets · Pipelines ·
│  │                  Git · SSH · MCP(+DevDeck MCP server +Agent hooks health) · Remote (Mobile) · Proxy ·
│  │                  Notifications · Shortcuts · About
│  ├─ Modals: Search across projects (Ctrl+Shift+F outside Terminal) · Review lenses panel (Ctrl+Shift+R) ·
│  │          Changes/diff → PR modal (stacked) · Worktrees · Extend agent (palette only) · Usage ·
│  │          Shortcuts (F1) · Project env · Saved commands · Project appearance · Browser comment
│  ├─ Drawer: Activity
│  ├─ PipelineBar (floating), Toasts, Confirm, Prompt, Context menu, Tooltip
└─ Phone client (separate surface, not reviewed here)
```

## Findings

### Blocker

**B1. Editor and Browser do not snap to the project. That is the product's headline promise.**
Evidence: `EditorPanel.tsx:129-130` keeps open files and the active path in component-local `useState`, and nothing resets them when `activeId` changes. `App.tsx:580-597` mounts `EditorPanel` and `BrowserPanel` once, with `resetKey={view}` and no project key. `BrowserPanel.tsx:42` has one global `address`. PRODUCT.md says: "Pick a project and every panel - terminals, editor, browser - snaps to it."
Impact: switch from project A to B and the Editor's tree shows B while A's file tabs stay open. Ctrl+S then saves into A while the window names B. The Browser still shows A's localhost. The one structural idea in the product is true for one of its four views. (This is from reading the code. Confirm with one run-app pass: open a file in A, switch to B, open Editor.)
Restructure: hold editor tabs and the browser URL per project in the store (`editorByProject`, `browserByProject`), restored by the same `setActiveProject` that already restores each project's remembered view. If that is too heavy for now, remount both panels with `key={activeId}` and accept losing unsaved state behind a dirty-file confirm.

**B2. "Review changes" names two different surfaces, and the diff has three more names.**
Evidence: Terminal ⋯ menu "Review changes" opens the **diff** (`TerminalView.tsx:700-711` → `openChanges`). Palette "Review changes — agent panel", Ctrl+Shift+R and the F1 list "Review changes" open the **lens reviewers** (`CommandPalette.tsx:229`, `shortcuts.ts`, `ReviewPanel.tsx:67`, whose title is "Review changes"). Mission calls the same two things "Diff" and "Lenses" (`MissionControl.tsx:627-628`). The palette also has "Diff working tree — active project" (`:251`), and the status bar's "1 change" opens the diff too.
Impact: a user who learned "Review changes" in the Terminal menu presses the advertised Ctrl+Shift+R and starts paid agent reviewers instead of seeing a diff. A label must never map to two outcomes, least of all when one of them spends money.
Restructure: one noun per surface. **"Diff"** (or "Changes") for `ChangesModal` everywhere: status bar, Mission, Terminal menu and palette. **"Review with agents…"** for `ReviewPanel`, everywhere, including F1 and the panel title. Give the Mission row's "Lenses" button that label too.

### Major

**M1. Project-scoped configuration has no home. It is split across three unrelated places.**
Evidence: env vars, saved commands and project appearance live only in the right-click menu on a deck-strip label (`projectMenu.ts:19-22`). The project's MCP servers are in **global** Settings → MCP, bound to whatever project is active (`SettingsModal.tsx:313-324`). The git identity is applied from the status bar. Layout presets are in the right-click menu again.
Impact: "project is the unit of context" has no surface that *is* the project. Right-click on a 9px uppercase label is the only door to four features (orphans), and none of them is in the palette. Settings silently changes meaning with the active project.
Restructure: add one **Project settings** modal (tabs: General/appearance, Environment, Saved commands, MCP servers, Git identity, Layout presets). Reach it from the topbar project chip (which then gets a real menu, see M2), from the strip's right-click and from the palette ("Project settings: <name>"). Remove MCP servers from global Settings.

**M2. The topbar spends two controls on one surface and promises a dropdown it does not have.**
Evidence: `Topbar.tsx:58-73` is the project chip with a ▾ caret and opens the palette. `Topbar.tsx:79` is the "Search or run…" pill and opens the same palette. The native menu labels the same chord "Switch Project..." (`main/index.ts:461`), while F1 and the pill say "Find anything".
Impact: a caret means "a menu about this thing". Here it gives a generic search list, so project actions (settings, remove, presets) stay unreachable from the place a user looks for them first. Two adjacent buttons doing the same thing teach that the topbar is decoration.
Restructure: the chip's ▾ opens the project menu from M1 (recent projects, Project settings…, Open folder…, Remove). The pill stays as the only palette entry point. Rename the native item to "Find…" or "Switch project or find…" so all three labels agree.

**M3. Cross-project supervision has two homes: Mission and Terminal's third layout.**
Evidence: Mission is "agent sessions … across your projects" (tiles you can reply to). Terminal's layout cycle has a third state, "Overview (all projects)" (`TerminalView.tsx:82-91`), with its own Focus+rail and Grid modes and approve/deny (`OverviewView.tsx` header comment). The palette needed a 60-character title, "Overview - all projects, approve or deny without opening a terminal" (`CommandPalette.tsx:197`), so it could be found at all. Terminal's own "Grid" layout means *this project's terminals*. Overview's "Grid" means *every project's sessions*.
Impact: the product's core job (who needs me, and answer them) is split across a view key and the fourth click of an unlabelled cycling icon, with overlapping vocabulary. Users will not know which one is authoritative.
Restructure: make Mission the one cross-project surface. Fold Overview's Focus+rail into Mission as its "focus" mode (the mount-once constraint in `OverviewView.tsx:22-24` argues for moving the pty-hosting stage, not for keeping two surfaces). Terminal's layouts become Tabs | Grid, scoped to the project, shown as a two-state segmented control instead of a cycle.

**M4. Tasks is a view the shell does not know it is in.**
Evidence: `ViewKeys.tsx:21-26` excludes Tasks, so the topbar crumb resolves to `undefined` (`Topbar.tsx:16,76`) and renders a bare "/". No deck key lights up. The way in is More → Tasks (`ToolCluster.tsx:40`) or the palette. There is no way back except picking another key.
Impact: it fails the "where am I" check. The deck bar's own rule ("where am I" first) fails on the only view that is not a key.
Restructure: decide. Either Tasks is a view (fifth key, Ctrl+5, crumb), or it is a panel (a modal or drawer with a close control, and `view` never takes the value "tasks"). On the evidence in PRODUCT.md (n=1, D1 already demoted it), make it a drawer opened from More, like Activity.

**M5. Agent hook health is buried under "MCP", and it holds the product's one differentiator.**
Evidence: `HookHealth` renders at the bottom of the DevDeck-MCP-server block in Settings → MCP (`SettingsModal.tsx:201`, `:258-279`). Its notice routes to the Activity drawer. PRODUCT.md says the remaining unique claim is that "the signal names its source".
Impact: a user whose wants-you count looks wrong has no path from that symptom to its diagnosis. Nobody looks under "MCP" for "why is my attention flag wrong".
Restructure: move it into Settings → **Agents** as an "Attention signal" block (source: terminal or hooks, health, unmatched hooks). Also link it from the wants-you control's tip or right-click ("How is this worked out?").

**M6. There are nine ways to start a session, and they behave differently.**
Evidence: deck strip + asks which agent and offers no worktree (`ProjectStrip.tsx:52-70`). Terminal-toolbar + starts the primary agent immediately. ⑂ launch options offers a worktree. Then: ▾ more agents, the Worktrees modal, CommandLauncher cards, Mission's "Start a Claude session", palette "New X session", and Ctrl+Shift+Enter.
Impact: the same + glyph means "ask" on the deck and "do" in the toolbar, one strip-height apart. Worktree launch exists on some paths and not others for no reason the user can see.
Restructure: one launch component (LaunchOptions) behind every "+" that does not name an agent. Every button that names an agent starts it. Worktree is a checkbox inside LaunchOptions everywhere. The strip version can target the active project only when the checkbox is on, or switch to that project first.

**M7. The lens-review panel and the Activity drawer bypass the shared Modal, so their behaviour drifts.**
Evidence: `ReviewPanel.tsx:64` uses `switcher-backdrop`, a class left over from the deleted project switcher. `ActivityPanel.tsx:26` is a hand-built drawer. Twelve other surfaces use `<Modal>`. Lens reviewers open from a modal shortcut, but results land in the Terminal grid.
Impact: Esc, focus trap, head layout and stacking rules differ by surface. Users get no consistent model of "an overlay I can dismiss".
Restructure: put ReviewPanel on `<Modal>`. Keep exactly one drawer idiom (Activity, plus Tasks per M4) and document it in DESIGN.md (Components: modal vs drawer vs popover: modal for a decision, drawer for a log you watch beside work, popover for a list anchored to a trigger).

**M8. Mission tells the zero story while it is still loading.**
Evidence: `MissionControl.tsx:282`: `reviewRows = projects.filter(p => p.id in changes && changes[p.id] !== 0)`. Before any `git status` resolves, the list is empty and `:615` renders "No uncommitted changes across your projects." The per-row unknown ("couldn't check for changes") exists only once a row exists. (`TaskRunner.tsx` likewise turns an unreadable package.json into "no scripts".)
Impact: on every launch, the supervision screen first states a falsehood about the user's repos. It is the exact unknown/zero conflation this codebase fixes everywhere else.
Restructure: three states. While any project is unread: "Checking your projects…". All read and zero: the current sentence. Some failed: "Couldn't check N projects" as a row.

**M9. DESIGN.md's Layout section describes an app that no longer exists.**
Evidence: `DESIGN.md:312-336`: "terminal / editor / API / database / browser / network" views, and "view breadcrumb · command pill" in the topbar, but no Run button. API, Database and Network were deleted. `projectMenu.ts:10` still says "shared by the deck strip and the project switcher" (deleted).
Impact: DESIGN.md is cited as precedent. A stale IA section will get re-implemented.
Restructure: rewrite Layout from the target tree below, in the same change that lands M1 to M4.

### Minor

**m1. Ctrl+Shift+F means two things and cannot reach cross-project search from Terminal.** `App.tsx:321-329`. Terminal is where users spend their time, so "Search across projects" there is palette-only. Give it its own chord (Ctrl+Shift+G?) or make Ctrl+Shift+F in the find bar offer "search all projects".

**m2. Ctrl+Shift+P is an unpublished live alias** (`App.tsx:306-316`), kept "for one release" after 2026-09-14. Several releases have passed. Delete it, as its own comment asks.

**m3. Palette-only orphans:** Extend agent (`CommandPalette.tsx:239`), Reopen last closed session (`:231`, no chord: Ctrl+Shift+T is taken, so offer it in the tab bar's context menu). Reverse orphans that the palette cannot reach: Agent context files (More only), Run project (topbar only), project env/commands/appearance (right-click only). Rule: every action reachable by mouse has a palette row, and the reverse.

**m4. Two "More" menus with unrelated contents.** Deck More (Tasks, context files, usage, activity, shortcuts) and Terminal ⋯ (Worktrees, diff). Rename the terminal one to what it holds ("Git" with a branch icon), or move both items into the launch options and the status bar's change count, and delete it.

**m5. Run project and Scripts are two homes for "run something in this project".** Topbar ▶ (`Topbar.tsx:48`) and deck Scripts popover (`ToolCluster.tsx:61-74`). Put the detected start command as the first row of Scripts ("Start: npm run dev"), and keep ▶ only if it is that row's shortcut.

**m6. Mission section headers mix cases:** "AGENTS" and "IN-FLIGHT CHANGES" uppercase (`MissionControl.tsx:380,639`), "Uncommitted changes" and "Ports in use on this PC" sentence case. The code comment admits uppercase confused a stranger. Make all four sentence case. Settings' "AGENT HOOKS" (`SettingsModal.tsx:256`) too.

**m7. Settings sprawl: 15 sections, 2,787 lines in one file**, with "Agents" (presets + dispatch rules) and "AI" (per-agent model + key) splitting one object across two tabs, and "Shortcuts" duplicating F1. Merge AI into Agents (one row per agent: command, model, key, resume), drop the Shortcuts tab in favour of a link to F1, and move Snippets beside the composer it serves. The target is 11 sections.

**m8. Project-group management lives only in right-click** ("Move to new group…"), while groups shape both the deck and the palette. That is acceptable if M1 lands, because Project settings → General can carry Group.

## Target IA

```
Window
├─ Topbar: Ensō · [Project ▾ → recent · Project settings… · Open folder… · Remove] · / View · [Search or run… Ctrl+K]
├─ Main (all views project-scoped except Mission)
│  ├─ Mission   Ctrl+1  every project: Needs you · Agents (tiles | focus+rail) · Changes (Diff | Review with agents…) · Ports
│  ├─ Terminal  Ctrl+2  this project: Tabs | Grid · + (LaunchOptions, worktree checkbox) · split · zoom · find
│  ├─ Browser   Ctrl+3  this project's URL
│  └─ Editor    Ctrl+4  this project's open files
├─ Deck
│  ├─ Strips (label: click=activate, right-click=project menu = same as topbar ▾)
│  └─ Bar: views | ⚑ want you | branch · pull · changes→Diff · identity · remote | Scripts (Start + scripts + saved) · Settings · More
│          More: Tasks (drawer) · Activity (drawer) · Agent context files · AI usage · Shortcuts
├─ Project settings (modal): General(appearance, group) · Environment · Saved commands · MCP servers · Git identity · Layout presets
├─ Settings (app, modal): Appearance · Terminal · Editor · Agents(presets+models+keys, Dispatch rules, Attention signal) ·
│                          Pipelines · Snippets · Git accounts · SSH · DevDeck MCP server · Remote · Proxy · Notifications · About
├─ Overlays: Palette (covers every mouse action) · Diff → PR · Review with agents · Worktrees · Search across projects · Usage · F1
└─ Drawers: Activity · Tasks
```

## Best impact/effort

1. **Rename to one noun per surface (B2, M2 native-menu label, m6).** About 30 string edits across `TerminalView`, `CommandPalette`, `shortcuts.ts`, `ReviewPanel`, `MissionControl`, `main/index.ts`. Removes the only label that can start paid work by surprise.
2. **Per-project Editor and Browser state (B1).** A store map plus a restore in `setActiveProject`, or a remount by `key={activeId}` as the cheap first step. Makes the product's headline promise true.
3. **Project settings modal behind the topbar chip's ▾ (M1 + M2).** It reuses the three existing project modals as tabs and moves MCP servers out of global Settings. That gives "project is the unit of context" a place you can point at, and it turns the four right-click orphans into a visible, palette-reachable surface.
