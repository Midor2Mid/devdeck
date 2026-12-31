import { useEffect, useMemo, useRef, useState } from "react"
import { ApproveButtons } from "./ApproveButtons"
import { glossaryTip } from "../glossary"
import { useStore, SHELL } from "../store"
import { useProbe } from "../useProbe"
import { missionStart } from "../probeView"
import { pendingAnswer, sentLabel, sentTip } from "../answered"
import { useSettings, isUnsafeAgent, primaryAgentPreset } from "../settings"
import {
    getTail,
    getFullTail,
    getLastAt,
    relTime,
    sortForFollow,
    awaitedTermIds,
    promptFor,
    decisionContext
} from "../missionTail"
import { buildOwnership, oncePerKey, type OwnershipMap } from "../ownership"
import { baselineOf, nextChangedCounts } from "../agentSignals"
import { exitCodeOf } from "../termExit"
import { resolveTileState, tallySession, hasProcess } from "../tileState"
import { useKeyStatus } from "../keyStatus"
import { declaredFor, saidLine, saidFullTip } from "../declaredSignal"
import { backgroundLine } from "../hookProgress"
import { Icon } from "./Icon"
import { SessionModel } from "./SessionModel"
import { missionSentence, missionSentenceTip } from "../missionSentence"
import { summarizeSessions } from "../sessionSummary"
import { changesView, gitMissingAcross, goneProjectsKey, rememberChanges, rememberedChanges } from "../missionChanges"
import { countSource, type StatusKind } from "../missionCountSource"
import { useFolderStates } from "../folderStates"
import { locateProject } from "./FolderNotice"
import type { SystemInfo, GitHeadlineResult } from "../../../preload/index"
import { gitRowView, projectsDueForRead, quietProjects } from "../missionGitRow"
import { viewOnOpenFromMission } from "../projectSwitcher"


// Whether the ports wall is open, persisted across view switches + restarts
// (localStorage, the same lightweight store OverviewView's group folding and the
// project MRU use - no workspace-schema change needed). Default CLOSED: this is
// ambient machine state with no agent edge, and eighteen port pills belonging to
// Steam and SQL Server were the loudest object on a stranger's first project
// screen. Someone who wants it open only has to say so once.
const PORTS_OPEN_KEY = "devdeck.missionPortsOpen"
function loadPortsOpen(): boolean {
    try {
        return localStorage.getItem(PORTS_OPEN_KEY) === "1"
    } catch {
        return false
    }
}
function savePortsOpen(open: boolean): void {
    try {
        localStorage.setItem(PORTS_OPEN_KEY, open ? "1" : "0")
    } catch {
        /* storage unavailable - ignore */
    }
}

/**
 * The supervision home: every live agent across all projects as a tile (status +
 * a peek of its latest output), and a cross-project review queue of AI-produced
 * changes. Following agents is the primary activity — this is the default view.
 */
