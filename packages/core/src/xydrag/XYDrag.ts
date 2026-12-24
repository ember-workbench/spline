// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/xydrag/XYDrag.ts @ 1.0.1.
import { drag } from 'd3-drag'
import { select, type Selection } from 'd3-selection'

import {
  calcAutoPan,
  getEventPosition,
  getPointerPosition,
  isTouchEvent,
  calculateNodePosition,
  snapPosition,
  getInternalNodesBounds,
  rectToBox,
} from '../utils'
import { calculateSnapOffset, getDragItems, getEventHandlerParams, hasSelector } from './utils'
import type {
  Box,
  NodeBase,
  NodeDragItem,
  UseDragEvent,
  XYPosition,
  EdgeBase,
  CoordinateExtent,
  NodeOrigin,
  OnError,
  SnapGrid,
  Transform,
  PanBy,
  OnSelectionDrag,
  UpdateNodePositions,
  InternalNodeBase,
} from '../types'

export type OnDrag<NodeType extends NodeBase = NodeBase> = (
  event: MouseEvent | TouchEvent,
  dragItems: Map<string, NodeDragItem>,
  node: NodeType,
  nodes: NodeType[],
) => void

type OnNodeDrag<NodeType extends NodeBase = NodeBase> = (
  e: MouseEvent | TouchEvent,
  node: NodeType,
  nodes: NodeType[],
) => void | undefined

type FlowGraph<NodeType extends NodeBase = NodeBase, EdgeType extends EdgeBase = EdgeBase> = {
  nodes: NodeType[]
  edges: EdgeType[]
}

type StoreItems<NodeType extends NodeBase = NodeBase, EdgeType extends EdgeBase = EdgeBase> = {
  nodes: NodeType[]
  nodeLookup: Map<string, InternalNodeBase<NodeType>>
  edges: EdgeType[]
  nodeExtent: CoordinateExtent
  snapGrid: SnapGrid
  snapToGrid: boolean
  nodeOrigin: NodeOrigin
  multiSelectionActive: boolean
  domNode?: Element | null
  transform: Transform
  autoPanOnNodeDrag: boolean
  nodesDraggable: boolean
  selectNodesOnDrag: boolean
  nodeDragThreshold: number
  panBy: PanBy
  unselectNodesAndEdges: (params?: Partial<FlowGraph<NodeType, EdgeType>>) => void
  onError?: OnError
  onNodeDragStart?: OnNodeDrag<NodeType>
  onNodeDrag?: OnNodeDrag<NodeType>
  onNodeDragStop?: OnNodeDrag<NodeType>
  onSelectionDragStart?: OnSelectionDrag<NodeType>
  onSelectionDrag?: OnSelectionDrag<NodeType>
  onSelectionDragStop?: OnSelectionDrag<NodeType>
  updateNodePositions: UpdateNodePositions<InternalNodeBase<NodeType>>
  autoPanSpeed?: number
}

export type XYDragParams<
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
> = {
  getStoreItems: () => StoreItems<NodeType, EdgeType>
  onDragStart?: OnDrag<NodeType>
  onDrag?: OnDrag<NodeType>
  onDragStop?: OnDrag<NodeType>
  onNodeMouseDown?: (id: string) => void
  autoPanSpeed?: number
}

type DragHandlers<NodeType extends NodeBase> = {
  onDrag?: OnDrag<NodeType>
  onNodeDrag?: OnNodeDrag<NodeType>
  onSelectionDrag?: OnSelectionDrag<NodeType>
}

/** What `moveDragItems` needs from the store. */
type MoveItems<NodeType extends NodeBase> = Pick<
  StoreItems<NodeType>,
  'nodeLookup' | 'nodeExtent' | 'snapGrid' | 'snapToGrid' | 'nodeOrigin' | 'onError'
>

