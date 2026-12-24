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

/** Moves the dragged nodes to the pointer. Returns true when a position changed. */
function moveDragItems<NodeType extends NodeBase>(
  dragItems: Map<string, NodeDragItem>,
  { x, y }: XYPosition,
  { nodeLookup, nodeExtent, snapGrid, snapToGrid, nodeOrigin, onError }: MoveItems<NodeType>,
): boolean {
  const isMultiDrag = dragItems.size > 1
  const nodesBox = isMultiDrag && nodeExtent ? rectToBox(getInternalNodesBounds(dragItems)) : null
  const multiDragSnapOffset =
    isMultiDrag && snapToGrid ? calculateSnapOffset({ dragItems, snapGrid, x, y }) : null
  let hasChange = false

  const snap = (position: XYPosition) =>
    multiDragSnapOffset
      ? {
          x: Math.round(position.x + multiDragSnapOffset.x),
          y: Math.round(position.y + multiDragSnapOffset.y),
        }
      : snapPosition(position, snapGrid)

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
      nextPosition: snapToGrid ? snap(nextPosition) : nextPosition,
      nodeLookup,
      nodeExtent:
        nodesBox && !dragItem.extent
          ? getSelectionExtent(dragItem, nodesBox, nodeExtent)
          : nodeExtent,
      nodeOrigin,
      onError,
    })

    // we want to make sure that we only fire a change event when there is a change
    hasChange ||= dragItem.position.x !== position.x || dragItem.position.y !== position.y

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

