// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/utils/store.ts @ 1.0.1.
import { isDevelopment } from './env'
import type { DimensionChange, PositionChange } from '..'
import { dimensionChange, infiniteExtent, positionChange, type ZIndexMode } from '..'
import {
  type NodeBase,
  type CoordinateExtent,
  type HandleBounds,
  type InternalNodeUpdate,
  type NodeHandle,
  type NodeHandleBounds,
  type NodeOrigin,
  type PanZoomInstance,
  type Transform,
  type XYPosition,
  type ConnectionLookup,
  type Dimensions,
  type EdgeBase,
  type EdgeLookup,
  type InternalNodeBase,
  type NodeLookup,
  type Rect,
  type ParentLookup,
  type NodeConnection,
} from '../types'
import { getDimensions, getHandleBounds } from './dom'
import {
  clampPosition,
  clampPositionToParent,
  getBoundsOfRects,
  getNodeDimensions,
  isCoordinateExtent,
  isNumeric,
  nodeToRect,
} from './general'
import { getNodePositionWithOrigin } from './graph'
import { type ParentExpandChild } from './types'

// Spline: these constants and getPositionAbsolute, parseHandles, calculateZ and
// calculateChildXYZ are exported for the NodeStore (src/store/node-store.ts).
export const SELECTED_NODE_Z = 1000
export const ROOT_PARENT_Z_INCREMENT = 10

const defaultOptions = {
  nodeOrigin: [0, 0] as NodeOrigin,
  nodeExtent: infiniteExtent,
  elevateNodesOnSelect: true,
  zIndexMode: 'basic' as ZIndexMode,
  defaults: {},
}

const adoptUserNodesDefaultOptions = {
  ...defaultOptions,
  checkEquality: true,
}

function mergeObjects<T extends Record<string, unknown>>(base: T, incoming?: Partial<T>): T {
  const result = { ...base }
  for (const key in incoming) {
    if (incoming[key] !== undefined) {
      // typecast is safe here, because we check for undefined
      result[key] = (incoming as T)[key]!
    }
  }

  return result
}

export function getPositionAbsolute(
  node: NodeBase,
  nodeOrigin?: NodeOrigin,
  nodeExtent: CoordinateExtent = infiniteExtent,
): XYPosition {
  const positionWithOrigin = getNodePositionWithOrigin(node, nodeOrigin)
  const extent = isCoordinateExtent(node.extent) ? node.extent : nodeExtent
  return clampPosition(positionWithOrigin, extent, getNodeDimensions(node))
}

export function updateAbsolutePositions<NodeType extends NodeBase>(
  nodeLookup: NodeLookup<InternalNodeBase<NodeType>>,
  parentLookup: ParentLookup<InternalNodeBase<NodeType>>,
  options?: UpdateNodesOptions<NodeType>,
) {
  const _options = mergeObjects(defaultOptions, options)
  for (const node of nodeLookup.values()) {
    if (node.parentId) {
      updateChildNode(node, { nodeLookup, parentLookup, options: _options })
    } else {
      node.internals.positionAbsolute = getPositionAbsolute(
        node,
        _options.nodeOrigin,
        _options.nodeExtent,
      )
    }
  }
}

const toHandleBounds = (
  { id, x, y, width = 1, height = 1, position, type }: NodeHandle,
  nodeId: string,
): HandleBounds => ({ id, width, height, nodeId, x, y, position, type })

export function parseHandles(
  userNode: NodeBase,
  internalNode?: InternalNodeBase,
): NodeHandleBounds | undefined {
  if (!userNode.handles) {
    return !userNode.measured ? undefined : internalNode?.internals.handleBounds
  }

  const source: HandleBounds[] = []
  const target: HandleBounds[] = []

  for (const handle of userNode.handles) {
    if (handle.type === 'source') {
      source.push(toHandleBounds(handle, userNode.id))
    } else if (handle.type === 'target') {
      target.push(toHandleBounds(handle, userNode.id))
    }
  }

  return {
    source,
    target,
  }
}