/** The extent of a node in a selection: the whole selection stays in `nodeExtent`. */
function getSelectionExtent(
  { internals, measured }: NodeDragItem,
  nodesBox: Box,
  nodeExtent: CoordinateExtent,
): CoordinateExtent {
  const { positionAbsolute } = internals
  const x1 = positionAbsolute.x - nodesBox.x + nodeExtent[0][0]
  const x2 = positionAbsolute.x + measured.width - nodesBox.x2 + nodeExtent[1][0]

  const y1 = positionAbsolute.y - nodesBox.y + nodeExtent[0][1]
  const y2 = positionAbsolute.y + measured.height - nodesBox.y2 + nodeExtent[1][1]

  return [
    [x1, y1],
    [x2, y2],
  ]
}

const isSamePosition = (a: XYPosition, b: XYPosition) => a.x === b.x && a.y === b.y

/** A position with an offset, in whole units. */
const roundPosition = ({ x, y }: XYPosition, offset: XYPosition): XYPosition => ({
  x: Math.round(x + offset.x),
  y: Math.round(y + offset.y),
})

/** Snaps the positions of a drag to the grid. The nodes of a selection keep their distances. */
function createSnap(
  dragItems: Map<string, NodeDragItem>,
  { x, y }: XYPosition,
  snapGrid: SnapGrid,
) {
  const offset = dragItems.size > 1 ? calculateSnapOffset({ dragItems, snapGrid, x, y }) : null
  return (position: XYPosition) =>
    offset ? roundPosition(position, offset) : snapPosition(position, snapGrid)
}

/** Moves the dragged nodes to the pointer. Returns true when a position changed. */
function moveDragItems<NodeType extends NodeBase>(
  dragItems: Map<string, NodeDragItem>,
  { x, y }: XYPosition,
  { nodeLookup, nodeExtent, snapGrid, snapToGrid, nodeOrigin, onError }: MoveItems<NodeType>,
): boolean {
  const isMultiDrag = dragItems.size > 1
  const nodesBox = isMultiDrag && nodeExtent ? rectToBox(getInternalNodesBounds(dragItems)) : null
  const snap = snapToGrid ? createSnap(dragItems, { x, y }, snapGrid) : null
  let hasChange = false

  const extentOf = (dragItem: NodeDragItem) =>
    nodesBox && !dragItem.extent ? getSelectionExtent(dragItem, nodesBox, nodeExtent) : nodeExtent

  for (const [id, dragItem] of dragItems) {
    /*
     * if the node is not in the nodeLookup anymore, it was probably deleted while dragging
     */
    if (!nodeLookup.has(id)) {
      continue
    }

    const nextPosition = { x: x - dragItem.distance.x, y: y - dragItem.distance.y }
    const { position, positionAbsolute } = calculateNodePosition({
      nodeId: id,
      nextPosition: snap ? snap(nextPosition) : nextPosition,
      nodeLookup,
      nodeExtent: extentOf(dragItem),
      nodeOrigin,
      onError,
    })

    // we want to make sure that we only fire a change event when there is a change
    hasChange ||= !isSamePosition(dragItem.position, position)

    dragItem.position = position
    dragItem.internals.positionAbsolute = positionAbsolute
  }

  return hasChange
}

export type XYDragInstance = {
  update: (params: DragUpdateParams) => void
  destroy: () => void
}

export type DragUpdateParams = {
  noDragClassName?: string
  handleSelector?: string
  isSelectable?: boolean
  nodeId?: string
  domNode: Element
}

type DragSourceEvent = MouseEvent | TouchEvent

/*
 * Suppresses the click that the browser dispatches right after a drag that moved nodes.
 * The listener sits on the window in the capture phase so it also catches clicks that are
 * dispatched to a common ancestor (e.g. the pane) when the pointer is released outside of the node.
 * It is removed in the next task, after the click has been dispatched (same approach as d3-drag).
 */
function preventNextClick(sourceEvent: DragSourceEvent) {
  const view = sourceEvent.view ?? window
  const suppressClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  view.addEventListener('click', suppressClick, { capture: true })
  setTimeout(() => view.removeEventListener('click', suppressClick, { capture: true }), 0)
}

