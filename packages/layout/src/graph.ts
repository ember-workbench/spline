import type { XYPosition } from '@spline-ts/core'
import { DEFAULT_SPACING, nodeSize } from './size'
import type { LayoutDirection, LayoutEdge, LayoutNode, LayoutOptions, LayoutResult } from './types'

export interface Resolved {
  direction: LayoutDirection
  node: number
  layer: number
}

/** The options with their defaults. */
export function resolve(options: LayoutOptions): Resolved {
  return {
    direction: options.direction ?? 'DOWN',
    node: options.spacing?.node ?? DEFAULT_SPACING.node,
    layer: options.spacing?.layer ?? DEFAULT_SPACING.layer,
  }
}

export function emptyResult(): LayoutResult {
  return { positions: new Map(), edges: new Map(), sizes: new Map() }
}

/** The edges whose two ends are in `ids`. */
export function knownEdges(ids: ReadonlySet<string>, edges: readonly LayoutEdge[]): LayoutEdge[] {
  return edges.filter(edge => ids.has(edge.source) && ids.has(edge.target))
}

/**
 * The flat graph of the top nodes (no `parentId`, or a parent that is not in the list). An edge
 * to a child connects to its top ancestor. Self loops and repeated pairs go.
 */
export function topLevel(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
): { nodes: LayoutNode[]; edges: LayoutEdge[] } {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const top = (id: string): string | undefined => {
    let node = byId.get(id)
    const seen = new Set<string>()
    while (node?.parentId && byId.has(node.parentId) && !seen.has(node.id)) {
      seen.add(node.id)
      node = byId.get(node.parentId)
    }
    return node?.id
  }
  const tops = nodes.filter(node => top(node.id) === node.id)
  const pairs = new Set<string>()
  const flat: LayoutEdge[] = []
  for (const edge of edges) {
    const source = top(edge.source)
    const target = top(edge.target)
    if (source === undefined || target === undefined || source === target) continue
    const pair = JSON.stringify([source, target])
    if (pairs.has(pair)) continue
    pairs.add(pair)
    flat.push({ id: edge.id, source, target })
  }
  return { nodes: tops, edges: flat }
}

/** The edges that leave each node, in order. */
function outgoing(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
): Map<string, LayoutEdge[]> {
  const out = new Map<string, LayoutEdge[]>(nodes.map(node => [node.id, []]))
  for (const edge of edges) out.get(edge.source)?.push(edge)
  return out
}

/** The count of the edges that come to each node. */
function incomingCounts(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
): Map<string, number> {
  const incoming = new Map<string, number>(nodes.map(node => [node.id, 0]))
  for (const { target } of edges) incoming.set(target, (incoming.get(target) ?? 0) + 1)
  return incoming
}

/** The state of a depth-first search: a node is `open` while its search runs. */
interface Search {
  out: ReadonlyMap<string, readonly LayoutEdge[]>
  state: Map<string, 'open' | 'done'>
  /** The edges to an open node. */
  back: Set<LayoutEdge>
}

function searchFrom(start: string, { out, state, back }: Search): void {
  const stack: { id: string; next: number }[] = []
  const open = (id: string) => {
    state.set(id, 'open')
    stack.push({ id, next: 0 })
  }
  open(start)
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!
    const edge = out.get(frame.id)?.[frame.next++]
    if (!edge) {
      state.set(frame.id, 'done')
      stack.pop()
      continue
    }
    const seen = state.get(edge.target)
    if (seen === 'open') back.add(edge)
    else if (seen === undefined) open(edge.target)
  }
}

/** The edges without the back edges of a depth-first search in node order, so no cycle stays. */
export function acyclic(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[]): LayoutEdge[] {
  const search: Search = { out: outgoing(nodes, edges), state: new Map(), back: new Set() }
  for (const start of nodes) if (!search.state.has(start.id)) searchFrom(start.id, search)
  return edges.filter(edge => !search.back.has(edge))
}

/** The layer of each node: the length of the longest path to it. `edges` has no cycle. */
export function layers(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
): Map<string, number> {
  const out = outgoing(nodes, edges)
  const incoming = incomingCounts(nodes, edges)
  const queue = nodes.filter(node => incoming.get(node.id) === 0).map(node => node.id)
  const layer = new Map(queue.map(id => [id, 0]))
  // The loop also goes to each id that it adds: a node comes after all its sources.
  for (const id of queue) {
    const next = layer.get(id)! + 1
    for (const { target } of out.get(id) ?? []) {
      layer.set(target, Math.max(layer.get(target) ?? 0, next))
      const left = incoming.get(target)! - 1
      incoming.set(target, left)
      if (left === 0) queue.push(target)
    }
  }
  return layer
}

/** True when the layers go along the x axis. */
export const horizontal = (direction: LayoutDirection): boolean =>
  direction === 'RIGHT' || direction === 'LEFT'

/**
 * The size of a node in the frame of a downward layout: `breadth` across the layers, `depth`
 * along them.
 */
export function frameSize(
  node: LayoutNode,
  direction: LayoutDirection,
): { breadth: number; depth: number } {
  const { width, height } = nodeSize(node)
  return horizontal(direction)
    ? { breadth: height, depth: width }
    : { breadth: width, depth: height }
}

/** A point of a downward layout (`u` across the layers, `v` along them) in the direction. */
export function orient(u: number, v: number, direction: LayoutDirection): XYPosition {
  switch (direction) {
    case 'DOWN':
      return { x: u, y: v }
    case 'UP':
      return { x: u, y: -v }
    case 'RIGHT':
      return { x: v, y: u }
    case 'LEFT':
      return { x: -v, y: u }
  }
}

/** Moves each point in place, so that `x`, `y` is at 0, 0. */
function moveBy(points: Iterable<XYPosition>, x: number, y: number): void {
  for (const point of points) {
    point.x -= x
    point.y -= y
  }
}

/**
 * The top-left corners from the centers, moved so that the smallest x and y are 0. The edge
 * points move with them.
 */
export function fromCenters(
  nodes: readonly LayoutNode[],
  centers: ReadonlyMap<string, XYPosition>,
  edges: Map<string, XYPosition[]> = new Map(),
): LayoutResult {
  const positions = new Map<string, XYPosition>()
  let minX = Infinity
  let minY = Infinity
  for (const node of nodes) {
    const centre = centers.get(node.id)
    if (!centre) continue
    const { width, height } = nodeSize(node)
    const position = { x: centre.x - width / 2, y: centre.y - height / 2 }
    positions.set(node.id, position)
    minX = Math.min(minX, position.x)
    minY = Math.min(minY, position.y)
  }
  if (positions.size === 0) return { positions, edges, sizes: new Map() }
  moveBy(positions.values(), minX, minY)
  for (const points of edges.values()) moveBy(points, minX, minY)
  return { positions, edges, sizes: new Map() }
}
