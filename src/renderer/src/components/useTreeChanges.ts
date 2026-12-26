import { useEffect, useState } from "react"
import { useStore } from "../store"
import { changeKey, changedDirs, isNotARepo } from "../changesView"
import { ipcMessage } from "../../../shared/ipcError"

/**
 * git status for the editor's file tree, as three states:
 * - `undefined`: not read yet (no markers, no claim),
 * - `null`: the read failed in a repo (the tree says so instead of looking clean),
 * - a map: repo-relative key -> git's label.
 * A plain folder reads as an empty map with `repo: false`: no markers, no warning.
 *
 * Read on project switch, when the Editor view is shown, and after a save
 * (`bump`). No polling: the agents change files while the tree is hidden, and
 * showing the Editor is the moment the user looks again.
 */
export interface TreeChanges {
    byKey: Map<string, string> | null | undefined
    dirs: Set<string>
    error: string
}

const NONE: TreeChanges = { byKey: undefined, dirs: new Set(), error: "" }

export function useTreeChanges(projectPath: string | undefined, bump: number): TreeChanges {
    const view = useStore((s) => s.view)
    const [state, setState] = useState<TreeChanges>(NONE)
    // Not on every view change: only the switch TO the editor is a reason to read.
    const shown = view === "editor"

    useEffect(() => {
        if (!projectPath || !shown) return
        let live = true
        window.api.git
            .changes(projectPath)
            .then((files) => {
                if (!live) return
                const byKey = new Map(files.map((f) => [changeKey(f.path), f.label]))
                setState({ byKey, dirs: changedDirs(byKey.keys()), error: "" })
            })
            .catch((e) => {
                if (!live) return
                const msg = ipcMessage(e, "git status failed")
                if (isNotARepo(msg)) setState({ byKey: new Map(), dirs: new Set(), error: "" })
                else setState({ byKey: null, dirs: new Set(), error: msg })
            })
        return () => {
            live = false
        }
    }, [projectPath, shown, bump])

    // A switch must not show the previous project's markers while the read runs.
    useEffect(() => setState(NONE), [projectPath])

    return state
}