/** The drag of a node or of the selected nodes, with the listeners for d3-drag. */
class NodeDrag<NodeType extends NodeBase, EdgeType extends EdgeBase> {
  readonly #params: XYDragParams<NodeType, EdgeType>
  // the current `update` params, read by the drag behaviour on every event
  target: Partial<DragUpdateParams> = {}
  #lastPos: { x: number | null; y: number | null } = { x: null, y: null }
  #autoPanId = 0
  #dragItems = new Map<string, NodeDragItem>()
  #autoPanStarted = false
  #mousePosition: XYPosition = { x: 0, y: 0 }
  #initialMousePosition: XYPosition = { x: 0, y: 0 }
  #containerBounds: DOMRect | null = null
  #dragStarted = false
  #abortDrag = false // prevents unintentional dragging on multitouch
  #nodePositionsChanged = false
  // we store the last drag event to be able to use it in the update function
  #dragEvent: DragSourceEvent | null = null

  constructor(params: XYDragParams<NodeType, EdgeType>) {
    this.#params = params
  }

  #getStoreItems(): StoreItems<NodeType, EdgeType> {
    const { getStoreItems } = this.#params
    return getStoreItems()
  }

  onStart = ({ sourceEvent }: UseDragEvent) => {
    const items = this.#getStoreItems()
    this.#containerBounds = items.domNode?.getBoundingClientRect() || null
    this.#dragStarted = false
    this.#autoPanStarted = false
    this.#abortDrag = false
    this.#nodePositionsChanged = false
    this.#dragEvent = sourceEvent

    if (items.nodeDragThreshold === 0) {
      this.#startDrag(sourceEvent)
    }

    this.#lastPos = this.#getPointer(sourceEvent, items)
    this.#mousePosition = getEventPosition(sourceEvent, this.#containerBounds!)
    this.#initialMousePosition = this.#mousePosition
  }

  onDrag = ({ sourceEvent }: UseDragEvent) => {
    const items = this.#getStoreItems()
    this.#dragEvent = sourceEvent
    const pointerPos = this.#getPointer(sourceEvent, items)

    // if user deletes a node while dragging, we need to abort the drag to prevent errors
    this.#abortDrag ||= this.#isAborted(sourceEvent, items.nodeLookup)

    if (this.#abortDrag) {
      return
    }

    if (this.#dragStarted) {
      this.#startAutoPan(items.autoPanOnNodeDrag)
    } else if (this.#crossesThreshold(sourceEvent, items.nodeDragThreshold)) {
      this.#startDrag(sourceEvent)
    }

    // skip events without movement
    const { x, y } = this.#lastPos
    if (this.#dragStarted && (x !== pointerPos.xSnapped || y !== pointerPos.ySnapped)) {
      this.#mousePosition = getEventPosition(sourceEvent, this.#containerBounds!)
      this.#updateNodes(pointerPos)
    }
  }

  onEnd = ({ sourceEvent }: UseDragEvent) => {
    // when released outside of the node, the browser dispatches the click to a common ancestor (e.g. the pane)
    const releasedOutside = !this.target.domNode?.contains(
      sourceEvent.target as globalThis.Node | null,
    )

    if (releasedOutside || this.#nodePositionsChanged) {
      preventNextClick(sourceEvent)
    }

    if (this.#abortDrag) {
      this.#commitPositions()
    } else if (this.#dragStarted) {
      this.#endDrag(sourceEvent)
    }
  }

  filter = ({ target, button }: MouseEvent) => {
    const { domNode, noDragClassName, handleSelector } = this.target

    if (!domNode || button) {
      return false
    }

    return (
      (!noDragClassName || !hasSelector(target, `.${noDragClassName}`, domNode)) &&
      (!handleSelector || hasSelector(target, handleSelector, domNode))
    )
  }

  #getPointer(event: DragSourceEvent, items: StoreItems<NodeType, EdgeType>) {
    const { transform, snapGrid, snapToGrid } = items
    return getPointerPosition(event, {
      transform,
      snapGrid,
      snapToGrid,
      containerBounds: this.#containerBounds,
    })
  }

  #updateNodes({ x, y }: XYPosition) {
    const { nodeLookup, onNodeDrag, onSelectionDrag, updateNodePositions, ...items } =
      this.#getStoreItems()

    this.#lastPos = { x, y }
    const hasChange = moveDragItems(this.#dragItems, { x, y }, { ...items, nodeLookup })
    this.#nodePositionsChanged ||= hasChange

    if (!hasChange) {
      return
    }

    updateNodePositions(this.#dragItems, true)

    if (this.#dragEvent) {
      const { onDrag } = this.#params
      this.#notify(this.#dragEvent, nodeLookup, { onDrag, onNodeDrag, onSelectionDrag })
    }
  }

  /** Calls the handlers of a drag event with the dragged nodes. */
  #notify(
    sourceEvent: DragSourceEvent,
    nodeLookup: Map<string, InternalNodeBase<NodeType>>,
    { onDrag, onNodeDrag, onSelectionDrag }: DragHandlers<NodeType>,
    dragging = true,
  ) {
    const dragItems = this.#dragItems
    const { nodeId } = this.target
    const onSelection = nodeId ? undefined : onSelectionDrag
    if (!onDrag && !onNodeDrag && !onSelection) {
      return
    }

    const [currentNode, currentNodes] = getEventHandlerParams({
      nodeId,
      dragItems,
      nodeLookup,
      dragging,
    })

    onDrag?.(sourceEvent, dragItems, currentNode, currentNodes)
    onNodeDrag?.(sourceEvent, currentNode, currentNodes)
    onSelection?.(sourceEvent, currentNodes)
  }

  #startAutoPan(autoPanOnNodeDrag: boolean) {
    if (!this.#autoPanStarted && autoPanOnNodeDrag) {
      this.#autoPanStarted = true
      void this.#autoPan()
    }
  }

  async #autoPan() {
    if (!this.#containerBounds) {
      return
    }

    const { transform, panBy, autoPanSpeed, autoPanOnNodeDrag } = this.#getStoreItems()

    if (!autoPanOnNodeDrag) {
      this.#autoPanStarted = false
      cancelAnimationFrame(this.#autoPanId)
      return
    }

    const [x, y] = calcAutoPan(this.#mousePosition, this.#containerBounds, autoPanSpeed)

    if (x !== 0 || y !== 0) {
      this.#moveLastPos(x / transform[2], y / transform[2])

      if (await panBy({ x, y })) {
        this.#updateNodes(this.#lastPos as XYPosition)
      }
    }

    this.#autoPanId = requestAnimationFrame(() => {
      void this.#autoPan()
    })
  }

  #moveLastPos(x: number, y: number) {
    this.#lastPos.x = (this.#lastPos.x ?? 0) - x
    this.#lastPos.y = (this.#lastPos.y ?? 0) - y
  }

  #startDrag(sourceEvent: DragSourceEvent) {
    const items = this.#getStoreItems()
    const { nodeLookup, onNodeDragStart, onSelectionDragStart } = items
    const { onDragStart } = this.#params

    this.#dragStarted = true

    const onlyDragNode = this.#selectNodes(items)
    const pointerPos = this.#getPointer(sourceEvent, items)
    this.#lastPos = pointerPos
    this.#dragItems = getDragItems(
      nodeLookup,
      items.nodesDraggable,
      pointerPos,
      this.target.nodeId,
      onlyDragNode,
    )

    if (this.#dragItems.size > 0) {
      this.#notify(sourceEvent, nodeLookup, {
        onDrag: onDragStart,
        onNodeDrag: onNodeDragStart,
        onSelectionDrag: onSelectionDragStart,
      })
    }
  }

  /** Selects the dragged node, or resets the selection. Returns true to drag only this node. */
  #selectNodes(items: StoreItems<NodeType, EdgeType>): boolean {
    const { nodeLookup, multiSelectionActive, unselectNodesAndEdges } = items
    const { nodeId, isSelectable } = this.target
    const { onNodeMouseDown } = this.#params
    if (!nodeId) {
      return false
    }

    // if a node is being dragged that is not currently selected, we only want to drag that node and not the rest of the selection
    const isUnselectedNodeDrag = !multiSelectionActive && !nodeLookup.get(nodeId)?.selected

    if (isSelectable && items.selectNodesOnDrag) {
      onNodeMouseDown?.(nodeId)
    } else if (isUnselectedNodeDrag) {
      // we need to reset selected nodes when selectNodesOnDrag=false
      unselectNodesAndEdges()
    }

    return isUnselectedNodeDrag
  }

  /** Gives the store the last positions of the dragged nodes. */
  #commitPositions() {
    if (this.#dragItems.size > 0) {
      const { updateNodePositions } = this.#getStoreItems()
      updateNodePositions(this.#dragItems, false)
    }
  }

  #endDrag(sourceEvent: DragSourceEvent) {
    cancelAnimationFrame(this.#autoPanId)

    if (this.#dragItems.size === 0) {
      return
    }

    const { onDragStop } = this.#params
    const { nodeLookup, updateNodePositions, onNodeDragStop, onSelectionDragStop } =
      this.#getStoreItems()

    if (this.#nodePositionsChanged) {
      updateNodePositions(this.#dragItems, false)
      this.#nodePositionsChanged = false
    }

    const handlers = {
      onDrag: onDragStop,
      onNodeDrag: onNodeDragStop,
      onSelectionDrag: onSelectionDragStop,
    }
    this.#notify(sourceEvent, nodeLookup, handlers, false)
  }

  /** True for a drag that must end: with a second finger, or when the user deleted the node. */
  #isAborted(event: DragSourceEvent, nodeLookup: Map<string, InternalNodeBase>) {
    const { nodeId } = this.target
    const isMultiTouch =
      isTouchEvent(event) && event.type === 'touchmove' && event.touches.length > 1
    return isMultiTouch || (!!nodeId && !nodeLookup.has(nodeId))
  }

  /** True when the pointer moved more than `threshold` from the start. */
  #crossesThreshold(event: DragSourceEvent, threshold: number) {
    // Calculate distance in client coordinates for consistent drag threshold behavior across zoom levels
    const { x, y } = getEventPosition(event, this.#containerBounds!)
    const dx = x - this.#initialMousePosition.x
    const dy = y - this.#initialMousePosition.y
    return Math.hypot(dx, dy) > threshold
  }
}

export function XYDrag<NodeType extends NodeBase = NodeBase, EdgeType extends EdgeBase = EdgeBase>(
  params: XYDragParams<NodeType, EdgeType>,
): XYDragInstance {
  const nodeDrag = new NodeDrag({ ...params })
  let d3Selection: Selection<Element, unknown, null, undefined> | null = null

  const d3DragInstance = drag()
    .clickDistance(Infinity)
    .on('start', nodeDrag.onStart)
    .on('drag', nodeDrag.onDrag)
    .on('end', nodeDrag.onEnd)
    .filter(nodeDrag.filter)

  // public functions
  function update(params: DragUpdateParams) {
    const { domNode } = nodeDrag.target
    nodeDrag.target = { ...params }

    // re-binding would drop a running touch drag: d3 keeps the listeners of a touch gesture on the element
    if (params.domNode === domNode) {
      return
    }

    d3Selection?.on('.drag', null)
    d3Selection = select(params.domNode)
    d3Selection.call(d3DragInstance)
  }

  function destroy() {
    d3Selection?.on('.drag', null)
    d3Selection = null
    nodeDrag.target = { ...nodeDrag.target, domNode: undefined }
  }

  return {
    update,
    destroy,
  }
}
