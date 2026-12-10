# Design review — 2026-12-10

Three independent reviewers, each using the devdeck-design, emil-design-eng, apple-design and
frontend-design skills:

| Report | Lane | Method |
|---|---|---|
| [visual-system.md](visual-system.md) | tokens, type, state language, theme contrast, motion | code + real app (12 screenshots in `shots/`) |
| [structure-ia.md](structure-ia.md) | site map, navigation, duplication, target IA | code + screenshots |
| [user-journeys.md](user-journeys.md) | 6 end-to-end journeys, fix list | code paths traced |

## Combined priority list

✔ = checked in the code by the coordinator, not only reported by a reviewer.

### Fix now (data loss / untrue UI)
1. ✔ **Worktree "remove" deletes uncommitted work with one click.** `WorktreesModal.tsx:96` → `main/worktrees.ts:124` runs `git worktree remove --force` with no confirmation. Confirm via `confirm.ts`, naming the dirty files and open sessions; drop `--force` when the worktree is clean. (S)
2. **Editor and Browser don't follow the active project.** After a switch, the previous project's files stay open and Ctrl+S saves into the previous project (`EditorPanel.tsx:129`, `App.tsx:580-597`, `BrowserPanel.tsx:42`). Needs one check in the running app first. (M)
3. **An unreadable `workspace.json` makes intact projects look gone.** The app shows the first-launch empty state (`store.ts:2175-2187` vs `:2243`). Set the projects before the early return. (S)
4. **Undo of a closed pane can resume the wrong conversation.** It reopens with `--continue` instead of the pane's own session id (`closedSessions.ts:51-58`). (S–M)

### Fix next (core loop: leave, get called back, act)
5. **An agent that finishes never reaches a user who has left the window.** Notify when the window is unfocused; default on (`store.ts:1235-1239`). (S)
6. **The dead-terminal bar gives the same message whatever the cause.** Separate "never started", "killed (AV)" and "exited" and give each its own action (`TerminalPane.tsx:975-995`). (M)
7. **"Review changes" names two different things.** Call one "Diff" and the other "Review with agents…" everywhere (`TerminalView.tsx:700-711`, `ReviewPanel.tsx`). (S)
8. **Agent oversight has two homes, Mission and Overview.** Fold Overview into Mission; give Terminal a Tabs | Grid toggle. (M)

### Visual system
9. ✔ **`--border-strong` leaks from Washi into dark themes.** Only Washi declares it, and `applyTheme` (`themes.ts:427`) never clears old keys. Declare it in every theme, or clear the previous theme's keys on switch. (S)
10. **Form fields are nearly invisible at rest.** Their borders use `--border-soft` (1.13–1.21:1 against the ground). Switch to `--border-strong`. (S)
11. **Washi's secondary inks fail 4.5:1 on `--bg-2`.** muted 4.46, faint 4.13, clay 3.36, ok 2.90. (S)
12. **Type and feedback discipline is loose.** 16 font sizes, about 200 bypasses of the `--fs-*` scale, 43 declarations under 11px, and a press feedback of `scale(0.997)` that nobody can see. (M)

### Structure
13. **A project's settings are spread over three places.** The deck-strip right-click, Settings → MCP and the status bar. Unify them in one Project settings modal, opened from the topbar chip's ▾, which currently promises a menu that doesn't exist. (M)
14. **The same action has different names.** Ctrl+K is "Switch Project…" in the File menu and "Find anything" elsewhere. Tasks has no deck key and leaves a bare "/" in the crumb. DESIGN.md still lists the deleted API and Database views. (S)

Full evidence, smaller findings, and the proposed target IA are in the three reports.

## Status (2026-12-10)

Done and merged into `main`: items 1–7, 9–11 and 14, plus Mission's "checking" state (IA M8) and
destructive confirmations that focus Cancel and ignore a bare Enter (found while verifying item 1).

Done in a second pass (also merged):
- **8:** Overview became Mission's **Live board** (button on Mission + palette). It renders in Terminal's stage so
  each pty mounts once. Terminal has a labelled Tabs | Grid toggle.
- **12:** `--fs-micro` 10px floor, every font size of 15px or less on the scale, and `--press-scale` 0.97.
- **13:** the topbar caret opens the project menu, which now includes MCP servers. Git identity still lives in the status bar.
- Text inks `--ok-ink`/`--clay-ink`/`--danger-ink`. A test enforces 4.5:1 on `--bg-2` for every theme.

Still open: the Tabs | Grid toggle shifts width by a few pixels when its label turns bold (design review, minor).
