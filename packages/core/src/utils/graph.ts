// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/utils/graph.ts @ 1.0.1.
import { isDevelopment } from './env'
import {
  boxToRect,
  clampPosition,
  getBoundsOfBoxes,
  getRectsOverlappingArea,
  getViewportForBounds,
  isCoordinateExtent,
  getNodeDimensions,
  nodeToBox,
} from './general'
import { defaultFitViewPadding } from './constants'
import {
  type Transform,
  type XYPosition,
  type Rect,
  type NodeOrigin,
  type NodeBase,
  type EdgeBase,
  type FitViewParamsBase,
  type FitViewOptionsBase,
  type CoordinateExtent,
  type Dimensions,
  type OnError,
  type OnBeforeDeleteBase,
  type NodeLookup,
  type InternalNodeBase,
  type NodeDragItem,
} from '../types'
import { errorMessages } from './constants'

/**
 * Test whether an object is usable as an Edge
 * @public
 * @remarks In TypeScript this is a type guard that will narrow the type of whatever you pass in to Edge if it returns true
 * @param element - The element to test
 * @returns A boolean indicating whether the element is an Edge
 */
export const isEdgeBase = <EdgeType extends EdgeBase = EdgeBase>(
  element: unknown,
): element is EdgeType =>
  !!element &&
  typeof element === 'object' &&
  'id' in element &&
  'source' in element &&
  'target' in element

/**
 * Test whether an object is usable as a Node
 * @public
 * @remarks In TypeScript this is a type guard that will narrow the type of whatever you pass in to Node if it returns true
 * @param element - The element to test
 * @returns A boolean indicating whether the element is an Node
 */
export const isNodeBase = <NodeType extends NodeBase = NodeBase>(
  element: unknown,
): element is NodeType =>
  !!element &&
  typeof element === 'object' &&
  'id' in element &&
  'position' in element &&
  !('source' in element) &&
  !('target' in element)

export const isInternalNodeBase = <NodeType extends InternalNodeBase = InternalNodeBase>(
  element: unknown,
): element is NodeType =>
  !!element &&
  typeof element === 'object' &&
  'id' in element &&
  'internals' in element &&
  !('source' in element) &&
  !('target' in element)

/**
 * This util is used to tell you what nodes, if any, are connected to the given node
 * as the _target_ of an edge.
 * @public
 * @param node - The node to get the connected nodes from.
 * @param nodes - The array of all nodes.
 * @param edges - The array of all edges.
 * @returns An array of nodes that are connected over edges where the source is the given node.
 *
 * @example
 * ```ts
 *import { getOutgoers } from '@xyflow/react';
 *
 *const nodes = [];
 *const edges = [];
 *
 *const outgoers = getOutgoers(
 *  { id: '1', position: { x: 0, y: 0 }, data: { label: 'node' } },
 *  nodes,
 *  edges,
 *);
 *```
 */
export const getOutgoers = <
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
>(
  node: NodeType | { id: string },
  nodes: NodeType[],
  edges: EdgeType[],
): NodeType[] => {
  if (!node.id) {
    return []
  }

  const outgoerIds = new Set()
  edges.forEach(edge => {
    if (edge.source === node.id) {
      outgoerIds.add(edge.target)
    }
  })

  return nodes.filter(n => outgoerIds.has(n.id))
}

/**
 * This util is used to tell you what nodes, if any, are connected to the given node
 * as the _source_ of an edge.
 * @public
 * @param node - The node to get the connected nodes from.
 * @param nodes - The array of all nodes.
 * @param edges - The array of all edges.
 * @returns An array of nodes that are connected over edges where the target is the given node.
 *
 * @example
 * ```ts
 *import { getIncomers } from '@xyflow/react';
 *
 *const nodes = [];
 *const edges = [];
 *
 *const incomers = getIncomers(
 *  { id: '1', position: { x: 0, y: 0 }, data: { label: 'node' } },
 *  nodes,
 *  edges,
 *);
 *```
 */
export const getIncomers = <
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
>(
  node: NodeType | { id: string },
  nodes: NodeType[],
  edges: EdgeType[],
): NodeType[] => {
  if (!node.id) {
    return []
  }
  const incomersIds = new Set()
  edges.forEach(edge => {
    if (edge.target === node.id) {
      incomersIds.add(edge.source)
    }
  })

  return nodes.filter(n => incomersIds.has(n.id))
}

