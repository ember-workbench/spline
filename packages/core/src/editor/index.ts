// Spline: the pure parts of the editor (WI-10, WI-11, WI-12). They are not in @xyflow/system.
import type { EdgeBase, NodeBase, Rect, XYPosition } from '../types'
import type { EdgeChange, NodeChange } from '../changes/types'
import { getNodeDimensions } from '../utils/general'

type Item = { id: string }

/**
 * The changes that turn `current` into `target`: a remove for each item that `target` does not
 * have, an add (with its index) for each item that `current` does not have, and a replace for
 * each item that changed. The fields of `keep` keep their value in `current`: undo does not undo
 * a selection or a measure.
 */
export function diffElements<T extends Item>(
  current: readonly T[],
  target: readonly T[],
  keep: readonly (keyof T & string)[] = [],
): (
  | { type: 'remove'; id: string }
  | { type: 'add'; id: string; item: T; index: number }
  | { type: 'replace'; id: string; item: T }
)[] {
  const now = new Map(current.map(item => [item.id, item]))
  const wanted = new Set(target.map(item => item.id))
  const changes: ReturnType<typeof diffElements<T>> = []
  for (const item of current)
    if (!wanted.has(item.id)) changes.push({ type: 'remove', id: item.id })
  target.forEach((item, index) => {
    const old = now.get(item.id)
    if (!old) {
      changes.push({ type: 'add', id: item.id, item, index })
      return
    }
    if (old === item) return
    changes.push({ type: 'replace', id: item.id, item: keepFields(item, old, keep) })
  })
  return changes
}

/** `item` with the fields of `keep` as they are in `old`. With no field, `item` itself. */
function keepFields<T extends Item>(item: T, old: T, keep: readonly (keyof T & string)[]): T {
  if (keep.length === 0) return item
  const next = { ...item }
  for (const key of keep) {
    if (key in old) next[key] = old[key]
    else delete next[key]
  }
  return next
}

/** The fields that undo and redo keep from the current flow. */
const KEPT = ['selected', 'measured', 'dragging', 'resizing'] as const

/** The changes of one undo or redo step. */
export interface HistoryStep<NodeType extends NodeBase, EdgeType extends EdgeBase> {
  nodeChanges: NodeChange<NodeType>[]
  edgeChanges: EdgeChange<EdgeType>[]
}

interface Snapshot<NodeType, EdgeType> {
  nodes: readonly NodeType[]
  edges: readonly EdgeType[]
}

/**
 * The undo history of a flow, as the GoJS undo manager keeps transactions: one step for each
 * user action. A step is the lists of nodes and edges before the action. The lists share their
 * objects with the app, so a step costs two arrays. Undo gives the changes that put the lists
 * back, and the app applies them as it applies the other changes of the flow.
 */
export class FlowHistory<
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
> {
  readonly limit: number
  #undo: Snapshot<NodeType, EdgeType>[] = []
  #redo: Snapshot<NodeType, EdgeType>[] = []

  constructor({ limit = 100 }: { limit?: number } = {}) {
    this.limit = limit
  }

  get canUndo(): boolean {
    return this.#undo.length > 0
  }

  get canRedo(): boolean {
    return this.#redo.length > 0
  }

  /** Records the lists before a user action. A new action clears the redo steps. */
  record(nodes: readonly NodeType[], edges: readonly EdgeType[]): void {
    this.#undo.push({ nodes, edges })
    if (this.#undo.length > this.limit) this.#undo.shift()
    this.#redo = []
  }

  /** The changes that undo the last step, from the lists of now. Null when there is none. */
  undo(
    nodes: readonly NodeType[],
    edges: readonly EdgeType[],
  ): HistoryStep<NodeType, EdgeType> | null {
    const step = this.#undo.pop()
    if (!step) return null
    this.#redo.push({ nodes, edges })
    return this.#changes(nodes, edges, step)
  }

  /** The changes that redo the last undone step. Null when there is none. */
  redo(
    nodes: readonly NodeType[],
    edges: readonly EdgeType[],
  ): HistoryStep<NodeType, EdgeType> | null {
    const step = this.#redo.pop()
    if (!step) return null
    this.#undo.push({ nodes, edges })
    return this.#changes(nodes, edges, step)
  }

  clear(): void {
    this.#undo = []
    this.#redo = []
  }

  #changes(
    nodes: readonly NodeType[],
    edges: readonly EdgeType[],
    target: Snapshot<NodeType, EdgeType>,
  ): HistoryStep<NodeType, EdgeType> {
    return {
      nodeChanges: diffElements(
        nodes,
        target.nodes,
        KEPT as unknown as (keyof NodeType & string)[],
      ) as NodeChange<NodeType>[],
      edgeChanges: diffElements(edges, target.edges, ['selected'] as (keyof EdgeType &
        string)[]) as EdgeChange<EdgeType>[],
    }
  }
}

