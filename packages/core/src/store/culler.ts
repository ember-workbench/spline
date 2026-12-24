// Spline file (not ported). The culler (WI-6, brought forward for NFR-1): the nodes and the edges
// that meet the view of the pane. Only they render.
//
// Upstream `getNodesInside` renders each node that has no handle bounds, so React Flow renders
// all the nodes once, measures them, and then culls. The culler of Spline culls a node before it
// renders: a node that the store did not measure gets the shape of a measured node of the same
// type (its size and its handle bounds). With no shape, its size is `width` or `initialWidth`,
// else the node is a point at its position. An edge to a node out of the view uses the shape of
// that node, so the edge goes to the right side of the node before the node renders.
//
// The culler is a loop over the nodes and the edges, with no allocation for each item: 10,000
// nodes take less than a millisecond. A spatial index can replace the loop (FW-4).
import type {
  EdgeBase,
  HandleBounds,
  InternalNodeBase,
  NodeBase,
  NodeHandleBounds,
  NodeLookup,
  Rect,
  Viewport,
} from '../types'

/** The view of a pane of `width` by `height` pixels, in flow units. */
export function viewRect(viewport: Viewport, width: number, height: number): Rect {
  return {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: width / viewport.zoom,
    height: height / viewport.zoom,
  }
}

type Size = { width: number; height: number }

type Shape = Size & { handleBounds: NodeHandleBounds }

/** The shape key of a node: its type, and the sides of its source and its target. */
const keyOf = (node: InternalNodeBase) =>
  `${node.type ?? 'default'}|${node.sourcePosition ?? ''}|${node.targetPosition ?? ''}`

/** True when a node has its own handles and a width: an edge can go to it (`getEdgePosition`). */
export const hasHandles = (node: InternalNodeBase): boolean =>
  !!(node.internals.handleBounds || node.handles?.length) &&
  !!(node.measured.width || node.width || node.initialWidth)

/** The handle bounds of a shape, for the node `nodeId`. */
const rebase = (bounds: HandleBounds[] | null, nodeId: string) =>
  bounds && bounds.map(handle => ({ ...handle, nodeId }))

/**
 * The shapes of the nodes: the size and the handle bounds of the first measured node of each
 * type and each side of the source and the target.
 */
export class ShapeCache {
  readonly #shapes = new Map<string, Shape>()

  /** Keeps the shape of a measured node. Returns true when the shape is new. */
  learn(node: InternalNodeBase): boolean {
    const { handleBounds } = node.internals
    const { width, height } = node.measured
    if (width === undefined || height === undefined || !handleBounds) return false
    const key = keyOf(node)
    if (this.#shapes.has(key)) return false
    this.#shapes.set(key, { width, height, handleBounds })
    return true
  }

  /** The size of the shape of a node, or undefined when the cache has no shape for it. */
  sizeOf(node: InternalNodeBase): Size | undefined {
    const shape = this.#shapes.get(keyOf(node))
    return shape && { width: shape.width, height: shape.height }
  }

  /** True when an edge can go to a node: it has handles, or the cache has its shape. */
  placeable(node: InternalNodeBase): boolean {
    return hasHandles(node) || this.#shapes.has(keyOf(node))
  }

  /**
   * A node with no handles, with the size and the handle bounds of its shape. A node with
   * handles, and a node with no shape, come back as they are.
   */
  resolve<NodeType extends NodeBase>(node: InternalNodeBase<NodeType>): InternalNodeBase<NodeType> {
    if (hasHandles(node)) return node
    const shape = this.#shapes.get(keyOf(node))
    if (!shape) return node
    return {
      ...node,
      measured: { width: shape.width, height: shape.height },
      internals: {
        ...node.internals,
        handleBounds: {
          source: rebase(shape.handleBounds.source, node.id),
          target: rebase(shape.handleBounds.target, node.id),
        },
      },
    }
  }

  /** The width of a node: measured, given, or of its shape. 0 when nothing gives it. */
  width(node: InternalNodeBase): number {
    return (
      node.measured.width ??
      node.width ??
      node.initialWidth ??
      this.#shapes.get(keyOf(node))?.width ??
      0
    )
  }

  /** The height of a node: measured, given, or of its shape. 0 when nothing gives it. */
  height(node: InternalNodeBase): number {
    return (
      node.measured.height ??
      node.height ??
      node.initialHeight ??
      this.#shapes.get(keyOf(node))?.height ??
      0
    )
  }
}

/**
 * The ids of the nodes whose box meets `view`, in the order of the lookup. A box that only
 * touches the view meets it. A hidden node is not in the list. A selected or dragged node is
 * always in it (a pinned node), and so is each node of `pinned` (the focused node and the nodes of
 * a drag).
 */
export function cullNodes(
  nodeLookup: NodeLookup,
  view: Rect,
  shapes: ShapeCache,
  pinned?: ReadonlySet<string>,
): string[] {
  const ids: string[] = []
  for (const node of nodeLookup.values()) {
    if (node.hidden) continue
    const isPinned = node.selected || node.dragging || pinned?.has(node.id)
    if (isPinned || nodeMeets(node, view, shapes)) ids.push(node.id)
  }
  return ids
}

/** True when the box of a node meets `view`. */
function nodeMeets(node: InternalNodeBase, view: Rect, shapes: ShapeCache): boolean {
  const { x, y } = node.internals.positionAbsolute
  if (x > view.x + view.width || y > view.y + view.height) return false
  return !(x + shapes.width(node) < view.x || y + shapes.height(node) < view.y)
}

/**
 * The ids of the edges whose box meets `view`, in the order of `edges`. The box of an edge is the
 * box around its two nodes. An edge is not in the list when a node is missing or hidden, or when
 * a node has no handles yet (`ShapeCache.placeable`): it could not draw.
 */
export function cullEdges(
  edges: Iterable<EdgeBase>,
  nodeLookup: NodeLookup,
  view: Rect,
  shapes: ShapeCache,
): string[] {
  const ids: string[] = []
  for (const edge of edges) {
    const source = nodeLookup.get(edge.source)
    const target = nodeLookup.get(edge.target)
    if (!source || !target || !canDraw(source, shapes) || !canDraw(target, shapes)) continue
    if (edgeMeets(source, target, view, shapes)) ids.push(edge.id)
  }
  return ids
}

/** True for a node with handles that is not hidden: an edge can go to it. */
const canDraw = (node: InternalNodeBase, shapes: ShapeCache) =>
  !node.hidden && shapes.placeable(node)

/** True when the box around the two nodes of an edge meets `view`. */
function edgeMeets(
  source: InternalNodeBase,
  target: InternalNodeBase,
  view: Rect,
  shapes: ShapeCache,
): boolean {
  const a = source.internals.positionAbsolute
  const b = target.internals.positionAbsolute
  if (Math.min(a.x, b.x) > view.x + view.width) return false
  if (Math.min(a.y, b.y) > view.y + view.height) return false
  const x2 = Math.max(a.x + shapes.width(source), b.x + shapes.width(target))
  const y2 = Math.max(a.y + shapes.height(source), b.y + shapes.height(target))
  return !(x2 < view.x || y2 < view.y)
}