type UpdateNodesOptions<NodeType extends NodeBase> = {
  nodeOrigin?: NodeOrigin
  nodeExtent?: CoordinateExtent
  elevateNodesOnSelect?: boolean
  defaults?: Partial<NodeType>
  zIndexMode?: ZIndexMode
  checkEquality?: boolean
}

export function isManualZIndexMode(zIndexMode?: ZIndexMode): boolean {
  return zIndexMode === 'manual'
}

/** The z-index that a selected node gets. */
const getSelectedNodeZ = (options: {
  elevateNodesOnSelect?: boolean
  zIndexMode?: ZIndexMode
}): number =>
  options.elevateNodesOnSelect && !isManualZIndexMode(options.zIndexMode) ? SELECTED_NODE_Z : 0

type AdoptUserNodesReturn = {
  nodesInitialized: boolean
  hasSelectedNodes: boolean
  updatedNodes: Set<string>
}

type SubflowContext<NodeType extends NodeBase> = {
  nodeLookup: NodeLookup<InternalNodeBase<NodeType>>
  parentLookup: ParentLookup<InternalNodeBase<NodeType>>
  options: UpdateNodesOptions<NodeType>
  rootParentIndex: { i: number }
  processedNodes: Set<string>
  deferredChildNodes: Map<string, InternalNodeBase<NodeType>[]>
  updateNode: (node: InternalNodeBase<NodeType>) => void
}

/** The new internal node of a user node. `previous` is its internal node before the change. */
function toInternalNode<NodeType extends NodeBase>(
  userNode: NodeType,
  previous: InternalNodeBase<NodeType> | undefined,
  options: typeof adoptUserNodesDefaultOptions & UpdateNodesOptions<NodeType>,
  selectedNodeZ: number,
): InternalNodeBase<NodeType> {
  return {
    ...options.defaults,
    ...userNode,
    measured: {
      width: userNode.measured?.width,
      height: userNode.measured?.height,
    },
    internals: {
      positionAbsolute: getPositionAbsolute(userNode, options.nodeOrigin, options.nodeExtent),
      // if user re-initializes the node or removes `measured` for whatever reason, we reset the handleBounds so that the node gets re-measured
      handleBounds: parseHandles(userNode, previous),
      z: calculateZ(userNode, selectedNodeZ, options.zIndexMode),
      userNode,
      isParent: false,
    },
  }
}

const isMeasured = ({ measured }: InternalNodeBase) =>
  measured !== undefined && measured.width !== undefined && measured.height !== undefined

const hasParentIds = <NodeType extends NodeBase>(
  nodes: NodeType[],
  { defaults }: UpdateNodesOptions<NodeType>,
) => !!defaults?.parentId || nodes.some(node => !!node.parentId)

/** An unchanged parent can lose its last child without receiving a new user node. */
function resetChildlessParent<NodeType extends NodeBase>(
  node: InternalNodeBase<NodeType>,
  { parentLookup, updateNode }: SubflowContext<NodeType>,
) {
  if (node.internals.isParent && !parentLookup.has(node.id)) {
    updateNode({ ...node, internals: { ...node.internals, isParent: false } })
  }
}

/** Any deferred child node which has not been processed yet is missing a parent node */
function warnMissingParents(deferredChildNodes: ReadonlyMap<string, InternalNodeBase[]>) {
  for (const childNodes of deferredChildNodes.values()) {
    childNodes.forEach(childNode => {
      console.warn(
        `Parent node with id "${childNode.parentId}" is missing for child node with id "${childNode.id}"`,
      )
    })
  }
}

/** Writes a node to the lookup. A node that the call already wrote keeps its object. */
function createNodeWriter<NodeType extends NodeBase>(
  nodeLookup: NodeLookup<InternalNodeBase<NodeType>>,
  updatedNodes: Set<string>,
) {
  return (node: InternalNodeBase<NodeType>) => {
    if (!updatedNodes.has(node.id)) {
      updatedNodes.add(node.id)
      nodeLookup.set(node.id, node)
      return
    }

    const internalNode = nodeLookup.get(node.id)
    if (internalNode) {
      Object.assign(internalNode, node)
    }
  }
}

