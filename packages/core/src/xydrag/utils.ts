// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/xydrag/utils.ts @ 1.0.1.
import {
  type NodeDragItem,
  type XYPosition,
  type InternalNodeBase,
  type NodeBase,
  type NodeLookup,
  type SnapGrid,
} from '../types'
import { snapPosition } from '../utils'

export function isParentSelected<NodeType extends NodeBase>(
  node: NodeType,
  nodeLookup: NodeLookup,
): boolean {
  if (!node.parentId) {
    return false
  }

  const parentNode = nodeLookup.get(node.parentId)

  if (!parentNode) {
    return false
  }

  if (parentNode.selected) {
    return true
  }

  return isParentSelected(parentNode, nodeLookup)
}

export function hasSelector(
  target: Element | EventTarget | null,
  selector: string,
  domNode: Element,
): boolean {
  let current = target as Partial<Element> | null | undefined

  do {
    if (current?.matches?.(selector)) return true
    if (current === domNode) return false
    current = current?.parentElement
  } while (current)

  return false
}

function toDragItem(node: InternalNodeBase, mousePos: XYPosition): NodeDragItem {
  return {
    id: node.id,
    position: node.position || { x: 0, y: 0 },
    distance: {
      x: mousePos.x - node.internals.positionAbsolute.x,
      y: mousePos.y - node.internals.positionAbsolute.y,
    },
    extent: node.extent,
    parentId: node.parentId,
    origin: node.origin,
    expandParent: node.expandParent,
    internals: {
      positionAbsolute: node.internals.positionAbsolute || { x: 0, y: 0 },
    },
    measured: {
      width: node.measured.width ?? 0,
      height: node.measured.height ?? 0,
    },
  }
}

const isDraggable = (node: NodeBase, nodesDraggable: boolean) =>
  node.draggable || (nodesDraggable && typeof node.draggable === 'undefined')

// looks for all selected nodes and created a NodeDragItem for each of them
// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function getDragItems<NodeType extends NodeBase>(
  nodeLookup: Map<string, InternalNodeBase<NodeType>>,
  nodesDraggable: boolean,
  mousePos: XYPosition,
  nodeId?: string,
  onlyDragNode?: boolean,
): Map<string, NodeDragItem> {
  const dragItems = new Map<string, NodeDragItem>()

  // if onlyDragNode is true, only the grabbed node gets dragged, otherwise all selected nodes are dragged with it
  const isDragged = (node: InternalNodeBase<NodeType>) =>
    onlyDragNode
      ? node.id === nodeId
      : (node.selected || node.id === nodeId) && !isParentSelected(node, nodeLookup)

  for (const [id, node] of nodeLookup) {
    if (isDragged(node) && isDraggable(node, nodesDraggable)) {
      dragItems.set(id, toDragItem(node, mousePos))
    }
  }

  return dragItems
}

/*
 * returns two params:
 * 1. the dragged node (or the first of the list, if we are dragging a node selection)
 * 2. array of selected nodes (for multi selections)
 */
export function getEventHandlerParams<NodeType extends NodeBase>({
  nodeId,
  dragItems,
  nodeLookup,
  dragging = true,
}: {
  nodeId?: string
  dragItems: Map<string, NodeDragItem>
  nodeLookup: Map<string, InternalNodeBase<NodeType>>
  dragging?: boolean
}): [NodeType, NodeType[]] {
  const nodesFromDragItems: NodeType[] = []

  for (const [id, dragItem] of dragItems) {
    const node = nodeLookup.get(id)?.internals.userNode

    if (node) {
      nodesFromDragItems.push({
        ...node,
        position: dragItem.position,
        dragging,
      })
    }
  }

  if (!nodeId) {
    return [nodesFromDragItems[0], nodesFromDragItems]
  }

  const node = nodeLookup.get(nodeId)?.internals.userNode

  return [
    !node
      ? nodesFromDragItems[0]
      : {
          ...node,
          position: dragItems.get(nodeId)?.position || node.position,
          dragging,
        },
    nodesFromDragItems,
  ]
}

/**
 * If a selection is being dragged we want to apply the same snap offset to all nodes in the selection.
 * This function calculates the snap offset based on the first node in the selection.
 */
export function calculateSnapOffset({
  dragItems,
  snapGrid,
  x,
  y,
}: {
  dragItems: Map<string, NodeDragItem>
  snapGrid: SnapGrid
  x: number
  y: number
}) {
  const refDragItem = dragItems.values().next().value

  if (!refDragItem) {
    return null
  }

  const refPos = {
    x: x - refDragItem.distance.x,
    y: y - refDragItem.distance.y,
  }
  const refPosSnapped = snapPosition(refPos, snapGrid)

  return {
    x: refPosSnapped.x - refPos.x,
    y: refPosSnapped.y - refPos.y,
  }
}
