import { Icon } from "./Icon"
import { collisionParts, collisionText, collisionTip, type Collision } from "../collision"

/**
 * The Board card's collision line. One line, ellipsised; the tooltip carries
 * every file. The file is in <code> because it is a machine value (DESIGN.md:
 * sans for names, mono for values).
 */
export function CardCollision({ hits }: { hits: Collision[] }): JSX.Element {
    const p = collisionParts(hits)
    return (
        <div className="board-collision" data-tip={collisionTip(hits)} aria-label={collisionText(hits)}>
            <Icon name="gitBranch" size={12} />
            <span className="board-collision-text">
                <code>{p.file}</code>
                {p.more}
                {p.rest}
            </span>
        </div>
    )
}