export function adoptUserNodes<NodeType extends NodeBase>(
  nodes: NodeType[],
  nodeLookup: NodeLookup<InternalNodeBase<NodeType>>,
  parentLookup: ParentLookup<InternalNodeBase<NodeType>>,
  options: UpdateNodesOptions<NodeType> = {},
): AdoptUserNodesReturn {
  const _options = mergeObjects(adoptUserNodesDefaultOptions, options)
  const tmpLookup = new Map(nodeLookup)
  const hasSubflows = hasParentIds(nodes, options)
  const selectedNodeZ = getSelectedNodeZ(_options)
  const updatedNodes = new Set<string>()
  const subflowContext: SubflowContext<NodeType> = {
    nodeLookup,
    parentLookup,
    options,
    rootParentIndex: { i: 0 },
    // We track the nodes that already have been processed (relevant for subflows)
    processedNodes: new Set(),
    // Deferred child nodes are grouped by the parent id they are waiting for
    deferredChildNodes: new Map(),
    updateNode: createNodeWriter(nodeLookup, updatedNodes),
  }
  let nodesInitialized = nodes.length > 0
  const hasSelectedNodes = nodes.some(node => node.selected)

  nodeLookup.clear()
  parentLookup.clear()

  /** The internal node of a user node, in the lookup. */
  function adoptNode(userNode: NodeType): InternalNodeBase<NodeType> {
    const previous = tmpLookup.get(userNode.id)
    if (previous && _options.checkEquality && userNode === previous.internals.userNode) {
      nodeLookup.set(userNode.id, previous)
      return previous
    }

    const internalNode = toInternalNode(userNode, previous, _options, selectedNodeZ)
    subflowContext.updateNode(internalNode)
    return internalNode
  }

  for (const userNode of nodes) {
    const internalNode = adoptNode(userNode)

    if (!internalNode.hidden && !isMeasured(internalNode)) {
      nodesInitialized = false
    }

    if (hasSubflows) {
      resolveSubflowsForNode(internalNode, subflowContext)
    }
  }

  finishAdoption(tmpLookup, subflowContext, updatedNodes)

  return { nodesInitialized, hasSelectedNodes, updatedNodes }
}

/** Marks the removed nodes as updated, and warns for each child with no parent. */
function finishAdoption<NodeType extends NodeBase>(
  previousNodes: ReadonlyMap<string, InternalNodeBase<NodeType>>,
  context: SubflowContext<NodeType>,
  updatedNodes: Set<string>,
) {
  if (isDevelopment()) {
    warnMissingParents(context.deferredChildNodes)
  }

  for (const id of previousNodes.keys()) {
    const node = context.nodeLookup.get(id)
    if (!node) {
      updatedNodes.add(id)
    } else {
      resetChildlessParent(node, context)
    }
  }
}

function resolveSubflowsForNode<NodeType extends NodeBase>(
  node: InternalNodeBase<NodeType>,
  context: SubflowContext<NodeType>,
) {
  const {
    nodeLookup,
    parentLookup,
    options,
    rootParentIndex,
    processedNodes,
    deferredChildNodes,
    updateNode,
  } = context

  // The parent may appear later in the nodes array or may itself still be deferred.
  if (node.parentId && !processedNodes.has(node.parentId)) {
    const children = deferredChildNodes.get(node.parentId) ?? []
    children.push(node)
    deferredChildNodes.set(node.parentId, children)
    return
  }

  if (node.parentId) {
    updateChildNode(node, { nodeLookup, parentLookup, options, rootParentIndex, updateNode })
  }

  processedNodes.add(node.id)

  // Processing this node may unblock multiple generations of descendants.
  const children = deferredChildNodes.get(node.id)
  if (children) {
    deferredChildNodes.delete(node.id)
    children.forEach(child => resolveSubflowsForNode(child, context))
  }
}

