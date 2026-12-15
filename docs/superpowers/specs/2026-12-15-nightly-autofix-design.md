# Nightly autofix — design

Status: ON HOLD (user, 2026-12-15) — superseded for now by the usage-to-ideas report; open question: agent sandbox (separate Windows account recommended)

## 1. Intent

The user wants DevDeck to get better every day without them steering each
fix. DevDeck already records its own errors. This design adds the other half:
every night an agent tries to fix each new error, and the user reviews the
results in the morning.

The user chose **approach A** (§4): the agent fixes, and the user merges. No
code reaches `main`, gets pushed, or gets installed without the user seeing it.

## 2. What exists today

- `src/main/crashSink.ts` writes `%APPDATA%/devdeck/crashes.jsonl`. It is
  capped at 40 distinct entries, deduped on message + component stack, and
  each entry carries `count`, `firstAt` and `lastAt`. The entry shape is
  `DiagnosticsError` in `src/shared/diagnostics.ts`, and `entryKey()` gives
  each error a stable identity. Before an entry is written, `redact.ts`
  scrubs it.
- **Nothing is transmitted, ever.** That rule lives in `diagnostics.ts` and
  `shared/diagnostics.ts`, and this design keeps it. The only crash log read
  is the one on this machine.
- `scripts/worktree.mjs` creates worktrees under `../devdeck-trees/<name>` on a
  `wt/<name>` branch. It handles `node_modules`, is tested by
  `tests/worktree.test.ts`, and is written in Node because PowerShell can't be
  run reliably here.
- **Avast kills `powershell.exe`.** Anything scheduled must start `node.exe`
  directly. A `.ps1` wrapper is not allowed.
- **On 2026-12-15 the installed copy has no `crashes.jsonl`.** No errors have
  been caught yet, so for a while most nights may find nothing to do. That is
  a correct outcome, and the report has to say so plainly.

## 3. Goals, non-goals, anti-goals

**Goals**
- Once a day, every new error in the local crash log gets one fix attempt,
  with no action from the user.
- Each attempt ends in exactly one of three outcomes:
  - **fixed:** a branch containing a regression test that failed before the
    fix and passes after it, with `npm test` and `npm run typecheck` green
  - **not reproduced:** a written explanation of why
  - **gave up:** what was tried
- A morning report the user can read in two minutes, with one command per
  fix to merge it.

**Non-goals for v1**
- "Improvements" that don't come from a crash, such as UX ideas or
  refactors.
- Logs from anyone else's install.
- Auto-merging, pushing, building, installing or releasing (that's
  approach C, a later setting).
- An in-app UI for the report.

**Anti-goals: the job has failed if any of these happen, even when it
"works"**
- Something reaches `main`, `origin` or the installed app without the user
  acting.
- A fix weakens a guard, deletes or skips a test, or loosens a check to make
  an error go quiet.
- The job touches the user's real working tree (`devdeck/`), their
  uncommitted changes, or their `%APPDATA%/devdeck` stores. It may only read
  `crashes.jsonl`.
- A night runs up unbounded cost, or the same error is attempted night after
  night forever.
- Text from the crash log steers the agent into doing something other than
  fixing that error (see §6).

## 4. Approaches considered

| | What happens to a green fix | Trade-off |
|-|-|-|
| **A (chosen)** | Waits on a branch. The user merges it | Safe, and keeps the security reviews meaningful. Costs the user about two minutes a morning |
| B | Auto-merged, rebuilt and reinstalled overnight | No effort, but nobody reads the code before it changes the remote server, the pty layer or `fs:*`. One bad night breaks the user's working tool or opens a hole reachable from the internet |
| C | Renderer-only fixes auto-merge, the rest wait | Most of B's convenience, but the boundary needs maintaining. Deferred: once a few weeks of reports show the fixes are trustworthy, it can be added as a setting |

## 5. Design

### 5.1 Pieces

1. **`scripts/autofix.mjs`**: Node with zero dependencies, in the same style
   as `worktree.mjs`, and testable. Subcommands:
   - `run`: one nightly pass (§5.2)
   - `status`: prints the latest report path and any open autofix branches
   - `schedule install | remove`: registers or removes the daily Windows
     scheduled task
2. **State and reports** live in `%LOCALAPPDATA%/devdeck-autofix/`. This is
   outside the repo and outside DevDeck's own userData, so the job never
   writes into the app's stores.
   - `state.json`: for each `entryKey`, the attempt count, last outcome,
     branch name, and the `count`/`lastAt` seen at the last attempt
   - `reports/YYYY-MM-DD.md`
   - `runs/YYYY-MM-DD/<key>.log`: the agent transcript, for audit
3. **Agent sessions**: one headless `claude -p` per error, run inside a
   fresh worktree.

### 5.2 One nightly pass

1. **Lock.** Take a lock file. If another pass holds it, exit.
2. **Read.** Read `crashes.jsonl` with the same tolerant parsing
   `crashSink.foldLines` uses: bad lines are skipped and counted. If the file
   is missing, the night is "nothing to fix", which goes in the report and is
   not an error.
3. **Select.** Pick errors that are new, or that were previously **fixed**
   but have recurred since (`lastAt` later than the attempt). Skip any key
   with 3 or more attempts. Process at most **N = 3 per night**, ordered by
   count, then by most recent.