export function XYDrag<NodeType extends NodeBase = NodeBase, EdgeType extends EdgeBase = EdgeBase>({
  onNodeMouseDown,
  getStoreItems,
  onDragStart,
  onDrag,
  onDragStop,
}: XYDragParams<NodeType, EdgeType>): XYDragInstance {
  let lastPos: { x: number | null; y: number | null } = { x: null, y: null }
  let autoPanId = 0
  let dragItems = new Map<string, NodeDragItem>()
  let autoPanStarted = false
  let mousePosition: XYPosition = { x: 0, y: 0 }
  let initialMousePosition: XYPosition = { x: 0, y: 0 }
  let containerBounds: DOMRect | null = null
  let dragStarted = false
  let d3Selection: Selection<Element, unknown, null, undefined> | null = null
  let abortDrag = false // prevents unintentional dragging on multitouch
  let nodePositionsChanged = false
  // we store the last drag event to be able to use it in the update function
  let dragEvent: MouseEvent | TouchEvent | null = null
  // the current `update` params, read by the drag behaviour below on every event
  let noDragClassName: string | undefined
  let handleSelector: string | undefined
  let isSelectable: boolean | undefined
  let nodeId: string | undefined
  let domNode: Element | undefined

  /*
   * Suppresses the click that the browser dispatches right after a drag that moved nodes.
   * The listener sits on the window in the capture phase so it also catches clicks that are
   * dispatched to a common ancestor (e.g. the pane) when the pointer is released outside of the node.
   * It is removed in the next task, after the click has been dispatched (same approach as d3-drag).
   */
  function preventNextClick(sourceEvent: MouseEvent | TouchEvent) {
    const view = sourceEvent.view ?? window
    const suppressClick = (event: MouseEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }

    view.addEventListener('click', suppressClick, { capture: true })
    setTimeout(() => view.removeEventListener('click', suppressClick, { capture: true }), 0)
  }

  function updateNodes({ x, y }: XYPosition) {
    const { nodeLookup, onNodeDrag, onSelectionDrag, updateNodePositions, ...items } =
      getStoreItems()

    lastPos = { x, y }
    const hasChange = moveDragItems(dragItems, { x, y }, { ...items, nodeLookup })
    nodePositionsChanged = nodePositionsChanged || hasChange

    if (!hasChange) {
      return
    }

    updateNodePositions(dragItems, true)

    if (dragEvent) {
      notify(dragEvent, nodeLookup, { onDrag, onNodeDrag, onSelectionDrag })
    }
  }

  /** Calls the handlers of a drag event with the dragged nodes. */
  function notify(
    sourceEvent: MouseEvent | TouchEvent,
    nodeLookup: Map<string, InternalNodeBase<NodeType>>,
    { onDrag, onNodeDrag, onSelectionDrag }: DragHandlers<NodeType>,
    dragging = true,
  ) {
    if (!onDrag && !onNodeDrag && (nodeId || !onSelectionDrag)) {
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

    if (!nodeId) {
      onSelectionDrag?.(sourceEvent, currentNodes)
    }
  }

  async function autoPan() {
    if (!containerBounds) {
      return
    }

    const { transform, panBy, autoPanSpeed, autoPanOnNodeDrag } = getStoreItems()

    if (!autoPanOnNodeDrag) {
      autoPanStarted = false
      cancelAnimationFrame(autoPanId)
      return
    }

    const [xMovement, yMovement] = calcAutoPan(mousePosition, containerBounds, autoPanSpeed)

    if (xMovement !== 0 || yMovement !== 0) {
      lastPos.x = (lastPos.x ?? 0) - xMovement / transform[2]
      lastPos.y = (lastPos.y ?? 0) - yMovement / transform[2]

      if (await panBy({ x: xMovement, y: yMovement })) {
        updateNodes(lastPos as XYPosition)
      }
    }

    autoPanId = requestAnimationFrame(() => {
      void autoPan()
    })
  }

  function startDrag(event: UseDragEvent) {
    const {
      nodeLookup,
      multiSelectionActive,
      nodesDraggable,
      transform,
      snapGrid,
      snapToGrid,
      selectNodesOnDrag,
      onNodeDragStart,
      onSelectionDragStart,
      unselectNodesAndEdges,
    } = getStoreItems()

    dragStarted = true

    // if a node is being dragged that is not currently selected, we only want to drag that node and not the rest of the selection
    const isUnselectedNodeDrag =
      !!nodeId && !multiSelectionActive && !nodeLookup.get(nodeId)?.selected

    if (isUnselectedNodeDrag && (!selectNodesOnDrag || !isSelectable)) {
      // we need to reset selected nodes when selectNodesOnDrag=false
      unselectNodesAndEdges()
    }

    if (isSelectable && selectNodesOnDrag && nodeId) {
      onNodeMouseDown?.(nodeId)
    }

    const pointerPos = getPointerPosition(event.sourceEvent, {
      transform,
      snapGrid,
      snapToGrid,
      containerBounds,
    })
    lastPos = pointerPos
    dragItems = getDragItems(nodeLookup, nodesDraggable, pointerPos, nodeId, isUnselectedNodeDrag)

    if (dragItems.size > 0) {
      notify(event.sourceEvent, nodeLookup, {
        onDrag: onDragStart,
        onNodeDrag: onNodeDragStart,
        onSelectionDrag: onSelectionDragStart,
      })
    }
  }

  /** True for a drag that must end: with a second finger, or when the user deleted the node. */
  function isAborted(event: MouseEvent | TouchEvent, nodeLookup: Map<string, InternalNodeBase>) {
    const isMultiTouch =
      isTouchEvent(event) && event.type === 'touchmove' && event.touches.length > 1
    return isMultiTouch || (!!nodeId && !nodeLookup.has(nodeId))
  }

  /** True when the pointer moved more than `threshold` from the start. */
  function crossesThreshold(event: MouseEvent | TouchEvent, threshold: number) {
    // Calculate distance in client coordinates for consistent drag threshold behavior across zoom levels
    const currentMousePosition = getEventPosition(event, containerBounds!)
    const dx = currentMousePosition.x - initialMousePosition.x
    const dy = currentMousePosition.y - initialMousePosition.y
    return Math.hypot(dx, dy) > threshold
  }

  const d3DragInstance = drag()
    .clickDistance(Infinity)
    .on('start', (event: UseDragEvent) => {
      const { domNode, nodeDragThreshold, transform, snapGrid, snapToGrid } = getStoreItems()
      containerBounds = domNode?.getBoundingClientRect() || null
      dragStarted = false
      autoPanStarted = false
      abortDrag = false
      nodePositionsChanged = false
      dragEvent = event.sourceEvent

      if (nodeDragThreshold === 0) {
        startDrag(event)
      }

      const pointerPos = getPointerPosition(event.sourceEvent, {
        transform,
        snapGrid,
        snapToGrid,
        containerBounds,
      })
      lastPos = pointerPos
      mousePosition = getEventPosition(event.sourceEvent, containerBounds!)
      initialMousePosition = mousePosition
    })
    .on('drag', (event: UseDragEvent) => {
      const { autoPanOnNodeDrag, transform, snapGrid, snapToGrid, nodeDragThreshold, nodeLookup } =
        getStoreItems()
      dragEvent = event.sourceEvent
      const pointerPos = getPointerPosition(dragEvent, {
        transform,
        snapGrid,
        snapToGrid,
        containerBounds,
      })

      // if user deletes a node while dragging, we need to abort the drag to prevent errors
      if (isAborted(dragEvent, nodeLookup)) {
        abortDrag = true
      }

      if (abortDrag) {
        return
      }

      if (!autoPanStarted && autoPanOnNodeDrag && dragStarted) {
        autoPanStarted = true
        void autoPan()
      }

      if (!dragStarted && crossesThreshold(event.sourceEvent, nodeDragThreshold)) {
        startDrag(event)
      }

      // skip events without movement
      if (
        (lastPos.x !== pointerPos.xSnapped || lastPos.y !== pointerPos.ySnapped) &&
        dragItems &&
        dragStarted
      ) {
        mousePosition = getEventPosition(dragEvent, containerBounds!)
        updateNodes(pointerPos)
      }
    })
    .on('end', (event: UseDragEvent) => {
      // when released outside of the node, the browser dispatches the click to a common ancestor (e.g. the pane)
      const releasedOutside = !domNode?.contains(event.sourceEvent.target as globalThis.Node | null)

      if (releasedOutside || nodePositionsChanged) {
        preventNextClick(event.sourceEvent)
      }

      if (!dragStarted || abortDrag) {
        if (abortDrag && dragItems.size > 0) {
          getStoreItems().updateNodePositions(dragItems, false)
        }
        return
      }

      cancelAnimationFrame(autoPanId)

      if (dragItems.size > 0) {
        const { nodeLookup, updateNodePositions, onNodeDragStop, onSelectionDragStop } =
          getStoreItems()

        if (nodePositionsChanged) {
          updateNodePositions(dragItems, false)
          nodePositionsChanged = false
        }

        notify(
          event.sourceEvent,
          nodeLookup,
          {
            onDrag: onDragStop,
            onNodeDrag: onNodeDragStop,
            onSelectionDrag: onSelectionDragStop,
          },
          false,
        )
      }
    })
    .filter((event: MouseEvent) => {
      const target = event.target
      const boundNode = domNode

      if (!boundNode) {
        return false
      }

      const isDraggable =
        !event.button &&
        (!noDragClassName || !hasSelector(target, `.${noDragClassName}`, boundNode)) &&
        (!handleSelector || hasSelector(target, handleSelector, boundNode))

      return isDraggable
    })

  // public functions
  function update(params: DragUpdateParams) {
    noDragClassName = params.noDragClassName
    handleSelector = params.handleSelector
    isSelectable = params.isSelectable
    nodeId = params.nodeId

    // re-binding would drop a running touch drag: d3 keeps the listeners of a touch gesture on the element
    if (params.domNode === domNode) {
      return
    }

    domNode = params.domNode
    d3Selection?.on('.drag', null)
    d3Selection = select(domNode)
    d3Selection.call(d3DragInstance)
  }

  function destroy() {
    d3Selection?.on('.drag', null)
    d3Selection = null
    domNode = undefined
  }

  return {
    update,
    destroy,
  }
}