function updateParentLookup<NodeType extends NodeBase>(
  node: InternalNodeBase<NodeType>,
  parentLookup: ParentLookup<InternalNodeBase<NodeType>>,
  parentNode: InternalNodeBase<NodeType>,
  updateNode: (node: InternalNodeBase<NodeType>) => void,
) {
  if (!node.parentId) {
    return
  }

  const childNodes = parentLookup.get(node.parentId)

  if (childNodes) {
    childNodes.set(node.id, node)
  } else {
    parentLookup.set(node.parentId, new Map([[node.id, node]]))
  }

  if (!parentNode.internals.isParent) {
    updateNode({
      ...parentNode,
      internals: {
        ...parentNode.internals,
        isParent: true,
      },
    })
  }
}

type ChildNodeContext<NodeType extends NodeBase> = Pick<
  SubflowContext<NodeType>,
  'nodeLookup' | 'parentLookup' | 'options'
> &
  Partial<Pick<SubflowContext<NodeType>, 'rootParentIndex' | 'updateNode'>>

/** Gives the parent of a first child its index in the `auto` mode, and moves the index on. */
function updateRootParentIndex(
  parentNode: InternalNodeBase,
  rootParentIndex: { i: number },
  zIndexMode: ZIndexMode,
) {
  const { internals } = parentNode

  // We just want to set the rootParentIndex for the first child
  if (!parentNode.parentId && internals.rootParentIndex === undefined && zIndexMode === 'auto') {
    internals.rootParentIndex = ++rootParentIndex.i
    internals.z = internals.z + rootParentIndex.i * ROOT_PARENT_Z_INCREMENT
  }

  // But we need to update rootParentIndex.i also when parent has not been updated
  if (internals.rootParentIndex !== undefined) {
    rootParentIndex.i = internals.rootParentIndex
  }
}

/**
 * Updates positionAbsolute and zIndex of a child node and the parentLookup.
 */
function updateChildNode<NodeType extends NodeBase>(
  node: InternalNodeBase<NodeType>,
  {
    nodeLookup,
    parentLookup,
    options,
    rootParentIndex,
    updateNode = node => {
      nodeLookup.set(node.id, node)
    },
  }: ChildNodeContext<NodeType>,
) {
  const mergedOptions = mergeObjects(adoptUserNodesDefaultOptions, options)
  const parentId = node.parentId!
  const parentNode = nodeLookup.get(parentId)

  if (!parentNode) {
    console.warn(`Parent node ${parentId} not found.`)
    return
  }

  if (rootParentIndex) {
    updateRootParentIndex(parentNode, rootParentIndex, mergedOptions.zIndexMode)
  }

  const updatedNode = updateChildXYZ(node, parentNode, {
    nodeLookup,
    options: mergedOptions,
    updateNode,
  })
  updateParentLookup(updatedNode, parentLookup, parentNode, updateNode)
}

/**
 * Updates positionAbsolute and zIndex of a child node and the parentLookup.
 */
function updateChildXYZ<NodeType extends NodeBase>(
  node: InternalNodeBase<NodeType>,
  parentNode: InternalNodeBase<NodeType>,
  context: {
    nodeLookup: NodeLookup<InternalNodeBase<NodeType>>
    options: Required<UpdateNodesOptions<NodeType>>
    updateNode: (node: InternalNodeBase<NodeType>) => void
  },
) {
  const { nodeOrigin, nodeExtent, zIndexMode } = context.options
  const selectedNodeZ = getSelectedNodeZ(context.options)
  const { x, y, z } = calculateChildXYZ(
    node,
    parentNode,
    nodeOrigin,
    nodeExtent,
    selectedNodeZ,
    zIndexMode,
  )
  const { positionAbsolute } = node.internals
  const positionChanged = x !== positionAbsolute.x || y !== positionAbsolute.y

  if (positionChanged || z !== node.internals.z) {
    // we create a new object to mark the node as updated
    const newNode = {
      ...node,
      internals: {
        ...node.internals,
        positionAbsolute: positionChanged ? { x, y } : positionAbsolute,
        z,
      },
    }
    context.updateNode(newNode)
    return newNode
  }
  return node
}