export const getNodePositionWithOrigin = (
  node: NodeBase,
  nodeOrigin: NodeOrigin = [0, 0],
): XYPosition => {
  const { width, height } = getNodeDimensions(node)
  const origin = node.origin ?? nodeOrigin
  const offsetX = width * origin[0]
  const offsetY = height * origin[1]

  return {
    x: node.position.x - offsetX,
    y: node.position.y - offsetY,
  }
}

export type GetNodesBoundsParams<NodeType extends NodeBase = NodeBase> = {
  /**
   * Origin of the nodes: `[0, 0]` for top-left, `[0.5, 0.5]` for center.
   * @default [0, 0]
   */
  nodeOrigin?: NodeOrigin
  nodeLookup?: NodeLookup<InternalNodeBase<NodeType>>
}

/**
 * Returns the bounding box that contains all the given nodes in an array. This can
 * be useful when combined with [`getViewportForBounds`](/api-reference/utils/get-viewport-for-bounds)
 * to calculate the correct transform to fit the given nodes in a viewport.
 * @public
 * @remarks Useful when combined with {@link getViewportForBounds} to calculate the correct transform to fit the given nodes in a viewport.
 * @param nodes - Nodes to calculate the bounds for.
 * @returns Bounding box enclosing all nodes.
 *
 * @remarks This function was previously called `getRectOfNodes`
 *
 * @example
 * ```js
 *import { getNodesBounds } from '@xyflow/react';
 *
 *const nodes = [
 *  {
 *    id: 'a',
 *    position: { x: 0, y: 0 },
 *    data: { label: 'a' },
 *    width: 50,
 *    height: 25,
 *  },
 *  {
 *    id: 'b',
 *    position: { x: 100, y: 100 },
 *    data: { label: 'b' },
 *    width: 50,
 *    height: 25,
 *  },
 *];
 *
 *const bounds = getNodesBounds(nodes);
 *```
 */
export const getNodesBounds = <NodeType extends NodeBase = NodeBase>(
  nodes: (NodeType | InternalNodeBase<NodeType> | string)[],
  params: GetNodesBoundsParams<NodeType> = { nodeOrigin: [0, 0] },
): Rect => {
  if (isDevelopment() && !params.nodeLookup) {
    console.warn(
      'Please use `getNodesBounds` from `useReactFlow`/`useSvelteFlow` hook to ensure correct values for sub flows. If not possible, you have to provide a nodeLookup to support sub flows.',
    )
  }

  if (nodes.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }

  let hasNode = false
  const box = nodes.reduce(
    (currBox, nodeOrId) => {
      const currentNode = resolveNode(nodeOrId, params.nodeLookup)

      /*
       * Skip ids/nodes that can't be resolved (e.g. a stale or already-removed id).
       * Merging a phantom box at the origin would stretch the bounds to include
       * (0, 0). This mirrors getInternalNodesBounds, which skips unmatched nodes.
       */
      if (!currentNode) {
        return currBox
      }

      hasNode = true
      return getBoundsOfBoxes(currBox, nodeToBox(currentNode, params.nodeOrigin))
    },
    { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity },
  )

  return hasNode ? boxToRect(box) : { x: 0, y: 0, width: 0, height: 0 }
}

/** The internal node of a node or an id. Without a lookup, a node is itself. */
function resolveNode<NodeType extends NodeBase>(
  nodeOrId: NodeType | InternalNodeBase<NodeType> | string,
  nodeLookup: GetNodesBoundsParams<NodeType>['nodeLookup'],
): NodeType | InternalNodeBase<NodeType> | undefined {
  if (typeof nodeOrId === 'string') {
    return nodeLookup?.get(nodeOrId)
  }
  return !nodeLookup || isInternalNodeBase(nodeOrId) ? nodeOrId : nodeLookup.get(nodeOrId.id)
}

export type GetInternalNodesBoundsParams<NodeType> = {
  useRelativePosition?: boolean
  filter?: (node: NodeType) => boolean
}

/**
 * Determines a bounding box that contains all given nodes in an array
 * @internal
 */
