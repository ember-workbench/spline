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

/** The handles of a node, at the absolute position of their center. */
const getAbsoluteHandles = (node: InternalNodeBase): HandleBounds[] =>
  getAllHandles(node).map(handle => ({
    ...handle,
    ...getHandlePosition(node, handle, handle.position, true),
  }))

const getDistance = (a: XYPosition, b: XYPosition) =>
  Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2))

type HandleKey = { nodeId: string; type: HandleType; id?: string | null }

const isSameHandle = (a: HandleKey, b: HandleKey) =>
  a.nodeId === b.nodeId && a.type === b.type && a.id === b.id

export function getClosestHandle(
  position: XYPosition,
  connectionRadius: number,
  nodeLookup: NodeLookup,
  fromHandle: HandleKey,
): HandleBounds | null {
  const closeNodes = getNodesWithinDistance(
    position,
    nodeLookup,
    connectionRadius + ADDITIONAL_DISTANCE,
  )

  // if the handle is the same as the fromHandle we skip it
  const candidates = closeNodes
    .flatMap(node => getAbsoluteHandles(node))
    .filter(handle => !isSameHandle(fromHandle, handle))
    .map(handle => ({ handle, distance: getDistance(handle, position) }))
    .filter(({ distance }) => distance <= connectionRadius)

  let minDistance = Infinity
  for (const { distance } of candidates) {
    minDistance = Math.min(minDistance, distance)
  }

  // when multiple handles are on the same distance we collect all of them
  const closestHandles = candidates
    .filter(({ distance }) => distance === minDistance)
    .map(({ handle }) => handle)

  // when multiple handles overlay each other we prefer the opposite handle
  const oppositeHandleType = fromHandle.type === 'source' ? 'target' : 'source'
  return (
    closestHandles.find(handle => handle.type === oppositeHandleType) ?? closestHandles[0] ?? null
  )
}

/** The handle of an id, or the first handle without an id. */
const findHandle = (handles: HandleBounds[], id: string | null) =>
  (id ? handles.find(handle => handle.id === id) : handles[0]) ?? null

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
      ? (node.internals.handleBounds?.[handleType] ?? [])
      : getAllHandles(node)
  const handle = findHandle(handles, handleId)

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