export function calculateZ(node: NodeBase, selectedNodeZ: number, zIndexMode: ZIndexMode): number {
  const zIndex = isNumeric(node.zIndex) ? node.zIndex : 0

  if (isManualZIndexMode(zIndexMode)) {
    return zIndex
  }

  return zIndex + (node.selected ? selectedNodeZ : 0)
}

// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function calculateChildXYZ<NodeType extends NodeBase>(
  childNode: InternalNodeBase<NodeType>,
  parentNode: InternalNodeBase<NodeType>,
  nodeOrigin: NodeOrigin,
  nodeExtent: CoordinateExtent,
  selectedNodeZ: number,
  zIndexMode: ZIndexMode,
) {
  const { x: parentX, y: parentY } = parentNode.internals.positionAbsolute
  const childDimensions = getNodeDimensions(childNode)
  const positionWithOrigin = getNodePositionWithOrigin(childNode, nodeOrigin)
  const clampedPosition = isCoordinateExtent(childNode.extent)
    ? clampPosition(positionWithOrigin, childNode.extent, childDimensions)
    : positionWithOrigin

  let absolutePosition = clampPosition(
    { x: parentX + clampedPosition.x, y: parentY + clampedPosition.y },
    nodeExtent,
    childDimensions,
  )

  if (childNode.extent === 'parent') {
    absolutePosition = clampPositionToParent(absolutePosition, childDimensions, parentNode)
  }

  const childZ = calculateZ(childNode, selectedNodeZ, zIndexMode)
  const parentZ = parentNode.internals.z ?? 0

  return {
    x: absolutePosition.x,
    y: absolutePosition.y,
    z: parentZ >= childZ ? parentZ + 1 : childZ,
  }
}

export function handleExpandParent(
  children: ParentExpandChild[],
  nodeLookup: NodeLookup,
  parentLookup: ParentLookup,
  nodeOrigin: NodeOrigin = [0, 0],
): (DimensionChange | PositionChange)[] {
  const changes: (DimensionChange | PositionChange)[] = []
  const parentExpansions = new Map<string, { expandedRect: Rect; parent: InternalNodeBase }>()

  // determine the expanded rectangle the child nodes would take for each parent
  for (const child of children) {
    const parent = nodeLookup.get(child.parentId)
    if (!parent) {
      continue
    }

    const parentRect = parentExpansions.get(child.parentId)?.expandedRect ?? nodeToRect(parent)
    const expandedRect = getBoundsOfRects(parentRect, child.rect)

    parentExpansions.set(child.parentId, { expandedRect, parent })
  }

  const movedIds = new Set(children.map(child => child.id))
  parentExpansions.forEach(({ expandedRect, parent }, parentId) => {
    const expansion = getExpansion(parent, expandedRect, parent.origin ?? nodeOrigin)

    // We need to correct the position of the parent node if the origin is not [0,0]
    if (expansion.position) {
      changes.push(positionChange(parentId, expansion.position))

      /*
       * We move all child nodes in the oppsite direction
       * so the x,y changes of the parent do not move the children
       */
      parentLookup.get(parentId)?.forEach(childNode => {
        if (!movedIds.has(childNode.id)) {
          changes.push(
            positionChange(childNode.id, {
              x: childNode.position.x + expansion.xChange,
              y: childNode.position.y + expansion.yChange,
            }),
          )
        }
      })
    }

    // We need to correct the dimensions of the parent node if the origin is not [0,0]
    if (expansion.dimensions) {
      changes.push({
        id: parentId,
        type: 'dimensions',
        setAttributes: true,
        dimensions: expansion.dimensions,
      })
    }
  })

  return changes
}

/** How far `to` is before `from`, in whole units, or 0. */
const getDistanceBefore = (from: number, to: number) =>
  to < from ? Math.round(Math.abs(from - to)) : 0

/** The change of a size for the origin of a parent that moves by `change`. */
const getOriginChange = (change: number, sizeChange: number, origin: number) =>
  change ? origin * change - sizeChange : 0

const isLarger = (a: Dimensions, b: Dimensions) => b.width < a.width || b.height < a.height