export const getInternalNodesBounds = <NodeType extends InternalNodeBase | NodeDragItem>(
  nodeLookup: Map<string, NodeType>,
  params: GetInternalNodesBoundsParams<NodeType> = {},
): Rect => {
  let box = { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity }
  let hasVisibleNodes = false

  nodeLookup.forEach(node => {
    if (params.filter === undefined || params.filter(node)) {
      box = getBoundsOfBoxes(box, nodeToBox(node as InternalNodeBase))
      hasVisibleNodes = true
    }
  })

  return hasVisibleNodes ? boxToRect(box) : { x: 0, y: 0, width: 0, height: 0 }
}

const isCandidate = (
  { hidden, selectable = true }: InternalNodeBase,
  excludeNonSelectableNodes: boolean,
) => !hidden && (selectable || !excludeNonSelectableNodes)

/** True for a node in the pane (with `partially`, for a part of it), in a drag, or with no handle bounds. */
function isNodeInside(node: InternalNodeBase, pane: Rect, partially: boolean): boolean {
  if (node.dragging || !node.internals.handleBounds) {
    // Force the first render.
    return true
  }

  const { width, height } = getNodeDimensions(node)
  const { x, y } = node.internals.positionAbsolute
  const overlappingArea = getRectsOverlappingArea(
    pane.x,
    pane.y,
    pane.width,
    pane.height,
    x,
    y,
    width,
    height,
  )

  return (partially && overlappingArea > 0) || overlappingArea >= width * height
}

// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function getNodesInside<NodeType extends NodeBase = NodeBase>(
  nodes: Map<string, InternalNodeBase<NodeType>>,
  rect: Rect,
  [tx, ty, tScale]: Transform = [0, 0, 1],
  partially = false,
  // set excludeNonSelectableNodes if you want to pay attention to the nodes "selectable" attribute
  excludeNonSelectableNodes = false,
): InternalNodeBase<NodeType>[] {
  // viewport in flow coordinates
  const pane = {
    x: (rect.x - tx) / tScale,
    y: (rect.y - ty) / tScale,
    width: rect.width / tScale,
    height: rect.height / tScale,
  }

  const visibleNodes: InternalNodeBase<NodeType>[] = []

  for (const node of nodes.values()) {
    if (isCandidate(node, excludeNonSelectableNodes) && isNodeInside(node, pane, partially)) {
      visibleNodes.push(node)
    }
  }

  return visibleNodes
}

/**
 * This utility filters an array of edges, keeping only those where either the source or target
 * node is present in the given array of nodes.
 * @public
 * @param nodes - Nodes you want to get the connected edges for.
 * @param edges - All edges.
 * @returns Array of edges that connect any of the given nodes with each other.
 *
 * @example
 * ```js
 *import { getConnectedEdges } from '@xyflow/react';
 *
 *const nodes = [
 *  { id: 'a', position: { x: 0, y: 0 } },
 *  { id: 'b', position: { x: 100, y: 0 } },
 *];
 *
 *const edges = [
 *  { id: 'a->c', source: 'a', target: 'c' },
 *  { id: 'c->d', source: 'c', target: 'd' },
 *];
 *
 *const connectedEdges = getConnectedEdges(nodes, edges);
 * // => [{ id: 'a->c', source: 'a', target: 'c' }]
 *```
 */
export const getConnectedEdges = <
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
>(
  nodes: NodeType[],
  edges: EdgeType[],
): EdgeType[] => {
  const nodeIds = new Set()
  nodes.forEach(node => {
    nodeIds.add(node.id)
  })

  return edges.filter(edge => nodeIds.has(edge.source) || nodeIds.has(edge.target))
}

/*
 * when hidden nodes are included they were never rendered, so they have no
 * measured size. Fall back to the declared dimensions (same fallback as
 * nodeToBox) so a hidden node with an intrinsic size still contributes to
 * the fit bounds instead of being dropped by a measured-only check. (#5841)
 */
function hasSize(node: InternalNodeBase): boolean {
  const { width, height } = getNodeDimensions(node)
  return width > 0 && height > 0
}

const isMeasuredAndShown = ({ measured, hidden }: InternalNodeBase): boolean =>
  Boolean(measured.width && measured.height && !hidden)

function getFitViewNodes<
  Params extends NodeLookup<InternalNodeBase<NodeBase>>,
  Options extends FitViewOptionsBase<NodeBase>,
