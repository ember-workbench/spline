// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/xyhandle/utils.ts @ 1.0.1.
import { getHandlePosition, getOverlappingArea, nodeToRect } from '../utils'
import {
  ConnectionMode,
  type HandleType,
  type XYPosition,
  type HandleBounds,
  type InternalNodeBase,
  type NodeLookup,
} from '../types'

function getNodesWithinDistance(
  position: XYPosition,
  nodeLookup: NodeLookup,
  distance: number,
): InternalNodeBase[] {
  const nodes: InternalNodeBase[] = []
  const rect = {
    x: position.x - distance,
    y: position.y - distance,
    width: distance * 2,
    height: distance * 2,
  }

  for (const node of nodeLookup.values()) {
    if (getOverlappingArea(rect, nodeToRect(node)) > 0) {
      nodes.push(node)
    }
  }

  return nodes
}

/*
 * this distance is used for the area around the user pointer
 * while doing a connection for finding the closest nodes
 */
const ADDITIONAL_DISTANCE = 250

/** The source handles of a node, then its target handles. */
const getAllHandles = ({ internals }: InternalNodeBase): HandleBounds[] => [
  ...(internals.handleBounds?.source ?? []),
  ...(internals.handleBounds?.target ?? []),
]

type HandleKey = { nodeId: string; type: HandleType; id?: string | null }

const isSameHandle = (a: HandleKey, b: HandleKey) =>
  a.nodeId === b.nodeId && a.type === b.type && a.id === b.id

export function getClosestHandle(
  position: XYPosition,
  connectionRadius: number,
  nodeLookup: NodeLookup,
  fromHandle: HandleKey,
): HandleBounds | null {
  let closestHandles: HandleBounds[] = []
  let minDistance = Infinity

  const closeNodes = getNodesWithinDistance(
    position,
    nodeLookup,
    connectionRadius + ADDITIONAL_DISTANCE,
  )

  for (const node of closeNodes) {
    for (const handle of getAllHandles(node)) {
      // if the handle is the same as the fromHandle we skip it
      if (isSameHandle(fromHandle, handle)) {
        continue
      }

      // determine absolute position of the handle
      const { x, y } = getHandlePosition(node, handle, handle.position, true)

      const distance = Math.sqrt(Math.pow(x - position.x, 2) + Math.pow(y - position.y, 2))
      if (distance > connectionRadius) {
        continue
      }

      if (distance < minDistance) {
        closestHandles = [{ ...handle, x, y }]
        minDistance = distance
      } else if (distance === minDistance) {
        // when multiple handles are on the same distance we collect all of them
        closestHandles.push({ ...handle, x, y })
      }
    }
  }

  if (!closestHandles.length) {
    return null
  }
  // when multiple handles overlay each other we prefer the opposite handle
  if (closestHandles.length > 1) {
    const oppositeHandleType = fromHandle.type === 'source' ? 'target' : 'source'
    return closestHandles.find(handle => handle.type === oppositeHandleType) ?? closestHandles[0]
  }

  return closestHandles[0]
}

// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function getHandle(
  nodeId: string,
  handleType: HandleType,
  handleId: string | null,
  nodeLookup: NodeLookup,
  connectionMode: ConnectionMode,
  withAbsolutePosition = false,
): HandleBounds | null {
  const node = nodeLookup.get(nodeId)
  if (!node) {
    return null
  }

  const handles =
    connectionMode === ConnectionMode.Strict
      ? node.internals.handleBounds?.[handleType]
      : getAllHandles(node)
  const handle = (handleId ? handles?.find(h => h.id === handleId) : handles?.[0]) ?? null

  return handle && withAbsolutePosition
    ? { ...handle, ...getHandlePosition(node, handle, handle.position, true) }
    : handle
}

export function getHandleType(
  edgeUpdaterType: HandleType | undefined,
  handleDomNode: Element | null,
): HandleType | null {
  if (edgeUpdaterType) {
    return edgeUpdaterType
  } else if (handleDomNode?.classList.contains('target')) {
    return 'target'
  } else if (handleDomNode?.classList.contains('source')) {
    return 'source'
  }

  return null
}

export function isConnectionValid(isInsideConnectionRadius: boolean, isHandleValid: boolean) {
  let isValid: boolean | null = null

  if (isHandleValid) {
    isValid = true
  } else if (isInsideConnectionRadius && !isHandleValid) {
    isValid = false
  }

  return isValid
}