/** What a parent node needs to expand to `expandedRect`: another position, another size, or no change. */
function getExpansion(parent: InternalNodeBase, expandedRect: Rect, origin: NodeOrigin) {
  // determine the position & dimensions of the parent
  const { positionAbsolute } = parent.internals
  const dimensions = getNodeDimensions(parent)

  // determine how much the parent expands in width and position
  const xChange = getDistanceBefore(positionAbsolute.x, expandedRect.x)
  const yChange = getDistanceBefore(positionAbsolute.y, expandedRect.y)
  const isMoved = xChange > 0 || yChange > 0

  const width = Math.max(dimensions.width, Math.round(expandedRect.width))
  const height = Math.max(dimensions.height, Math.round(expandedRect.height))

  const widthChange = (width - dimensions.width) * origin[0]
  const heightChange = (height - dimensions.height) * origin[1]

  const position = {
    x: parent.position.x - xChange + widthChange,
    y: parent.position.y - yChange + heightChange,
  }
  const newDimensions = {
    width: width + getOriginChange(xChange, widthChange, origin[0]),
    height: height + getOriginChange(yChange, heightChange, origin[1]),
  }

  return {
    xChange,
    yChange,
    position: isMoved || widthChange || heightChange ? position : null,
    dimensions: isMoved || isLarger(expandedRect, dimensions) ? newDimensions : null,
  }
}

const hasSameSize = (a: InternalNodeBase, b: InternalNodeBase) =>
  a.measured.width === b.measured.width && a.measured.height === b.measured.height

const needsMeasure = (node: InternalNodeBase, next: InternalNodeBase) =>
  !node.internals.handleBounds || !hasSameSize(node, next)

/** The node with the size and the handles of its element, or null when nothing changed. A hidden node loses its handles. */
function measureNode<NodeType extends InternalNodeBase>(
  node: NodeType,
  update: InternalNodeUpdate,
  zoom: number,
  { nodeOrigin, nodeExtent }: { nodeOrigin?: NodeOrigin; nodeExtent?: CoordinateExtent },
): NodeType | null {
  if (node.hidden) {
    return { ...node, internals: { ...node.internals, handleBounds: undefined } }
  }

  const { nodeElement } = update
  const measuredNode = { ...node, measured: getDimensions(nodeElement) }
  const { width, height } = measuredNode.measured
  if (!width || !height || !(update.force || needsMeasure(node, measuredNode))) {
    return null
  }

  const nodeBounds = nodeElement.getBoundingClientRect()
  return {
    ...measuredNode,
    internals: {
      ...node.internals,
      positionAbsolute: node.parentId
        ? node.internals.positionAbsolute
        : getPositionAbsolute(measuredNode, nodeOrigin, nodeExtent),
      handleBounds: {
        source: getHandleBounds('source', nodeElement, nodeBounds, zoom, node.id),
        target: getHandleBounds('target', nodeElement, nodeBounds, zoom, node.id),
      },
    },
  }
}

/** The nodes that a measure of their elements changes, before (`node`) and after (`next`). */
function measureNodes<NodeType extends InternalNodeBase>(
  updates: Map<string, InternalNodeUpdate>,
  nodeLookup: NodeLookup<NodeType>,
  zoom: number,
  options: { nodeOrigin?: NodeOrigin; nodeExtent?: CoordinateExtent },
): { node: NodeType; next: NodeType }[] {
  return [...updates.values()].flatMap(update => {
    const node = nodeLookup.get(update.id)
    const next = node && measureNode(node, update, zoom, options)
    return next ? [{ node, next }] : []
  })
}

type UpdatedInternals = {
  changes: (DimensionChange | PositionChange)[]
  updatedInternals: boolean
  updatedNodes: Set<string>
}

/** The resized nodes that can expand their parent, with their new box. */
const getExpandChildren = (
  resized: { node: InternalNodeBase }[],
  nodeLookup: NodeLookup,
  nodeOrigin?: NodeOrigin,
): ParentExpandChild[] =>
  resized
    .filter(({ node }) => node.expandParent && node.parentId)
    .map(({ node }) => {
      const { id, parentId } = nodeLookup.get(node.id)!
      return { id, parentId: parentId!, rect: nodeToRect(nodeLookup.get(id)!, nodeOrigin) }
    })