>(nodeLookup: Params, options?: Options) {
  const fitViewNodes: NodeLookup = new Map()
  const optionNodeIds = options?.nodes ? new Set(options.nodes.map(node => node.id)) : null

  nodeLookup.forEach(n => {
    const isVisible = options?.includeHiddenNodes ? hasSize(n) : isMeasuredAndShown(n)

    if (isVisible && (!optionNodeIds || optionNodeIds.has(n.id))) {
      fitViewNodes.set(n.id, n)
    }
  })

  return fitViewNodes
}

export async function fitViewport<
  Params extends FitViewParamsBase<NodeBase>,
  Options extends FitViewOptionsBase<NodeBase>,
>(
  { nodes, width, height, panZoom, minZoom, maxZoom }: Params,
  options?: Omit<Options, 'nodes' | 'includeHiddenNodes'>,
): Promise<boolean> {
  if (nodes.size === 0) {
    return true
  }

  const nodesToFit = getFitViewNodes(nodes, options)

  if (nodesToFit.size === 0) {
    return true
  }

  const bounds = getInternalNodesBounds(nodesToFit)

  const viewport = getViewportForBounds(
    bounds,
    width,
    height,
    options?.minZoom ?? minZoom,
    options?.maxZoom ?? maxZoom,
    options?.padding ?? defaultFitViewPadding,
  )

  return panZoom.setViewport(viewport, {
    duration: options?.duration,
    ease: options?.ease,
    interpolate: options?.interpolate,
  })
}

const getParentNode = <NodeType extends NodeBase>(
  { parentId }: InternalNodeBase<NodeType>,
  nodeLookup: NodeLookup<InternalNodeBase<NodeType>>,
) => (parentId ? nodeLookup.get(parentId) : undefined)

/** The position of a node in its parent, at the origin of the node. */
const getRelativePosition = (
  { x, y }: XYPosition,
  parentPosition: XYPosition,
  { width = 0, height = 0 }: Partial<Dimensions>,
  origin: NodeOrigin,
): XYPosition => ({
  x: x - parentPosition.x + width * origin[0],
  y: y - parentPosition.y + height * origin[1],
})

const clampToExtent = (
  position: XYPosition,
  extent: CoordinateExtent | 'parent' | null | undefined,
  dimensions: Partial<Dimensions>,
) => (isCoordinateExtent(extent) ? clampPosition(position, extent, dimensions) : position)

function warnNotMeasured({ measured }: InternalNodeBase, onError: OnError | undefined) {
  if (measured.width === undefined || measured.height === undefined) {
    onError?.('015', errorMessages['error015']())
  }
}

/** The absolute extent of a node in its parent, or undefined when the parent does not give one. */
function getAbsoluteExtent(
  { extent, expandParent }: InternalNodeBase,
  parentNode: InternalNodeBase | undefined,
  onError: OnError | undefined,
): CoordinateExtent | undefined {
  if (extent === 'parent' && !expandParent) {
    return getParentExtent(parentNode, onError)
  }
  if (!parentNode || !isCoordinateExtent(extent)) {
    return undefined
  }

  const { x, y } = parentNode.internals.positionAbsolute
  return [
    [extent[0][0] + x, extent[0][1] + y],
    [extent[1][0] + x, extent[1][1] + y],
  ]
}

/** The box of a parent node as an extent, or undefined for a parent with no size. */
function getParentExtent(
  parentNode: InternalNodeBase | undefined,
  onError: OnError | undefined,
): CoordinateExtent | undefined {
  if (!parentNode) {
    onError?.('005', errorMessages['error005']())
    return undefined
  }

  const { x, y } = parentNode.internals.positionAbsolute
  const { width, height } = getNodeDimensions(parentNode)
  if (!width || !height) {
    return undefined
  }
  return [
    [x, y],
    [x + width, y + height],
  ]
}

/**
 * This function calculates the next position of a node, taking into account the node's extent, parent node, and origin.
 *
 * @internal
 * @returns position, positionAbsolute
 */
export function calculateNodePosition<NodeType extends NodeBase>({
  nodeId,
  nextPosition,
  nodeLookup,
  nodeOrigin = [0, 0],
  nodeExtent,
  onError,
}: {
  nodeId: string
  nextPosition: XYPosition
  nodeLookup: NodeLookup<InternalNodeBase<NodeType>>
  nodeOrigin?: NodeOrigin
  nodeExtent?: CoordinateExtent
  onError?: OnError
}): { position: XYPosition; positionAbsolute: XYPosition } {
  const node = nodeLookup.get(nodeId)!
  const parentNode = getParentNode(node, nodeLookup)
  const parentPosition = parentNode?.internals.positionAbsolute ?? { x: 0, y: 0 }

  const origin = node.origin ?? nodeOrigin
  const extent = getAbsoluteExtent(node, parentNode, onError) ?? (node.extent || nodeExtent)
  const positionAbsolute = clampToExtent(nextPosition, extent, node.measured)

  warnNotMeasured(node, onError)

  return {
    position: getRelativePosition(positionAbsolute, parentPosition, node.measured, origin),
    positionAbsolute,
  }
}