/** A direction of an arrow key. */
export type Direction = 'left' | 'right' | 'up' | 'down'

/** The distance of a move by `dx`, `dy` for an arrow key. Infinity for a move the other way. */
function scoreOf(dx: number, dy: number, direction: Direction): number {
  const isHorizontal = direction === 'left' || direction === 'right'
  const isBack = direction === 'left' || direction === 'up'
  const move = isHorizontal ? dx : dy
  const along = isBack ? -move : move
  const across = Math.abs(isHorizontal ? dy : dx)
  return along <= 0 ? Infinity : along + 2 * across
}

/**
 * The id of the nearest box in `direction` from `from` (FR-13), or null. The distance counts
 * the move off the line of the key twice, so a box in line wins over a nearer box on a
 * diagonal.
 */
export function nearestInDirection(
  from: Rect,
  boxes: Iterable<[string, Rect]>,
  direction: Direction,
): string | null {
  const cx = from.x + from.width / 2
  const cy = from.y + from.height / 2
  let best: string | null = null
  let bestScore = Infinity
  for (const [id, box] of boxes) {
    const dx = box.x + box.width / 2 - cx
    const dy = box.y + box.height / 2 - cy
    const score = scoreOf(dx, dy, direction)
    if (score < bestScore) {
      bestScore = score
      best = id
    }
  }
  return best
}

/** What copy keeps: the selected nodes, and the edges between them. */
export interface ClipboardData<
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
> {
  nodes: NodeType[]
  edges: EdgeType[]
}

/** Copies the selected nodes (and the children of a selected node) and the edges between them. */
export function copyElements<NodeType extends NodeBase, EdgeType extends EdgeBase>(
  nodes: readonly NodeType[],
  edges: readonly EdgeType[],
): ClipboardData<NodeType, EdgeType> {
  const ids = new Set(nodes.filter(node => node.selected).map(node => node.id))
  let grew = true
  while (grew) {
    grew = false
    for (const node of nodes) {
      if (node.parentId && ids.has(node.parentId) && !ids.has(node.id)) {
        ids.add(node.id)
        grew = true
      }
    }
  }
  return {
    nodes: nodes.filter(node => ids.has(node.id)),
    edges: edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)),
  }
}

/** A new id from `id` that `taken` does not have. Adds it to `taken`. */
function uniqueId(id: string, taken: Set<string>): string {
  let n = 1
  let next = `${id}-${n}`
  while (taken.has(next)) next = `${id}-${++n}`
  taken.add(next)
  return next
}

/**
 * Pastes `data` with its top left corner at `at`, with new ids that `taken` does not have. The
 * new nodes are selected. A child keeps its position in its copied parent.
 */