/** Updates the position and the zIndex of each child node of the parentLookup. */
function updateAllChildNodes<NodeType extends NodeBase>(context: ChildNodeContext<NodeType>) {
  for (const childNodes of context.parentLookup.values()) {
    for (const childId of childNodes.keys()) {
      const childNode = context.nodeLookup.get(childId)
      if (childNode) {
        updateChildNode(childNode, context)
      }
    }
  }
}

// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function updateNodeInternals<NodeType extends InternalNodeBase>(
  updates: Map<string, InternalNodeUpdate>,
  nodeLookup: NodeLookup<NodeType>,
  parentLookup: ParentLookup<NodeType>,
  domNode: HTMLElement | null,
  nodeOrigin?: NodeOrigin,
  nodeExtent?: CoordinateExtent,
  zIndexMode?: ZIndexMode,
): UpdatedInternals {
  const updatedNodes = new Set<string>()
  const viewportNode = domNode?.querySelector('.xyflow__viewport')

  if (!viewportNode) {
    return { changes: [], updatedInternals: false, updatedNodes }
  }

  const updateNode = (node: NodeType) => {
    nodeLookup.set(node.id, node)
    updatedNodes.add(node.id)
  }
  const style = window.getComputedStyle(viewportNode)
  const { m22: zoom } = new window.DOMMatrixReadOnly(style.transform)
  const measured = measureNodes(updates, nodeLookup, zoom, { nodeOrigin, nodeExtent })
  measured.forEach(({ next }) => updateNode(next))
  const updatedInternals = measured.length > 0

  if (updatedInternals) {
    const context: ChildNodeContext<NodeBase> = {
      nodeLookup,
      parentLookup,
      options: { nodeOrigin, nodeExtent, zIndexMode },
      updateNode: node => updateNode(node as NodeType),
    }
    updateAllChildNodes(context)
  }

  const resized = measured.filter(({ node, next }) => !node.hidden && !hasSameSize(node, next))
  const changes: (DimensionChange | PositionChange)[] = resized.map(({ node, next }) =>
    dimensionChange(node.id, next.measured as Dimensions),
  )
  const children = getExpandChildren(resized, nodeLookup, nodeOrigin)
  if (children.length > 0) {
    changes.push(...handleExpandParent(children, nodeLookup, parentLookup, nodeOrigin))
  }

  return { changes, updatedInternals, updatedNodes }
}

const isSameTransform = ([x, y, zoom]: Transform, next: { x: number; y: number; k: number }) =>
  next.x === x && next.y === y && next.k === zoom

type PanByParams = {
  delta: XYPosition
  panZoom: PanZoomInstance | null
  transform: Transform
  translateExtent: CoordinateExtent
  width: number
  height: number
}

export async function panBy({
  delta,
  panZoom,
  transform,
  translateExtent,
  width,
  height,
}: PanByParams): Promise<boolean> {
  if (!panZoom || (!delta.x && !delta.y)) {
    return false
  }

  const nextViewport = await panZoom.setViewportConstrained(
    {
      x: transform[0] + delta.x,
      y: transform[1] + delta.y,
      zoom: transform[2],
    },
    [
      [0, 0],
      [width, height],
    ],
    translateExtent,
  )

  return !!nextViewport && !isSameTransform(transform, nextViewport)
}

/** An end of a connection: the node, the handle, and the key of the connection at this end. */
type ConnectionEnd = {
  type: 'source' | 'target'
  nodeId: string
  handleId: string | null
  connectionKey: string
}

/** The keys of an end in the connectionLookup: nodeId, nodeId-type and nodeId-type-handleId. */
function getLookupKeys({ type, nodeId, handleId }: ConnectionEnd): string[] {
  const keys = [nodeId, `${nodeId}-${type}`]

  if (handleId) {
    keys.push(`${nodeId}-${type}-${handleId}`)
  }

  return keys
}

