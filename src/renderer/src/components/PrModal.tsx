import { useEffect, useState } from "react"
import { useStore } from "../store"
import { Icon } from "./Icon"
import { Modal, ModalBoundary } from "./Modal"
import type { RemoteInfo } from "../../../preload/index"

/**
 * Pull-request composer - pushes the current branch and opens a PR. On Azure
 * DevOps it creates the PR via the API and opens it; on GitHub/other it pushes,
 * then opens the host's "create PR" page. Completes the ticket → branch →
 * review → PR loop.
 *
 * The Azure path needs a PAT, and 0.14.0 deleted the panel that saved one, so
 * only a token stored before then can be used and a fresh install cannot add
 * one. That is the one live caller the Work deletion had to keep - the module
 * was believed dead and was not.
 */
export function PrModal(): JSX.Element | null {
    const close = useStore((s) => s.closePr)
    return (
        <ModalBoundary
            title="The pull-request window hit an error"
            description="No branch was pushed and no pull request was opened. Your sessions are still running, and nothing in the repository changed."
            onClose={() => close()}
        >
            <PrBody />
        </ModalBoundary>
    )
}

function PrBody(): JSX.Element | null {
    const target = useStore((s) => s.prTarget)
    const close = useStore((s) => s.closePr)
    const aiOnDiff = useStore((s) => s.aiOnDiff)

    const [info, setInfo] = useState<RemoteInfo | null>(null)
    const [targetBranch, setTargetBranch] = useState("main")
    const [title, setTitle] = useState("")
    const [desc, setDesc] = useState("")
    const [busy, setBusy] = useState(false)
    const [msg, setMsg] = useState("")

    const cwd = target?.cwd

    useEffect(() => {
        if (!cwd) return
        window.api.pr.remoteInfo(cwd, targetBranch).then((r) => {
            setInfo(r)
            // Prettify the branch into a default title.
            const t = r.branch.replace(/^(feature|fix|bugfix|chore)\//i, "").replace(/[-_]/g, " ").trim()
            setTitle(t.charAt(0).toUpperCase() + t.slice(1))
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cwd])

    if (!target || !cwd) return null

    // Only a listing that ran and found no origin is "no remote"; an unknown
    // (null/undefined) still lets you try, and the push will say what happened.
    const noOrigin = info?.hasOrigin === false

    const go = async (): Promise<void> => {
        if (!info || busy || noOrigin) return
        setBusy(true)
        setMsg("Pushing branch…")
        const pushed = await window.api.pr.push(cwd, info.branch)
        if (!pushed.ok) {
            setMsg("✗ push failed: " + pushed.error)
            setBusy(false)
            return
        }
        if (info.host === "azure" && info.orgUrl && info.project && info.repo) {
            setMsg("Creating pull request…")
            const res = await window.api.pr.createAzure({
                orgUrl: info.orgUrl,
                project: info.project,
                repo: info.repo,
                source: info.branch,
                target: targetBranch,
                title: title.trim() || info.branch,
                description: desc
            })
            setBusy(false)
            if (res.ok && res.url) {
                window.api.shell.open(res.url)
                setMsg("✓ PR created - opening in browser")
                setTimeout(close, 1200)
            } else {
                setMsg("✗ " + (res.error ?? "failed"))
            }
        } else if (info.webCreateUrl) {
            // GitHub / other: branch is pushed; open the host's create-PR page.
            window.api.shell.open(info.webCreateUrl)
            setBusy(false)
            setMsg("Branch pushed - opening the create-PR page")
            setTimeout(close, 1200)
        } else {
            setBusy(false)
            setMsg("Branch pushed, but couldn't detect the remote host to open a PR.")
        }
    }

    const hostLabel =
        info?.host === "azure"
            ? `Azure DevOps · ${info.project}/${info.repo}`
            : info?.host === "github"
              ? `GitHub · ${info.owner}/${info.repo}`
              : noOrigin
                ? "No remote"
                : info
                  ? "Unknown remote"
                  : "…"

    return (
        <Modal onClose={() => close()} className="pr-modal" labelledBy="pr-modal-title">
            <div className="modal-head">
                <span id="pr-modal-title">Open pull request</span>
                <button className="btn-min" aria-label="Close" data-tip="Close (Esc)" onClick={() => close()}>×</button>
            </div>
            <div className="modal-body pr-body">
                <div className="pr-route">
                    <span className="pr-branch">{info?.branch || "…"}</span>
                    <span className="pr-arrow">→</span>
                    <input
                        className="pr-target"
                        value={targetBranch}
                        onChange={(e) => setTargetBranch(e.target.value)}
                        data-tip="Target branch"
                    />
                    <span className="pr-host">{hostLabel}</span>
                </div>
                <input
                    className="pr-title"
                    value={title}
                    placeholder="Pull request title"
                    onChange={(e) => setTitle(e.target.value)}
                />
                <textarea
                    className="pr-desc"
                    value={desc}
                    placeholder="Description (markdown). Tip: use “PR description” in the Diff window to draft this with an agent, then paste."
                    onChange={(e) => setDesc(e.target.value)}
                />
                {noOrigin && (
                    <p className="pr-noremote" role="status">
                        This repository has no remote to push to. Add one in a terminal with{" "}
                        <code>git remote add origin &lt;url&gt;</code>, then open this again.
                    </p>
                )}
                <div className="pr-actions">
                    <button className="btn-min" onClick={() => aiOnDiff(cwd, "pr")} data-tip="Draft a description with an agent (opens a terminal)">
                        <Icon name="pencil" size={13} /> Draft with AI
                    </button>
                    <span style={{ flex: 1 }} />
                    <button className="accent" disabled={busy || !info || noOrigin} onClick={go}>
                        {info?.host === "azure" ? "Push & create PR" : "Push & open PR page"}
                    </button>
                </div>
                {/* Its own row under the buttons: a long git error inline used to
                    squeeze "Push & open PR page" into four lines. */}
                {msg && <p className="pr-msg">{msg}</p>}
                <p className="settings-hint">
                    {info?.host === "azure"
                        ? "DevDeck pushes your branch, then creates the pull request in Azure DevOps if an older version saved an access token. Without one, open the pull request in Azure DevOps."
                        : "DevDeck pushes your branch and opens your host's create-PR page in the browser."}
                </p>
            </div>
        </Modal>
    )
}
