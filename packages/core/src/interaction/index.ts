// Spline: the pure parts of the pane controller (WI-8). They are not in @xyflow/system.
import type { EdgeBase, NodeBase, Rect, XYPosition } from '../types'
import { applyEdgeChanges, applyNodeChanges } from '../changes/apply'
import { EdgeChangeset, NodeChangeset } from '../changes/index'
import type { EdgeChange, NodeChange } from '../changes/types'

/** The helper lines of a drag, in flow units, and the position that snaps the box to them. */
export interface HelperLines {
  /** The x of a vertical line, when a side or the center of the box is near one of another box. */
  vertical?: number
  /** The y of a horizontal line. */
  horizontal?: number
  /** The x of the box on the vertical line. */
  x?: number
  /** The y of the box on the horizontal line. */
  y?: number
}

/** The nearest alignment on one axis: the line, and the start of the box on it. */
function align(
  start: number,
  size: number,
  others: readonly (readonly [number, number])[],
  threshold: number,
): { line: number; start: number } | null {
  // The three anchors of the moving box: start, center and end, with their offset from start.
  const anchors = [0, size / 2, size]
  let best: { line: number; start: number } | null = null
  let bestDistance = Infinity
  const lines = others.flatMap(([from, length]) => [from, from + length / 2, from + length])
  for (const line of lines) {
    for (const offset of anchors) {
      const distance = Math.abs(start + offset - line)
      // A distance that is not a number fails the two tests.
      if (distance <= threshold && distance < bestDistance) {
        best = { line, start: line - offset }
        bestDistance = distance
      }
    }
  }
  return best
}

/**
 * The helper lines for a box that moves among `others`: a side or the center of the box within
 * `threshold` flow units of a side or the center of another box. The nearest line wins on each
 * axis. The result is empty when no box is near.
 */
export function getHelperLines(
  moving: Rect,
  others: Iterable<Rect>,
  threshold: number,
): HelperLines {
  const xs: [number, number][] = []
  const ys: [number, number][] = []
  for (const other of others) {
    xs.push([other.x, other.width])
    ys.push([other.y, other.height])
  }
  const lines: HelperLines = {}
  const vertical = align(moving.x, moving.width, xs, threshold)
  if (vertical) {
    lines.vertical = vertical.line
    lines.x = vertical.start
  }
  const horizontal = align(moving.y, moving.height, ys, threshold)
  if (horizontal) {
    lines.horizontal = horizontal.line
    lines.y = horizontal.start
  }
  return lines
}

/**
 * The ids that a click selects. With `additive` (Shift), the click adds the item, or removes it
 * when it is selected. Without it, only the item is selected. A click on the pane (`id` null)
 * clears the selection.
 */
export function clickSelection(
  items: ReadonlyMap<string, { id: string; selected?: boolean }>,
  id: string | null,
  additive: boolean,
): Set<string> {
  const selected = new Set<string>()
  if (additive) for (const item of items.values()) if (item.selected) selected.add(item.id)
  if (id === null) return additive ? selected : new Set()
  if (additive && selected.has(id)) selected.delete(id)
  else selected.add(id)
  return selected
}

/** The position of a moved node on a grid of `[x, y]` steps: `start + delta`, snapped. */
export function snapMove(start: XYPosition, delta: XYPosition, grid: [number, number]): XYPosition {
  const [gx, gy] = grid
  return {
    x: gx * Math.round((start.x + delta.x) / gx),
    y: gy * Math.round((start.y + delta.y) / gy),
  }
}

/**
 * Applies an array of node changes, as `onNodesChange` gives them, to `nodes`. Returns a new
 * array. A node with no change keeps its object, so Glimmer keeps its component. An add change
 * with an `index` puts its node at that index.
 */
export function updateNodes<NodeType extends NodeBase>(
  nodes: NodeType[],
  changes: NodeChange<NodeType>[],
): NodeType[] {
  return placeAdded(applyNodeChanges(nodes, new NodeChangeset<NodeType>(changes)), changes)
}

/**
 * Moves each added item to the `index` of its add change. The port appends each added item at
 * the end; undo puts a deleted item back at its old place.
 */
function placeAdded<T extends { id: string }>(
  items: T[],
  changes: readonly { type: string; id: string; index?: number }[],
): T[] {
  const placed = changes
    .filter(change => change.type === 'add' && change.index !== undefined)
    .sort((a, b) => a.index! - b.index!)
  for (const change of placed) {
    const from = items.findIndex(item => item.id === change.id)
    if (from < 0 || from === change.index) continue
    const [item] = items.splice(from, 1)
    items.splice(Math.min(change.index!, items.length), 0, item!)
  }
  return items
}

/** Applies an array of edge changes, as `onEdgesChange` gives them, to `edges`. */
export function updateEdges<EdgeType extends EdgeBase>(
  edges: EdgeType[],
  changes: EdgeChange<EdgeType>[],
): EdgeType[] {
  return placeAdded(applyEdgeChanges(edges, new EdgeChangeset<EdgeType>(changes)), changes)
}
