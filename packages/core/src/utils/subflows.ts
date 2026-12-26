// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/utils/subflows.ts @ 1.0.1.
import type { InternalNodeBase, NodeLookup, NodeOrigin, XYPosition } from '../types'
import { getNodeDimensions } from './general'

// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function changeParentNode(
  nodeId: string,
  nodeLookup: NodeLookup<InternalNodeBase>,
  parentId: string | null,
  nodeOrigin: NodeOrigin,
  updateNodeCallback: (args: {
    nodeId: string
    parentId: string | null
    x: number
    y: number
  }) => void,
) {
  const node = nodeLookup.get(nodeId)
  if (!node) {
    console.warn(`changeParent: Node "${nodeId}" does not exists`)
    return
  }

  if (parentId === nodeId) {
    return
  }

  const parentNode = parentId === null ? null : nodeLookup.get(parentId)
  if (parentNode === undefined) {
    console.warn(`changeParent: Parent node "${parentId}" does not exists`)
    return
  }

  const { x, y } = getPositionWithOrigin(node, nodeOrigin)
  const parentPosition = parentNode?.internals.positionAbsolute ?? { x: 0, y: 0 }

  updateNodeCallback({ nodeId, parentId, x: x - parentPosition.x, y: y - parentPosition.y })
}

/** The absolute position of a node, at its origin. */
function getPositionWithOrigin(node: InternalNodeBase, nodeOrigin: NodeOrigin): XYPosition {
  const { x, y } = node.internals.positionAbsolute
  const origin = node.origin ?? nodeOrigin
  const { width, height } = getNodeDimensions(node)

  return { x: x + origin[0] * width, y: y + origin[1] * height }
}