/** Adds a connection to the connectionLookup, at each key of one of its ends. */
function addConnectionToLookup(
  end: ConnectionEnd,
  connection: NodeConnection,
  connectionLookup: ConnectionLookup,
  updatedConnectionKeys: Set<string>,
) {
  for (const key of getLookupKeys(end)) {
    let map = connectionLookup.get(key)

    if (!map || !updatedConnectionKeys.has(key)) {
      map = new Map(map)
      updatedConnectionKeys.add(key)
      connectionLookup.set(key, map)
    }

    map.set(end.connectionKey, connection)
  }
}

/** Removes a connection from the connectionLookup, at each key of one of its ends. */
function removeConnectionFromLookup(
  end: ConnectionEnd,
  connectionLookup: ConnectionLookup,
  updatedConnectionKeys: Set<string>,
) {
  for (const key of getLookupKeys(end)) {
    let map = connectionLookup.get(key)

    if (!map) {
      continue
    }

    if (!updatedConnectionKeys.has(key)) {
      map = new Map(map)
      connectionLookup.set(key, map)
      updatedConnectionKeys.add(key)
    }

    map.delete(end.connectionKey)

    if (map.size === 0) {
      connectionLookup.delete(key)
    }
  }
}

function syncEdgeConnections(
  connectionLookup: ConnectionLookup,
  edge: EdgeBase,
  action: 'add' | 'remove',
  updatedConnectionKeys: Set<string>,
) {
  const { id: edgeId, source, target, sourceHandle = null, targetHandle = null } = edge
  const connection = { edgeId, source, target, sourceHandle, targetHandle }
  const ends: ConnectionEnd[] = [
    {
      type: 'source',
      nodeId: source,
      handleId: sourceHandle,
      connectionKey: `${target}-${targetHandle}--${source}-${sourceHandle}`,
    },
    {
      type: 'target',
      nodeId: target,
      handleId: targetHandle,
      connectionKey: `${source}-${sourceHandle}--${target}-${targetHandle}`,
    },
  ]

  for (const end of ends) {
    if (action === 'add') {
      addConnectionToLookup(end, connection, connectionLookup, updatedConnectionKeys)
    } else {
      removeConnectionFromLookup(end, connectionLookup, updatedConnectionKeys)
    }
  }
}

/** Data, selection and style changes should not affect the connection lookup */
const hasSameEnds = (a: EdgeBase, b: EdgeBase) =>
  a.source === b.source &&
  a.target === b.target &&
  // we use == because handles can be null or undefined
  a.sourceHandle == b.sourceHandle &&
  a.targetHandle == b.targetHandle

export function updateConnectionLookup(
  connectionLookup: ConnectionLookup,
  edgeLookup: EdgeLookup,
  edges: EdgeBase[],
): { updatedEdges: Set<string> } {
  const tmpLookup = new Map(edgeLookup)
  const changedEdges = edges.filter(edge => tmpLookup.get(edge.id) !== edge)
  const updatedEdges = new Set(changedEdges.map(edge => edge.id))
  // Clone each affected connection map once, preserving subscribers' previous snapshots.
  const updatedConnectionKeys = new Set<string>()
  const connectionsToAdd = changedEdges.filter(edge => {
    const existing = tmpLookup.get(edge.id)
    return !existing || !hasSameEnds(existing, edge)
  })
  const sync = (edge: EdgeBase, action: 'add' | 'remove') =>
    syncEdgeConnections(connectionLookup, edge, action, updatedConnectionKeys)

  edgeLookup.clear()
  edges.forEach(edge => edgeLookup.set(edge.id, edge))

  for (const { id } of connectionsToAdd) {
    const existing = tmpLookup.get(id)
    if (existing) {
      sync(existing, 'remove')
    }
  }

  for (const edge of tmpLookup.values()) {
    if (!edgeLookup.has(edge.id)) {
      sync(edge, 'remove')
      updatedEdges.add(edge.id)
    }
  }

  // Remove old connections before adding new ones that may use the same connection key.
  connectionsToAdd.forEach(edge => sync(edge, 'add'))

  return { updatedEdges }
}