export function MissionControl(): JSX.Element {
    // The panel stays mounted (App toggles display) — gate all polling on the
    // Mission view actually being active so timers don't run in other views.
    const view = useStore((s) => s.view)
    const projects = useStore((s) => s.projects)
    const activeId = useStore((s) => s.activeId)
    const openLiveBoard = useStore((s) => s.openLiveBoard)
    const newTab = useStore((s) => s.newTab)
    const jumpToTerm = useStore((s) => s.jumpToTerm)
    const setActiveProject = useStore((s) => s.setActiveProject)
    const openChanges = useStore((s) => s.openChanges)
    const setReviewOpen = useStore((s) => s.setReviewOpen)
    const agentSessions = useStore((s) => s.agentSessions)
    const replySession = useStore((s) => s.replySession)
    const sessionCwd = useStore((s) => s.sessionCwd)
    // Subscribe to the slices the session list derives from so tiles refresh.
    const tabsByProject = useStore((s) => s.tabsByProject)
    const agentStatus = useStore((s) => s.agentStatus)
    const termAgents = useStore((s) => s.termAgents)
    const seen = useStore((s) => s.seen)
    // The PROVENANCE axis, a stable slice (never derived in the selector - see
    // the zustand trap in keyStatus.ts). Absence means DevDeck worked the status
    // out from pty bytes; a record means the agent stated it.
    const declared = useStore((s) => s.declared)
    const hooked = useStore((s) => s.hooked)
    const isHooked = useStore((s) => s.isHooked)
    const awaitsHelpers = useStore((s) => s.awaitsHelpers)
    // Keystroke answers already sent, so a tile can say so instead of offering
    // the same button again. A stable slice, like `seen`.
    const answered = useStore((s) => s.answered)
    const termNames = useStore((s) => s.termNames)
    // The two places an outstanding expectation on a session is recorded. Both
    // are stable slices, so subscribing to them is safe; the Set is derived in
    // the body below rather than inside a selector, because a SELECTOR returning
    // a fresh Set on every call is the getSnapshot trap (see NOTES). Deriving it
    // here carries none of that risk and needs no memo - one pass over
    // boardTasks, on a component that already re-renders once a second.
    const boardTasks = useStore((s) => s.boardTasks)
    const pipelineRun = useStore((s) => s.pipelineRun)
    // Both are stable slices; the primary agent and the active project are
    // derived below, outside any selector, for the getSnapshot reason above.
    const agents = useSettings((s) => s.agents)
    const openSettings = useSettings((s) => s.openSettings)
    const primaryAgent = primaryAgentPreset(agents)
    // The PATH probe decides whether the accent start control can keep its
    // word; `agents` is the stable slice and the hook keys on a string.
    const { report: probeReport } = useProbe(agents)
    const start = missionStart(primaryAgent, probeReport)
    const activeProject = projects.find((p) => p.id === activeId)
    void tabsByProject
    void agentStatus
    void termAgents
    void termNames

    // Held panes: "resume" is stamped on every agent pane at restore (store.ts,
    // the workspace load) and "restart" when a process exits. Either way there
    // is no process behind the tab.
    const paneHold = useStore((st) => st.paneHold)
    // Stable slice: sessions main reported as having lost their agent.
    const agentGone = useStore((st) => st.agentGone)
    // The same two facts, through the resolver every other surface reads, so
    // the tile's own dot cannot describe this session differently from its chip.
    // Declared ahead of the sort because the sort reads it too.
    const keyStatusOf = useKeyStatus()
    // Attention-first: the agent that needs you floats to the top - ranked on
    // the DERIVED status, so a dead session cannot hold the first slot with the
    // `attention` it died wearing.
    const sessions = sortForFollow(agentSessions(), keyStatusOf)
    // A quiet agent is only stalled if something is actually waiting on it.
    const awaited = awaitedTermIds(boardTasks, pipelineRun)
    const totalAgents = sessions.length

    // Tiles the user has expanded to see fuller recent output inline.
    const [expanded, setExpanded] = useState<Set<string>>(new Set())
    // Reply drafts per session. Local, and cleared on send: a half-typed reply is
    // not worth persisting, and every tile holding one would be state churn on a
    // component that re-renders once a second.
    const [drafts, setDrafts] = useState<Record<string, string>>({})
    const toggleExpand = (id: string): void =>
        setExpanded((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })

    // Poll the output peeks (tails live outside the store, updated by the pty stream).
    const [, setTick] = useState(0)
    useEffect(() => {
        if (view !== "mission") return
        setTick((t) => t + 1) // refresh peeks immediately on entering the view
        const iv = setInterval(() => setTick((t) => t + 1), 1000)
        return () => clearInterval(iv)
    }, [view])

    // Per-project uncommitted-change counts for the review queue. `null` for a
    // project whose count could not be read — the queue says so instead of
    // dropping the row, which read as "this one is clean".
    //
    // Seeded from the last answers Mission had (`rememberedChanges`), so a
    // remount shows what was known, marked as rechecking, rather than going
    // back to "Checking…". `fresh` is which projects this mount has re-read.
    const [changes, setChanges] = useState<Record<string, number | null>>(rememberedChanges)
    const [fresh, setFresh] = useState<Record<string, true>>({})
    // Per project, aggregated by gitMissingAcross: a single boolean set from
    // the newest answer let one project speak for every other.
    const [gitMissingBy, setGitMissingBy] = useState<Record<string, boolean>>({})
    const answer = (id: string, n: number | null): void => {
        rememberChanges(id, n)
        setChanges((prev) => ({ ...prev, [id]: n }))
        setFresh((prev) => (prev[id] ? prev : { ...prev, [id]: true }))
    }
    // The typed `git:status` answer per project (id + path), which decides
    // whether the 8 s change-list poll below may count that project's list
    // instead of asking `git:status` again - see missionCountSource. Refs: the
    // poll reads them, nothing renders them.
    const lastStatus = useRef(new Map<string, StatusKind>())
    const statusInFlight = useRef(new Set<string>())
    const countProjects = useRef(projects)
    countProjects.current = projects
    const statusKey = (p: { id: string; path: string }): string => p.id + "\0" + p.path
    const readStatus = (p: { id: string; path: string }): void => {
        const key = statusKey(p)
        // Mount, focus and the poll can all ask at once; one read answers them.
        if (statusInFlight.current.has(key)) return
        statusInFlight.current.add(key)
        window.api.git
            .status(p.path)
            // `g.changes` is already the honest answer in all four cases -
            // a count, 0 for a folder that is simply not a repo, and null
            // when the count is unknown (a failed `git status`, or a cwd
            // that does not resolve). `g.isRepo ? g.changes : 0` threw the
            // null away, because a missing folder is ALSO isRepo:false,
            // and reported 0 uncommitted changes for a folder that is gone.
            .then((g) => {
                lastStatus.current.set(key, g)
                const m = !!g.gitMissing
                setGitMissingBy((prev) => (prev[p.id] === m ? prev : { ...prev, [p.id]: m }))
                answer(p.id, g.changes)
            })
            // The IPC itself failing is the same unknown as a failed
            // `git status` inside it — record it, don't leave the row
            // showing the last number as though it were current.
            .catch(() => {
                lastStatus.current.delete(key)
                answer(p.id, null)
            })
            .finally(() => statusInFlight.current.delete(key))
    }
    // Typed reads on entering Mission, on a project-list change and on focus.
    // There is no timer here any more: the periodic count rides the 8 s
    // change-list poll (fetchOwn below), which already walks these trees.
    // This ran `git:status` per project every 10 s on top of it - the same
    // `status -uall` twice for one "N changed", 53 of Mission's 302 spawns a
    // minute at 8 projects were this.
    useEffect(() => {
        if (view !== "mission") return
        const readAll = (): void => {
            if (document.hidden) return
            for (const p of projects) readStatus(p)
        }
        readAll()
        window.addEventListener("focus", readAll)
        // The hidden-skip above made the first read a no-op whenever Mission
        // mounted behind another window (Chromium marks a fully covered window
        // hidden), and nothing asked again until the next tick: measured, the
        // rows arrive 133ms after load when visible and never in 30s while
        // covered. Becoming visible is exactly when the answer is wanted -
        // DeckStatus already listened for it, which is why the status bar had a
        // count while Mission still said "Checking…".
        document.addEventListener("visibilitychange", readAll)
        return () => {
            window.removeEventListener("focus", readAll)
            document.removeEventListener("visibilitychange", readAll)
        }
    }, [view, projects])

    // One quiet git line per project at rest. Read on entering Mission and on
    // window focus - never on a timer, and never a fetch: a branch nobody is
    // working on does not move by itself, and the focus read catches a commit
    // made in another window. `undefined` = not answered yet, `null` = the IPC
    // failed; gitRowView draws both, and neither as a branch.
    const [heads, setHeads] = useState<Record<string, GitHeadlineResult | null>>({})
    // Keyed on what git is asked about (ids + paths), not on the `projects`
    // array: a rename, emoji or group change replaces that array, and must not
    // re-spawn git for every project. The per-project throttle lives in a ref
    // so a re-run of the effect does not reset it.
    const gitLastRead = useRef(new Map<string, number>())
    const gitProjects = useRef(projects)
    gitProjects.current = projects
    const gitKey = projects.map((p) => p.id + "\0" + p.path).join("\n")
    useEffect(() => {
        if (view !== "mission") return
        const readAll = (): void => {
            // Alt-tabbing through windows fires focus in bursts; one read per
            // few seconds is all a resting branch can need.
            for (const p of projectsDueForRead(gitProjects.current, gitLastRead.current, Date.now(), 5000)) {
                window.api.git
                    .headline(p.id)
                    // Not gated on this effect run: the throttle stamp outlives
                    // the run, so an answer dropped on a re-run would not be
                    // asked again for 5s and the row would sit on "reading".
                    .then((h) => setHeads((prev) => ({ ...prev, [p.id]: h })))
                    .catch(() => setHeads((prev) => ({ ...prev, [p.id]: null })))
            }
        }
        readAll()
        window.addEventListener("focus", readAll)
        return () => window.removeEventListener("focus", readAll)
    }, [view, gitKey])

    // Ambient system state (Docker + listening ports).
    const [sys, setSys] = useState<SystemInfo | null>(null)
    const [portsOpen, setPortsOpen] = useState<boolean>(loadPortsOpen)
    useEffect(() => {
        if (view !== "mission") return
        let on = true
        const fetchSys = (): void => {
            if (document.hidden) return
            window.api.system.info().then((s) => on && setSys(s)).catch(() => undefined)
        }
        fetchSys()
        // Each read spawns tasklist + docker + netstat (~500ms). Collapsed, the
        // section only needs to know whether there is anything to show, so it is
        // read on entry and on focus; the 8s poll runs only while the wall is open.
        const iv = portsOpen ? setInterval(fetchSys, 8000) : undefined
        // Same hidden-skip, same fix as the change counts above.
        document.addEventListener("visibilitychange", fetchSys)
        window.addEventListener("focus", fetchSys)
        return () => {
            on = false
            if (iv) clearInterval(iv)
            document.removeEventListener("visibilitychange", fetchSys)
            window.removeEventListener("focus", fetchSys)
        }
    }, [view, portsOpen])
    const showSystem = !!sys && (sys.docker.length > 0 || sys.ports.length > 0)
    const togglePorts = (): void =>
        setPortsOpen((prev) => {
            savePortsOpen(!prev)
            return !prev
        })

    // Every listening socket used to get its own chip — two dozen of them, mostly
    // OS noise in the dynamic/ephemeral range (49152+ on Windows) plus whatever
    // tooling happened to be attached. Keep the ones that plausibly belong to a
    // dev server up front and fold the rest into one chip.
    const EPHEMERAL_FROM = 32768
    const allPorts = [...(sys?.ports ?? [])].sort((a, b) => a.port - b.port)
    const devPorts = allPorts.filter((p) => p.port < EPHEMERAL_FROM)
    const otherPorts = allPorts.filter((p) => p.port >= EPHEMERAL_FROM)

    // File-ownership / conflict map: which agent is changing which files, across worktrees.
    const [ownership, setOwnership] = useState<OwnershipMap | null>(null)
    // Paths each session has made dirty since it started, from the SAME read the
    // ownership map makes below — the chip adds no git call of its own.
    const [changedBySession, setChangedBySession] = useState<Record<string, number | null>>({})
    useEffect(() => {
        if (view !== "mission") return
        let on = true
        const fetchOwn = async (): Promise<void> => {
            if (document.hidden) return
            const st = useStore.getState()
            // One read per directory per tick: sessions sharing a tree (the
            // default, no worktrees) used to run identical `git status`es, two
            // spawns each - 61-67 spawns per 30 s for five sessions in one
            // 17k-file repo. Each session still maps the shared result itself,
            // and a failed read is still null for every session that shares it.
            const changes = oncePerKey((cwd) => window.api.git.changes(cwd))
            // The review queue's per-project count, from the SAME reads: a
            // project whose folder a session also works in costs nothing
            // extra. Only a project git:status last called a readable repo is
            // counted from its list; the rest, and any list that fails, go
            // back to git:status, which can say WHY (not a repo, git missing,
            // unborn, folder gone) where a rejected list cannot.
            for (const p of countProjects.current) {
                if (countSource(lastStatus.current.get(statusKey(p))) === "status") {
                    readStatus(p)
                    continue
                }
                void changes(p.path)
                    .then((cs) => on && answer(p.id, cs.length))
                    .catch(() => on && readStatus(p))
            }
            const entries = await Promise.all(
                st.agentSessions().map(async (s) => ({
                    termId: s.termId,
                    sessionName: s.sessionName,
                    projectName: s.projectName,
                    // Carried, not re-derived: the ownership map keys sessions by
                    // TREE (two worktrees of one project cannot collide), and it
                    // has to be the same directory the read below used.
                    cwd: st.sessionCwd(s.termId),
                    // null, not [] - a failed read is UNKNOWN, not "nothing changed".
                    // git.changes rejects on purpose (a transient failure: a repo
                    // mid-rebase, an index.lock another agent holds, the timeout) so
                    // each caller can decide what unknown means; writing [] here made
                    // this caller silently choose "nothing" for a user-visible
                    // per-session claim, so a session with 12 changed files could
                    // drop to CHANGED · 0 files (losing its Review button) for one
                    // poll and flip back 8 seconds later.
                    // M6: through sessionCwd, not a second spelling of it.
                    // `?? projectPath` and `|| projectPath` disagree for an
                    // empty-string termCwd entry, so the conflict map could
                    // read a different directory than the card evidence for
                    // the same session - the mismatch b66a23e existed to end.
                    files: await changes(st.sessionCwd(s.termId))
                        .then((cs) => cs.map((c) => c.path) as string[] | null)
                        .catch(() => null)
                }))
            )
            if (!on) return
            // Ownership only reflects sessions whose read succeeded this tick -
            // a failed one is simply absent from `ok` for this poll. The changed
            // count carries the failure instead: nextChangedCounts writes null
            // for that session, so the tile declines to make a file claim rather
            // than reading 0 or a count that was true eight seconds ago.
            const ok = entries.filter(
                (e): e is {
                    termId: string
                    sessionName: string
                    projectName: string
                    cwd: string
                    files: string[]
                } => e.files !== null
            )
            // The baseline goes in with the dirty list, so the map attributes to
            // a session only what appeared AFTER it started. Without it, every
            // session in a shared tree owned every dirty file in that tree and
            // the header claimed a red conflict per file - for two sessions that
            // had written nothing. Same evidence the tiles' CHANGED count uses,
            // so the two halves of this view can no longer disagree.
            setOwnership(buildOwnership(ok.map((e) => ({ ...e, baseline: baselineOf(e.termId) }))))
            setChangedBySession((prev) => nextChangedCounts(prev, entries))
        }
        void fetchOwn()
        const iv = setInterval(() => void fetchOwn(), 8000)
        // Same hidden-skip, same fix as the change counts above.
        const onVisible = (): void => void fetchOwn()
        document.addEventListener("visibilitychange", onVisible)
        return () => {
            on = false
            clearInterval(iv)
            document.removeEventListener("visibilitychange", onVisible)
        }
    }, [view])

    // A project belongs in the queue when it has changes AND when nobody could
    // find out whether it has any. `?? 0` used to drop the second case, so a
    // repo mid-rebase or holding an index.lock was reported as reviewed.
    // `undefined` (not polled yet) is still excluded: that is a gap of one
    // interval on mount, not an answer.
    const inFlightKey = sessions
        .filter((s) => (changedBySession[s.termId] ?? 0) > 0)
        .map((s) => s.projectId)
        .sort()
        .join("|")
    const inFlight = useMemo(() => new Set(inFlightKey ? inFlightKey.split("|") : []), [inFlightKey])
    // In-flight projects git re-read after the session's report (see changesView).
    const [reread, setReread] = useState<ReadonlySet<string>>(() => new Set())
    const gitMissing = gitMissingAcross(projects, gitMissingBy)
    // The store's own map (stable); the Set is derived outside the selector.
    const folderStates = useFolderStates((s) => s.states)
    const goneKey = goneProjectsKey(projects, folderStates, heads)
    const gone = useMemo(() => new Set(goneKey ? goneKey.split("|") : []), [goneKey])
    const review = changesView(projects, changes, fresh, { gitMissing, inFlight, reread, folderMissing: gone })
    // A session just reported changed files in a project git last called
    // clean: re-read that project now instead of at the next 8 s tick.
    useEffect(() => {
        if (view !== "mission") return
        let on = true
        // A project that left in-flight forgets its re-read: the next report
        // is new evidence, and a 0 older than it is not an answer again.
        setReread((prev) => {
            const kept = [...prev].filter((id) => inFlight.has(id))
            return kept.length === prev.size ? prev : new Set(kept)
        })
        const settle = (id: string, n: number | null): void => {
            if (!on) return
            answer(id, n)
            setReread((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
        }
        for (const p of projects) {
            if (!inFlight.has(p.id) || changes[p.id] !== 0) continue
            window.api.git
                .status(p.path)
                .then((g) => settle(p.id, g.changes))
                .catch(() => settle(p.id, null))
        }
        return () => {
            on = false
        }
    }, [view, inFlight])

    // A project row's name opens that project. The rows looked like a project
    // list and did nothing (audit2 NEWUSER-4).
    const openProject = (projectId: string): void => {
        void setActiveProject(projectId).then(() => {
            const st = useStore.getState()
            const next = viewOnOpenFromMission(st.view)
            if (next !== st.view) st.setView(next)
        })
    }

    const openReviewFor = (projectId: string): void => {
        setActiveProject(projectId)
        setReviewOpen(true)
    }

    // Resolve every tile's state ONCE per render, here, rather than inside the
    // grid's map: the header's sentence and the grid itself
    // must agree on what each tile is saying, and resolving twice (once for
    // the count, once per tile) would double the per-tile work this component
    // already does once a second for no reason.
    const now = Date.now()
    const resolved = sessions.map((s) => {
        // What this session IS, before the tile claims anything about it. The
        // chip had the rule and the tile's own dot and left border did not, so
        // one tile said NOT RUNNING in words while wearing the resting form of
        // a live agent 20px away - and `promptFor` was status-blind, which is
        // how a dead session could still have relayed a question (`prompt`
        // outranks the NOT-RUNNING rule inside resolveTileState).
        const keyStatus = keyStatusOf(s)
        const prompt = promptFor(s, keyStatus)
        const input = {
            status: s.status,
            prompt,
            exitCode: exitCodeOf(s.termId),
            lastAt: getLastAt(s.termId),
            // Passed through as-is, never `?? 0` and never `?? null`. An absent
            // entry is `undefined` - a session nobody has polled yet - and that
            // is a quieter fact than `null`, which means a poll ran and failed.
            changedCount: changedBySession[s.termId],
            awaited: awaited.has(s.termId) && !awaitsHelpers(s.termId),
            alive: !!termAgents[s.termId],
            // The tile is now asked the same question the header's "N running"
            // already asked: is there a process behind this tab? A restored
            // pane's pty died with the previous app process, and every status
            // below "held" describes a running agent.
            held: paneHold[s.termId],
            // Main refused an answer because the agent exited (agentGone.ts).
            agentGone: s.termId in agentGone
        }
        return { s, prompt, keyStatus, input, st: resolveTileState(input, now) }
    })
    // A project is "at rest" when no session in it has a live process - the
    // same hasProcess question the tiles ask, so a held or exited pane does
    // not keep its project off the list.
    const running = new Set(resolved.filter((r) => hasProcess(r.input, r.input.held)).map((r) => r.s.projectId))
    const atRest = quietProjects(projects, running)
    // The headline sentence, from the same buckets the deck strip and the
    // deck bar count (sessionSummary.ts): each tile through `tallySession`,
    // i.e. `wantKind` with `seen` for whether it nags and `sessionVerdict` for
    // what it is. "Running" is hasProcess - NOT `sessions.length`, which
    // counts tabs. A hand-back is DECLARED only when the agent stated the very
    // state the tile paints over its hook (declaredFor's two gates); anything
    // else is DevDeck's reading of a quiet terminal and says "possibly".
    const headline = summarizeSessions(
        resolved.map((r) => ({
            tally: tallySession(r.input, now, !!seen[r.s.termId]),
            project: r.s.projectName,
            declared: declaredFor(declared, r.s.termId, r.keyStatus) !== null
        }))
    )

    /**
     * The AGENTS empty state's one control — the only accent on this screen.
     *
     * Three states, because there are three. A project with an agent command
     * gets the act itself; a project with none gets the place to configure one
     * (DevDeck runs CLIs the user installs, so "start an agent" would be a
     * button that cannot keep its word); and with no active project there is no
     * cwd to spawn into, so `newTab` would no-op silently and nothing is
     * offered instead of a control that lies.
     *
     * `primaryAgent` comes from `primaryAgentPreset`, the one definition the
     * terminal tab bar's `+ <agent>` button and `Ctrl+Shift+Enter` also use, so
     * all three controls that claim to start "the" agent start the same one.
     * Until 29b257d the chord resolved `agents[0]` instead, and this comment
     * recorded that the chord was deliberately not cited because the
     * equivalence did not hold. It holds now; the history is kept because the
     * omission it explains would otherwise look like an oversight.
     */
    let startControl: JSX.Element | null = null
    if (activeProject && primaryAgent && start === "terminal") {
        // The probe looked for the command and did not find it, so an accent
        // "Start a Claude session" would most likely open a pane that says
        // "not recognized". A shell is the act that will work; the agent
        // stays one click away on the Terminal launcher, which also covers
        // the alias case a PATH walk cannot see.
        startControl = (
            <button
                className="accent"
                onClick={() => newTab(SHELL)}
                data-tip={`${primaryAgent.name} wasn't found on your PATH, so this opens a plain terminal in ${activeProject.name}. If it runs from an alias, start it from the Terminal view.`}
            >
                New terminal
            </button>
        )
    } else if (activeProject && primaryAgent && start === "agent") {
        const risk = isUnsafeAgent(primaryAgent.command)
            ? ` This one skips permission prompts, so it can edit and run anything in ${activeProject.name} without asking.`
            : ""
        startControl = (
            <button
                className="accent"
                onClick={() => newTab(primaryAgent.id)}
                data-tip={`Starts ${primaryAgent.name} in ${activeProject.name} and switches to the terminal.${risk}`}
            >
                Start a {primaryAgent.name} session
            </button>
        )
    } else if (activeProject) {
        startControl = (
            <button
                className="accent"
                onClick={() => openSettings("agents")}
                data-tip="DevDeck runs agent CLIs you install yourself. Add one and it becomes a launch card."
            >
                Set up an agent command
            </button>
        )
    }

    return (
        <div className="mission">
            <div className="mission-section">
                <div className="mission-head">
                    {/* The section names itself, like "Uncommitted changes" and
                        "Ports in use" below it - without it, Live board sat
                        alone at the top right and read as a stray label. */}
                    <span className="section-label">Sessions</span>
                    {/* One sentence, replacing the AGENTS label + "N running"
                        counter - see missionSentence.ts for the wording rules. */}
                    {/* Not rendered with no sessions at all: the empty state
                        below already says so, and saying it twice reads as noise. */}
                    {totalAgents > 0 && (
                        <span className="mission-sentence" data-tip={missionSentenceTip(headline)}>
                            {missionSentence(headline)}
                        </span>
                    )}
                    <button
                        className="btn-min mission-liveboard"
                        onClick={openLiveBoard}
                        data-tip="Every session's live terminal, across projects - answer prompts without opening a tab"
                    >
                        Live board
                    </button>
                </div>
                {totalAgents === 0 ? (
                    <>
                        {/* The prose this replaced pointed at an icon-only ＋ on
                            the deck and at "the command palette", neither of
                            which a stranger can name - and Task 13 lands a new
                            project on Terminal, so the way to reach this state
                            is now to arrive on Mission with nothing running.
                            Written against CommandLauncher's empty state: say
                            what is true, then give the act its own control. */}
                        <div className="muted mission-empty">
                            No agent sessions yet. Start one and it appears here as a tile you can
                            watch and reply to, from whichever project it is running in.
                        </div>
                        {/* An unclassed block wrapper on purpose: .mission-section
                            is a column flex, so a bare button would stretch to
                            the full width of the pane. This keeps it intrinsic
                            and left-aligned with the section, and adds no CSS. */}
                        <div>{startControl}</div>
                    </>
                ) : (
                    <div className="mission-grid">
                        {resolved.map(({ s, prompt, keyStatus, st }, tileIndex) => {
                            const ago = relTime(now, getLastAt(s.termId))
                            const isExpanded = expanded.has(s.termId)
                            const askContext = prompt ? decisionContext(s.termId) : ""
                            const stalled = st.kind === "stalled"
                            // An answer we sent moments ago and have heard nothing
                            // back about yet. Time-boxed rather than cleared on the
                            // agent's next byte - see ANSWERED_MS in answered.ts,
                            // which Overview's cards read too so one click cannot
                            // read as confirmed here and unconfirmed there.
                            const sent = pendingAnswer(answered[s.termId], now)
                            // changedBySession starts {} on mount (and briefly holds a
                            // stale count after a session's own reply while the next
                            // poll is in flight), so a session that is really CHANGED
                            // can read WAITING for one interval, show the reply box,
                            // and then flip to CHANGED - removing the box out from
                            // under a draft that was never sent. A draft keeps its
                            // input reachable across a state change like that one -
                            // but only where a reply still means something: nothing is
                            // listening on a dead process (exited()'s own comment says
                            // so), and NEEDS YOU is answered by the prompt's own two
                            // buttons, not by free text beside them. Without this
                            // narrowing, a half-typed reply on a WAITING/ASKING/STALLED
                            // tile whose process then exits - or that resolves to a
                            // parsed prompt - would keep rendering a control that
                            // cannot do anything, which is exactly the class of lie
                            // this feature exists to prevent.
                            // Did the agent STATE this, or did DevDeck work it out?
                            // Gated to the two hand-over states and to a record
                            // whose state matches the one being painted - see
                            // declaredFor, which is what stops "the agent said
                            // so" appearing over a process that has since died.
                            const said = declaredFor(declared, s.termId, keyStatus)
                            // What it left running, on the same line as what it
                            // said, so the tile keeps its height.
                            const background =
                                keyStatus !== "not-running" && isHooked(s.termId)
                                    ? backgroundLine(hooked[s.termId])
                                    : null
                            const spoken = [background, said && saidLine(said)].filter(Boolean).join(" · ")
                            const hasDraft = !!(drafts[s.termId] ?? "").trim()
                            const canReply =
                                st.actions.includes("reply") ||
                                (hasDraft && st.kind !== "exited" && st.kind !== "needs-you")
                            return (
                                <div
                                    key={s.termId}
                                    className={"mission-tile status-" + keyStatus + (stalled ? " stalled" : "")}
                                    data-tip={st.detail ?? (ago ? `Last output ${ago} ago` : undefined)}
                                    onClick={() => jumpToTerm(s.termId)}
                                >
                                    <div className="mission-tile-head">
                                        <span className={"tab-dot claude status-" + keyStatus} />
                                        {/* I3: the wrapper is no longer role="button", so this is the
                                            one focusable, announced control for "jump to this session" -
                                            without it, a screen-reader user would have no way to reach
                                            what the mouse's onClick above still does. The trace shows
                                            silence as a flatline, which a screen reader cannot see, so
                                            the sentence it replaces lives in this label along with
                                            everything else a sighted user reads off the tile (badge
                                            included), since the chip and question below now read as
                                            ordinary text rather than being swallowed by a wrapper label. */}
                                        <button
                                            className="mission-tile-name"
                                            aria-label={[
                                                s.sessionName,
                                                s.projectName,
                                                s.badge,
                                                st.chip,
                                                // Provenance is a WORD, so it is
                                                // already announced - but only if
                                                // it is in the label that stands in
                                                // for everything on the tile.
                                                spoken,
                                                st.detail
                                            ]
                                                .filter(Boolean)
                                                .join(" · ")}
                                            onClick={(e) => {
                                                e.stopPropagation()
                                                jumpToTerm(s.termId)
                                            }}
                                        >
                                            {s.sessionName}
                                        </button>
                                        <span className="agent-badge sm">{s.badge}</span>
                                        <button
                                            className="mission-tile-expand"
                                            aria-label={isExpanded ? "Collapse" : "Show recent output"}
                                            data-tip={isExpanded ? "Collapse" : "Show recent output"}
                                            onClick={(e) => {
                                                e.stopPropagation()
                                                toggleExpand(s.termId)
                                            }}
                                        >
                                            {isExpanded ? "−" : "⋯"}
                                        </button>
                                    </div>
                                    <div className="mission-tile-proj muted small">
                                        {s.projectName}
                                        <SessionModel termId={s.termId} agentId={s.agentId} status={keyStatus} />
                                    </div>
                                    {isExpanded ? (
                                        <pre className="mission-tile-full">
                                            {getFullTail(s.termId) || "(no output yet)"}
                                        </pre>
                                    ) : (
                                        <div
                                            className={"mission-tile-peek" + (askContext ? " is-prompt" : "")}
                                            data-tip={askContext || undefined}
                                        >
                                            {/* Asking: what is being approved, not the
                                                last screen line (which is the Deny option). */}
                                            {askContext || getTail(s.termId) || (
                                                <span className="muted">
                                                    {st.kind === "not-running"
                                                        ? "Not started - open it to run."
                                                        : "No output yet."}
                                                </span>
                                            )}
                                        </div>
                                    )}
                                    <div className={"mtile-chip tone-" + st.tone}>
                                        <span className="mtile-mark" aria-hidden="true">
                                            {st.mark}
                                        </span>
                                        {st.chip}
                                    </div>
                                    {/* PROVENANCE, in words. Above `.mtile-q`
                                        deliberately: that line is the question
                                        DevDeck PARSED off the terminal and is what
                                        Approve/Deny will answer, so it stays
                                        adjacent to the buttons. This one is the
                                        agent's own sentence, and the two are
                                        different evidence about the same turn -
                                        which is the whole point of the axis, so
                                        neither replaces the other when both exist.
                                        No mark, no accent, no new token: the
                                        quotation marks are the form channel and
                                        the verb "said" is the signal. */}
                                    {spoken && (
                                        <div
                                            className="mtile-said"
                                            data-tip={[background, said && saidFullTip(said)].filter(Boolean).join("\n")}
                                        >
                                            {spoken}
                                        </div>
                                    )}
                                    {st.kind === "needs-you" && st.detail && (
                                        <div className="mtile-q" data-tip={st.detail}>
                                            {st.detail}
                                        </div>
                                    )}
                                    {(st.actions.length > 0 || canReply) && (
                                        <div className="mtile-actions" onClick={(e) => e.stopPropagation()}>
                                            {st.actions.includes("approve") &&
                                                prompt &&
                                                (sent ? (
                                                    /* The confirmation that did not exist: the
                                                       question stays visible (nobody knows yet
                                                       whether the answer was taken), but the two
                                                       live buttons are replaced by what was sent,
                                                       so the natural second press has nothing to
                                                       hit. It says "sent", never "approved". */
                                                    <span
                                                        className="muted small"
                                                        data-tip={sentTip(sent.keys)}
                                                    >
                                                        {sentLabel(sent.keys)}
                                                    </span>
                                                ) : (
                                                    <ApproveButtons termId={s.termId} prompt={prompt} slot={`tile:${tileIndex}`} />
                                                ))}
                                            {st.actions.includes("review") && (
                                                <button
                                                    className="mtile-act"
                                                    data-tip="Open this session's changes"
                                                    onClick={() => openChanges(sessionCwd(s.termId), s.sessionName)}
                                                >
                                                    Review
                                                </button>
                                            )}
                                            {canReply && (
                                                <input
                                                    className="mtile-reply"
                                                    placeholder="Reply…"
                                                    aria-label={`Reply to ${s.sessionName}`}
                                                    value={drafts[s.termId] ?? ""}
                                                    onChange={(e) =>
                                                        setDrafts((d) => ({ ...d, [s.termId]: e.target.value }))
                                                    }
                                                    onKeyDown={(e) => {
                                                        if (e.key !== "Enter") return
                                                        replySession(s.termId, drafts[s.termId] ?? "")
                                                        setDrafts((d) => ({ ...d, [s.termId]: "" }))
                                                    }}
                                                />
                                            )}
                                        </div>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>

            <div className="mission-section">
                <div className="mission-head">
                    <span className="section-label">Uncommitted changes</span>
                    {/* The title now says what the list is, so the subtitle carries
                        only what the title cannot: this counts hand-written and
                        AI-written work alike, because git cannot tell them apart. */}
                    <span className="muted small">hand-written and agent-written alike</span>
                </div>
                {review.kind === "checking" ? (
                    // Never answered is unknown, not zero: saying "no changes"
                    // before git has answered was a false claim on every launch.
                    <div className="muted mission-empty">Checking your projects for changes…</div>
                ) : review.kind === "no-git" ? (
                    <div className="muted mission-empty">
                        Git was not found on PATH, so DevDeck can't check your projects for changes.
                    </div>
                ) : review.kind === "none" ? (
                    <div className="muted mission-empty">
                        No uncommitted changes across your projects{review.rechecking ? "" : "."}
                        {review.rechecking && <span className="mission-stale"> · rechecking…</span>}
                    </div>
                ) : (
                    <div className="mission-review">
                        {review.rows.map((row) => {
                            const p = projects.find((x) => x.id === row.id)!
                            return (
                            <div key={p.id} className="mission-review-row">
                                <button
                                    className="mission-review-proj mission-proj-open"
                                    onClick={() => openProject(p.id)}
                                    data-tip={`Open ${p.name}`}
                                >
                                    {p.name}
                                </button>
                                <span className="muted small">
                                    {row.text}
                                    {row.rechecking && <span className="mission-stale"> · rechecking…</span>}
                                </span>
                                <div className="mission-review-actions">
                                    <button onClick={() => openChanges(p.path, p.name)}>Diff</button>
                                    {/* Named for what it does. It was "Lenses", which
                                        opened a panel called "Review with agents". */}
                                    <button onClick={() => openReviewFor(p.id)} data-tip={glossaryTip("lenses")}>
                                        Review with agents…
                                    </button>
                                </div>
                            </div>
                            )
                        })}
                    </div>
                )}
            </div>

            {/* ideas-round: misc - the per-project git line */}
            {atRest.length > 0 && (
                <div className="mission-section">
                    <div className="mission-head">
                        <span className="section-label" data-tip={glossaryTip("atrest")}>
                            Projects at rest
                        </span>
                        {/* The only time on a row is the last COMMIT's age, so the header
                            must not name a fetch; the fetch caveat lives in the
                            ↑↓ tip, the one figure it qualifies. */}
                        <span className="muted small">no agent running</span>
                    </div>
                    <div className="mission-git">
                        {atRest.map((p) => {
                            const v = gitRowView(heads[p.id], now)
                            return (
                                <div key={p.id} className="mission-git-row">
                                    <button
                                        className="mission-git-proj mission-proj-open"
                                        onClick={() => openProject(p.id)}
                                        data-tip={`Open ${p.name}`}
                                    >
                                        {p.name}
                                    </button>
                                    {v.note ? (
                                        <>
                                            <span className="mission-git-note">{gone.has(p.id) ? "folder not found" : v.note}</span>
                                            {/* The banner's own verb, so the row offers the one
                                                act that can change its state. */}
                                            {gone.has(p.id) && (
                                                <button className="btn-min mission-git-locate" onClick={() => void locateProject(p.id)}>
                                                    Locate&hellip;
                                                </button>
                                            )}
                                        </>
                                    ) : (
                                        <>
                                            <span className="mission-git-branch" data-tip={v.branch}>
                                                <Icon name="gitBranch" size={12} />
                                                {v.branch}
                                            </span>
                                            {v.sync && (
                                                <span className="mission-git-sync" data-tip={v.syncTip}>
                                                    {v.sync}
                                                </span>
                                            )}
                                            <span className="mission-git-subject" data-tip={v.subjectTip}>
                                                {v.subject}
                                            </span>
                                            {v.ago && (
                                                <span className="mission-git-ago" data-tip="When the last commit was made">
                                                    <span className="sr-only">Last commit </span>
                                                    {v.ago}
                                                </span>
                                            )}
                                        </>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                </div>
            )}

            {ownership && ownership.files.length > 0 && (
                <div className="mission-section">
                    <div className="mission-head">
                        <span className="section-label">In-flight changes</span>
                        {/* The claim and the fact behind it, in the same place. The
                            count used to be the whole dirty tree seen twice, so it
                            went red on any dirty repo with two sessions; it now
                            counts only files that were not there when the sessions
                            started, and the tip says what that does and does not
                            prove. See buildOwnership. */}
                        <span
                            className={"muted small" + (ownership.conflicts > 0 ? " mission-own-warn" : "")}
                            data-tip={
                                ownership.conflicts > 0
                                    ? `${ownership.conflicts} file${ownership.conflicts === 1 ? "" : "s"} here appeared after two or more sessions in the same working tree had already started. DevDeck can't tell which session wrote them - only that nobody inherited them. Two agents in one working tree overwrite each other.`
                                    : "Files that appeared after a session started, in that session's working tree. A change that was already there when it launched belongs to the tree, not to the agent."
                            }
                        >
                            {ownership.conflicts > 0
                                ? `${ownership.conflicts} conflict${ownership.conflicts === 1 ? "" : "s"}`
                                : "changed since these sessions started"}
                        </span>
                    </div>
                    <div className="mission-own">
                        {ownership.files.slice(0, 30).map((f) => (
                            <div
                                key={f.projectName + " " + f.path}
                                className={"mission-own-row" + (f.owners.length > 1 ? " conflict" : "")}
                            >
                                <span className="mission-own-path">{f.path}</span>
                                <span className="muted small">{f.projectName}</span>
                                <span className="mission-own-owners">
                                    {f.owners.map((o) => (
                                        <button
                                            key={o.termId}
                                            className="mission-own-chip"
                                            onClick={() => jumpToTerm(o.termId)}
                                        >
                                            {o.sessionName}
                                        </button>
                                    ))}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {showSystem && (
                <div className="mission-section">
                    <div className="mission-head">
                        {/* Sentence case, unlike the uppercase labels above it, and
                            deliberately: "SYSTEM" named an internal concept, and a
                            stranger read it as "something about my system is wrong". */}
                        <span className="section-label">Ports in use on this PC</span>
                        <button
                            className="btn-min"
                            aria-expanded={portsOpen}
                            aria-label={
                                portsOpen
                                    ? "Hide ports in use on this PC"
                                    : "Show ports in use on this PC"
                            }
                            onClick={togglePorts}
                        >
                            <Icon name={portsOpen ? "chevronDown" : "chevronRight"} size={12} />{" "}
                            {portsOpen ? "hide" : "show"}
                        </button>
                    </div>
                    {/* Shown whether or not the wall is open - collapsed, it is what
                        tells you what "show" would reveal, and that these ports are
                        not DevDeck's. */}
                    <div className="muted small">every process listening right now, not only DevDeck</div>
                    {portsOpen && (
                        <div className="mission-system">
                            {sys!.docker.map((c) => (
                                <span key={"d" + c.name} className="mission-chip" data-tip={c.ports || c.status}>
                                    <span className="mission-chip-dot ok" /> {c.name}
                                    <span className="muted small"> {c.status}</span>
                                </span>
                            ))}
                            {devPorts.map((p) => (
                                // The owner in the chip's text, not only its tip: a
                                // hover tip on a span is unreadable by keyboard or
                                // touch, and "who holds :3011" is the whole question
                                // when a dev server says EADDRINUSE.
                                <span key={"p" + p.port} className="mission-chip">
                                    :{p.port}
                                    <span className="muted small">
                                        {" "}
                                        {p.name ? `${p.name} · pid ${p.pid}` : `pid ${p.pid}`}
                                    </span>
                                </span>
                            ))}
                            {otherPorts.length > 0 && (
                                <span
                                    className="mission-chip muted"
                                    data-tip={`Ephemeral / high ports (${EPHEMERAL_FROM}+), usually not dev servers: ${otherPorts
                                        .map((p) => p.port)
                                        .join(", ")}`}
                                >
                                    +{otherPorts.length} more
                                </span>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}