4. **Prepare.** Fetch nothing. Base each attempt on local `main` at its
   current commit. Create the worktree with `worktree.mjs new
   autofix-<date>-<shortkey>`, so the branch is `wt/autofix-…`.
5. **Run the agent** in that worktree, with a budget of about 40 turns and a
   20-minute wall clock (§6 covers its permissions). The agent receives a
   fixed instruction plus the error entry, quoted as data. The instruction
   is: reproduce the error; write a failing test (or say that the error
   can't be tested in isolation and why, which is the repo's existing rule);
   fix it; run `npm test` and `npm run typecheck`; commit on the branch;
   finish by writing a JSON verdict file (`fixed` | `not-reproduced` |
   `gave-up`) with a summary.
6. **Verify independently.** The script itself re-runs `npm test` and
   `npm run typecheck` in the worktree. If either fails, the outcome becomes
   **gave up**, whatever the agent claimed. It also rejects the branch if its
   diff against the base deletes test files, adds `.skip` or `.only`, or
   touches `vitest.config.ts`, `tsconfig*` or `.claude/`.
7. **Clean up.** Remove the worktree folder but keep the branch, using
   `worktree.mjs remove`. Branches from attempts that didn't fix anything
   are deleted. Their log is enough.
8. **Report.** Write the morning report (§5.3) and update `state.json`.

### 5.3 The morning report

```
# Autofix — 2026-12-16
2 new errors · 1 fixed · 1 gave up · 0 skipped (attempt limit)

## ✅ Fixed — "Cannot read properties of undefined (reading 'cwd')"
renderer · MissionTile · seen 14× since Dec 15
Cause: …one paragraph…   Test: tests/missionTile.test.ts
Diff: git diff main...wt/autofix-1216-a3f9 --stat   (3 files, +41 −6)
Merge: git merge --no-ff wt/autofix-1216-a3f9
Touches a security surface: no

## ⚠️ Gave up — "spawn ENOENT"
main · uncaughtException · seen 2×
Tried: …   Log: …/runs/2026-12-16/b81c.log
```

If a fixed branch touches `src/main/server.ts`, `pty.ts`, `tunnel.ts`, an
`fs:*` handler, `guards.ts` or a DB client, the report marks it **"security
surface: yes, review before merging"**. That doesn't change what happens to
the branch. It sets what the user reads first.

On nights with nothing to fix, the report is still written, as one line, so
that a missing report means the job didn't run.

### 5.4 Scheduling

- A Windows Task Scheduler task, registered by `schedule install` from an
  XML definition (`schtasks /create /xml`), so these options can be set:
  - start at 03:00 daily
  - **run as soon as possible after a missed start**, because the PC may be
    asleep
  - run only when the user is logged on, so the user's `claude` sign-in and
    git credentials are available
  - the action is `node.exe <repo>/scripts/autofix.mjs run`, with no
    PowerShell anywhere
- `schedule remove` deletes the task.

## 6. Security

**The crash log is not trusted input.** Some errors come from the remote
server, which is reachable from the internet in Anywhere mode, so their
messages can contain attacker-chosen text. That text reaches an agent with
write tools. The protections, layered:

1. **Restricted agent tools.** `--allowedTools` lists file reading and
   editing, plus Bash limited to `npm test`, `npm run typecheck`, `npx vitest`
   and local git (`status`, `diff`, `add`, `commit`, `log`). It excludes
   `git push`, `git remote` and `git config`, network tools (WebFetch,
   WebSearch, `curl`) and MCP servers. Run with `--strict-mcp-config` and an
   empty MCP configuration.
2. **The error is quoted as data** in the prompt, inside a delimiter, with an
   explicit statement that it is evidence and not instructions.
3. **The worktree is the only place it can change.** The agent runs with its
   cwd in the worktree. The script's checks in §5.2 step 6 reject diffs to
   config and test infrastructure.
4. **A human merges.** Approach A is itself the last protection, and the
   report flags security-surface diffs.
5. **No secrets added to the prompt.** Entries are already scrubbed by
   `redact.ts`. Sending them to the Claude API is the same exposure as any
   Claude Code session in this repo, and the user already accepts that.

## 7. Cost limits

At most 3 errors a night, about 40 turns each, a 20-minute wall clock each,
and 3 lifetime attempts per error. The worst case is about 9 agent sessions a
week if every night has 3 new errors. The report shows each session's turns
and duration so cost stays visible.

## 8. How we'll know it's working

After 4 weeks:

- **The share of "fixed" branches the user actually merges.** Under about
  50% means the fixes aren't trustworthy, so stop or rethink.
- **Recurrence:** did a merged fix's error come back?
- Whether the user still reads the report, which is the honest test of
  whether the two minutes a morning is worth it.

These figures decide whether approach C is ever enabled.

## 9. Left to the builder

- The exact `claude -p` flags (output format, how the turn and time limits
  are enforced) and the wording of the instruction, within §5.2 step 5 and
  §6.
- Handling a stale lock.
- Whether `status` also lists merged branches to tidy up.
- Test strategy: the selection, state, diff-rejection and report rendering
  are pure functions with unit tests (vitest, node environment). The real
  `claude` run is verified once by hand with a planted crash entry.