export function pasteElements<NodeType extends NodeBase, EdgeType extends EdgeBase>(
  data: ClipboardData<NodeType, EdgeType>,
  at: XYPosition,
  taken: ReadonlySet<string>,
): ClipboardData<NodeType, EdgeType> {
  const used = new Set(taken)
  const ids = new Map(data.nodes.map(node => [node.id, uniqueId(node.id, used)]))
  const top = data.nodes.filter(node => !node.parentId || !ids.has(node.parentId))
  const minX = Math.min(...top.map(node => node.position.x))
  const minY = Math.min(...top.map(node => node.position.y))
  const nodes = data.nodes.map(node => {
    const isTop = !node.parentId || !ids.has(node.parentId)
    const copy: NodeType = {
      ...node,
      id: ids.get(node.id)!,
      selected: true,
      position: isTop
        ? { x: node.position.x - minX + at.x, y: node.position.y - minY + at.y }
        : { ...node.position },
    }
    if (node.parentId && ids.has(node.parentId)) copy.parentId = ids.get(node.parentId)!
    delete copy.measured
    return copy
  })
  const edges = data.edges.map(edge => ({
    ...edge,
    id: uniqueId(edge.id, used),
    source: ids.get(edge.source)!,
    target: ids.get(edge.target)!,
    selected: false,
  }))
  return { nodes, edges }
}

/** The width and the height of a node for the editor: measured, given, or initial. */
export function editorSize(node: NodeBase): { width: number; height: number } {
  return getNodeDimensions(node)
}

/** The box around nodes with the same parent, with `padding` on each side. */
function boxAround(nodes: readonly NodeBase[], padding: number): Rect {
  const x = Math.min(...nodes.map(node => node.position.x)) - padding
  const y = Math.min(...nodes.map(node => node.position.y)) - padding
  const right = Math.max(...nodes.map(node => node.position.x + editorSize(node).width)) + padding
  const bottom = Math.max(...nodes.map(node => node.position.y + editorSize(node).height)) + padding
  return { x, y, width: right - x, height: bottom - y }
}

/**
 * Puts the nodes of `ids` in a new group node `groupId` (FR-7). The group goes before its first
 * child, around the children with `padding`, and the children get positions relative to it. The
 * nodes must have the same parent, or none.
 */
// skillsaw-exempt CQ-PARAM: a public function, and the last two parameters are optional
export function groupNodes<NodeType extends NodeBase>(
  nodes: readonly NodeType[],
  ids: readonly string[],
  groupId: string,
  padding = 20,
  extra: Partial<NodeBase> = {},
): NodeType[] {
  const members = new Set(ids)
  const children = nodes.filter(node => members.has(node.id))
  if (children.length === 0) return [...nodes]
  const parentId = children[0]!.parentId
  const { x, y, width, height } = boxAround(children, padding)
  const group = {
    id: groupId,
    type: 'group',
    position: { x, y },
    data: {},
    width,
    height,
    ...(parentId ? { parentId } : {}),
    ...extra,
  } as NodeType
  const result: NodeType[] = []
  for (const node of nodes) {
    if (!members.has(node.id)) {
      result.push(node)
      continue
    }
    if (!result.includes(group)) result.push(group)
    result.push({
      ...node,
      parentId: groupId,
      position: { x: node.position.x - x, y: node.position.y - y },
      selected: false,
    })
  }
  return result
}

/** The outermost collapsed group around a node, or null. A cycle of parents ends the walk. */
function outerCollapsed(node: NodeBase, byId: ReadonlyMap<string, NodeBase>): string | null {
  const parentOf = ({ parentId }: NodeBase) => (parentId ? byId.get(parentId) : undefined)
  let outer: string | null = null
  const seen = new Set<string>()
  for (let parent = parentOf(node); parent && !seen.has(parent.id); parent = parentOf(parent)) {
    seen.add(parent.id)
    if (parent.data?.['collapsed'] === true) outer = parent.id
  }
  return outer
}

/**
 * For each node in a collapsed group, the outermost collapsed group around it (FR-7). A group is
 * collapsed when its `data.collapsed` is true. The flow hides these nodes, and an edge to one of
 * them goes to the group.
 */
export function collapsedAncestors(nodes: Iterable<NodeBase>): Map<string, string> {
  const byId = new Map<string, NodeBase>()
  for (const node of nodes) byId.set(node.id, node)
  const result = new Map<string, string>()
  for (const node of byId.values()) {
    const outer = outerCollapsed(node, byId)
    if (outer) result.set(node.id, outer)
  }
  return result
}
