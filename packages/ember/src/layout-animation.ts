// The geometry of the layout animation of Flow: where each node goes, and where it is in a frame.
import type { InternalNodeBase, XYPosition } from '@spline-ts/core'

/** The deepest group that the walk to the parents follows: a cycle of parents ends there. */
const MAX_DEPTH = 50

/** The absolute target of each node: its new position (or its old one) in its parent. */
export function absoluteTargets(
  lookup: ReadonlyMap<string, InternalNodeBase>,
  positions: ReadonlyMap<string, XYPosition>,
): Map<string, XYPosition> {
  const targets = new Map<string, XYPosition>()
  const absoluteOf = (id: string, depth: number): XYPosition => {
    const known = targets.get(id)
    if (known) return known
    const node = lookup.get(id)
    if (!node) return { x: 0, y: 0 }
    const own = positions.get(id) ?? node.position
    const parent = node.parentId && depth < MAX_DEPTH ? absoluteOf(node.parentId, depth + 1) : null
    const absolute = parent ? { x: parent.x + own.x, y: parent.y + own.y } : { ...own }
    targets.set(id, absolute)
    return absolute
  }
  for (const node of lookup.values()) absoluteOf(node.id, 0)
  return targets
}

/** A move of a node, in absolute positions. */
export interface NodeMove {
  start: XYPosition
  target: XYPosition
}

/** The moves of the nodes whose absolute position changes, by the id of the node. */
export function movesTo(
  lookup: ReadonlyMap<string, InternalNodeBase>,
  targets: ReadonlyMap<string, XYPosition>,
): Map<string, NodeMove> {
  const moves = new Map<string, NodeMove>()
  for (const [id, target] of targets) {
    const start = lookup.get(id)?.internals.positionAbsolute
    if (!start || (start.x === target.x && start.y === target.y)) continue
    moves.set(id, { start: { ...start }, target })
  }
  return moves
}

/** Slow at the start and at the end. */
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** The positions of the nodes at the time `t` of the animation, from 0 to 1. */
export function positionsAt(
  moves: ReadonlyMap<string, NodeMove>,
  t: number,
): Map<string, XYPosition> {
  const k = ease(t)
  const positions = new Map<string, XYPosition>()
  for (const [id, { start, target }] of moves)
    positions.set(id, {
      x: start.x + (target.x - start.x) * k,
      y: start.y + (target.y - start.y) * k,
    })
  return positions
}