function addToList(lists: Map<string, string[]>, key: string, value: string) {
  const list = lists.get(key)
  if (list) {
    list.push(value)
  } else {
    lists.set(key, [value])
  }
}

/** The ids of the deletable nodes of `nodeIds`, and of all the deletable nodes in them. */
function getRemovedNodeIds(
  nodes: NodeBase[],
  nodeIds: ReadonlySet<string | undefined>,
): Set<string> {
  const removed = new Set<string>()
  const children = new Map<string, string[]>()

  for (const { id, parentId } of nodes.filter(node => node.deletable !== false)) {
    if (nodeIds.has(id)) {
      removed.add(id)
    }

    if (parentId) {
      addToList(children, parentId, id)
    }
  }

  // The loop also visits the ids that it adds.
  for (const id of removed) {
    for (const child of children.get(id) ?? []) {
      removed.add(child)
    }
  }

  return removed
}

/** The deletable edges of the removed nodes, then the other deletable edges of `edgeIds`. */
function getRemovedEdges<EdgeType extends EdgeBase>(
  edges: EdgeType[],
  edgeIds: ReadonlySet<string | undefined>,
  removedNodeIds: ReadonlySet<string>,
): EdgeType[] {
  const deletable = edges.filter(edge => edge.deletable !== false)
  const removed = new Map<string, EdgeType>()

  for (const edge of deletable) {
    if (removedNodeIds.has(edge.source) || removedNodeIds.has(edge.target)) {
      removed.set(edge.id, edge)
    }
  }

  for (const edge of deletable) {
    if (edgeIds.has(edge.id) && !removed.has(edge.id)) {
      removed.set(edge.id, edge)
    }
  }

  return Array.from(removed.values())
}

type Elements<NodeType, EdgeType> = { nodes: NodeType[]; edges: EdgeType[] }

type ElementsToRemoveParams<NodeType extends NodeBase, EdgeType extends EdgeBase> = Elements<
  NodeType,
  EdgeType
> & {
  nodesToRemove: Partial<NodeType>[]
  edgesToRemove: Partial<EdgeType>[]
  onBeforeDelete?: OnBeforeDeleteBase<NodeType, EdgeType>
}

/**
 * Pass in nodes & edges to delete, get arrays of nodes and edges that actually can be deleted
 * @internal
 * @param param.nodesToRemove - The nodes to remove
 * @param param.edgesToRemove - The edges to remove
 * @param param.nodes - All nodes
 * @param param.edges - All edges
 * @param param.onBeforeDelete - Callback to check which nodes and edges can be deleted
 * @returns nodes: nodes that can be deleted, edges: edges that can be deleted
 */
export async function getElementsToRemove<
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
>({
  nodesToRemove = [],
  edgesToRemove = [],
  nodes,
  edges,
  onBeforeDelete,
}: ElementsToRemoveParams<NodeType, EdgeType>): Promise<Elements<NodeType, EdgeType>> {
  const nodeIds = new Set(nodesToRemove.map(node => node.id))
  const edgeIds = new Set(edgesToRemove.map(edge => edge.id))
  const removedNodeIds = getRemovedNodeIds(nodes, nodeIds)

  const matchingNodes = nodes.filter(node => removedNodeIds.has(node.id))
  const matchingEdges = getRemovedEdges(edges, edgeIds, removedNodeIds)

  if (!onBeforeDelete) {
    return {
      edges: matchingEdges,
      nodes: matchingNodes,
    }
  }

  const onBeforeDeleteResult = await onBeforeDelete({
    nodes: matchingNodes,
    edges: matchingEdges,
  })

  if (typeof onBeforeDeleteResult === 'boolean') {
    return onBeforeDeleteResult
      ? { edges: matchingEdges, nodes: matchingNodes }
      : { edges: [], nodes: [] }
  }

  return onBeforeDeleteResult
}
