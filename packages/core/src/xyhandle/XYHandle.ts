// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/xyhandle/XYHandle.ts @ 1.0.1.
import {
  pointToRendererPoint,
  getHostForElement,
  calcAutoPan,
  getEventPosition,
  getHandlePosition,
  rendererPointToPoint,
} from '../utils'
import {
  ConnectionMode,
  Position,
  oppositePosition,
  type ConnectionInProgress,
  type HandleBounds,
  type HandleType,
  type Connection,
  type NodeBase,
  type EdgeBase,
  type InternalNodeBase,
} from '../types'

import { getClosestHandle, isConnectionValid, getHandleType, getHandle } from './utils'
import {
  type IsValidParams,
  type OnPointerDownParams,
  type Result,
  type XYHandleInstance,
} from './types'

const alwaysValid = () => true

function onPointerDown<NodeType extends NodeBase = NodeBase, EdgeType extends EdgeBase = EdgeBase>(
  event: MouseEvent | TouchEvent,
  {
    connectionMode,
    connectionRadius,
    handleId,
    nodeId,
    edgeUpdaterType,
    isTarget,
    domNode,
    nodeLookup,
    lib,
    autoPanOnConnect,
    flowId,
    panBy,
    cancelConnection,
    onConnectStart,
    onConnect,
    onConnectEnd,
    isValidConnection = alwaysValid,
    onReconnectEnd,
    updateConnection,
    getTransform,
    getFromHandle,
    autoPanSpeed,
    dragThreshold = 1,
    handleDomNode,
  }: OnPointerDownParams<NodeType, EdgeType>,
) {
  // when xyflow is used inside a shadow root we can't use document
  const doc = getHostForElement(event.target)
  let autoPanId = 0
  let closestHandle: HandleBounds | null

  const { x, y } = getEventPosition(event)
  const handleType = getHandleType(edgeUpdaterType, handleDomNode)
  const containerBounds = domNode?.getBoundingClientRect()
  let connectionStarted = false

  if (!containerBounds || !handleType) {
    return
  }

  const fromHandleInternal = getHandle(nodeId, handleType, handleId, nodeLookup, connectionMode)
  if (!fromHandleInternal) {
    return
  }

  let position = getEventPosition(event, containerBounds)
  let autoPanStarted = false
  let connection: Connection | null = null
  let isValid: boolean | null = false
  let resultHandleDomNode: Element | null = null

  // when the user is moving the mouse close to the edge of the canvas while connecting we move the canvas
  function autoPan(): void {
    if (!autoPanOnConnect || !containerBounds) {
      return
    }
    const [x, y] = calcAutoPan(position, containerBounds, autoPanSpeed)

    void panBy({ x, y })
    autoPanId = requestAnimationFrame(autoPan)
  }

  // Stays the same for all consecutive pointermove events
  const fromHandle: HandleBounds = {
    ...fromHandleInternal,
    nodeId,
    type: handleType,
    position: fromHandleInternal.position,
  }

  const fromInternalNode = nodeLookup.get(nodeId)!
  const from = getHandlePosition(fromInternalNode, fromHandle, Position.Left, true)

  let previousConnection: ConnectionInProgress<InternalNodeBase<NodeType>> = {
    inProgress: true,
    isValid: null,

    from,
    fromHandle,
    fromPosition: fromHandle.position,
    fromNode: fromInternalNode,

    to: position,
    toHandle: null,
    toPosition: oppositePosition[fromHandle.position],
    toNode: null,
    pointer: position,
  }

  function startConnection() {
    connectionStarted = true
    updateConnection(previousConnection)
    onConnectStart?.(event, { nodeId, handleId, handleType })
  }

  if (dragThreshold === 0) {
    startConnection()
  }

  function crossesThreshold(event: MouseEvent | TouchEvent) {
    const { x: evtX, y: evtY } = getEventPosition(event)
    const dx = evtX - x
    const dy = evtY - y
    return dx * dx + dy * dy > dragThreshold * dragThreshold
  }

  function onPointerMove(event: MouseEvent | TouchEvent) {
    if (!connectionStarted) {
      if (!crossesThreshold(event)) {
        return
      }

      startConnection()
    }

    if (!getFromHandle() || !fromHandle) {
      onPointerUp(event)
      return
    }

    const transform = getTransform()
    position = getEventPosition(event, containerBounds)
    closestHandle = getClosestHandle(
      pointToRendererPoint(position, transform, false, [1, 1]),
      connectionRadius,
      nodeLookup,
      fromHandle,
    )

    if (!autoPanStarted) {
      autoPan()
      autoPanStarted = true
    }

    const result = isValidHandle(event, {
      handle: closestHandle,
      connectionMode,
      fromNodeId: nodeId,
      fromHandleId: handleId,
      fromType: isTarget ? 'target' : 'source',
      isValidConnection,
      doc,
      lib,
      flowId,
      nodeLookup,
    })

    resultHandleDomNode = result.handleDomNode
    connection = result.connection
    isValid = isConnectionValid(!!closestHandle, result.isValid)

    const fromInternalNode = nodeLookup.get(nodeId)
    const from = fromInternalNode
      ? getHandlePosition(fromInternalNode, fromHandle, Position.Left, true)
      : previousConnection.from

    const { toHandle } = result
    const newConnection = {
      ...previousConnection,
      from,
      isValid,
      to:
        toHandle && isValid
          ? rendererPointToPoint({ x: toHandle.x, y: toHandle.y }, transform)
          : position,
      toHandle,
      toPosition: isValid && toHandle ? toHandle.position : oppositePosition[fromHandle.position],
      toNode: toHandle ? nodeLookup.get(toHandle.nodeId)! : null,
      pointer: position,
    }

    updateConnection(newConnection)
    previousConnection = newConnection
  }

  function endConnection(event: MouseEvent | TouchEvent) {
    if ((closestHandle || resultHandleDomNode) && connection && isValid) {
      onConnect?.(connection)
    }

    /*
     * it's important to get a fresh reference from the store here
     * in order to get the latest state of onConnectEnd
     */
    const { inProgress: _inProgress, ...connectionState } = previousConnection
    const finalConnectionState = {
      ...connectionState,
      to: pointToRendererPoint(previousConnection.to, getTransform()),
      toPosition: previousConnection.toHandle ? previousConnection.toPosition : null,
    }

    onConnectEnd?.(event, finalConnectionState)

    if (edgeUpdaterType) {
      onReconnectEnd?.(event, finalConnectionState)
    }
  }

  function onPointerUp(event: MouseEvent | TouchEvent) {
    // Prevent multi-touch aborting connection
    if ('touches' in event && event.touches.length > 0) {
      return
    }

    if (connectionStarted) {
      endConnection(event)
    }

    cancelConnection()
    cancelAnimationFrame(autoPanId)
    autoPanStarted = false
    isValid = false
    connection = null
    resultHandleDomNode = null

    doc.removeEventListener('mousemove', onPointerMove as EventListener)
    doc.removeEventListener('mouseup', onPointerUp as EventListener)

    doc.removeEventListener('touchmove', onPointerMove as EventListener)
    doc.removeEventListener('touchend', onPointerUp as EventListener)
  }

  doc.addEventListener('mousemove', onPointerMove as EventListener)
  doc.addEventListener('mouseup', onPointerUp as EventListener)

  doc.addEventListener('touchmove', onPointerMove as EventListener)
  doc.addEventListener('touchend', onPointerUp as EventListener)
}

/**
 * The handle element for a pointer. We always want to prioritize the handle below the mouse cursor
 * over the closest distance handle, because it could be that the center of another handle is closer
 * to the mouse pointer than the handle below the cursor
 */
function getHandleToCheck<NodeType extends NodeBase, EdgeType extends EdgeBase>(
  event: MouseEvent | TouchEvent,
  { handle, doc, lib, flowId }: IsValidParams<NodeType, EdgeType>,
): Element | null {
  const handleDomNode = handle
    ? doc.querySelector(
        `.${lib}-flow__handle[data-id="${flowId}-${handle.nodeId}-${handle.id}-${handle.type}"]`,
      )
    : null

  const { x, y } = getEventPosition(event)
  const handleBelow = doc.elementFromPoint(x, y)

  return handleBelow?.classList.contains(`${lib}-flow__handle`) ? handleBelow : handleDomNode
}

/** True when the connection mode and the classes of a handle element allow a connection to it. */
function isConnectable<NodeType extends NodeBase, EdgeType extends EdgeBase>(
  handleDomNode: Element,
  to: { nodeId: string; type: HandleType; id: string | null },
  { connectionMode, fromType, fromNodeId, fromHandleId }: IsValidParams<NodeType, EdgeType>,
): boolean {
  const { classList } = handleDomNode
  if (!classList.contains('connectable') || !classList.contains('connectableend')) {
    return false
  }

  // in strict mode we don't allow target to target or source to source connections
  return connectionMode === ConnectionMode.Strict
    ? to.type === (fromType === 'target' ? 'source' : 'target')
    : to.nodeId !== fromNodeId || to.id !== fromHandleId
}

// checks if  and returns connection in form of an object { source: 123, target: 312 }
function isValidHandle<NodeType extends NodeBase = NodeBase, EdgeType extends EdgeBase = EdgeBase>(
  event: MouseEvent | TouchEvent,
  params: IsValidParams<NodeType, EdgeType>,
) {
  const { fromNodeId, fromHandleId, isValidConnection = alwaysValid } = params
  const handleToCheck = getHandleToCheck(event, params)

  const result: Result = {
    handleDomNode: handleToCheck,
    isValid: false,
    connection: null,
    toHandle: null,
  }

  const type = getHandleType(undefined, handleToCheck)
  const nodeId = handleToCheck?.getAttribute('data-nodeid')

  if (!handleToCheck || !nodeId || !type) {
    return result
  }

  const id = handleToCheck.getAttribute('data-handleid')
  const connection: Connection =
    params.fromType === 'target'
      ? { source: nodeId, sourceHandle: id, target: fromNodeId, targetHandle: fromHandleId }
      : { source: fromNodeId, sourceHandle: fromHandleId, target: nodeId, targetHandle: id }

  result.connection = connection
  result.isValid =
    isConnectable(handleToCheck, { nodeId, type, id }, params) && isValidConnection(connection)
  result.toHandle = getHandle(nodeId, type, id, params.nodeLookup, params.connectionMode, true)

  return result
}

export const XYHandle: XYHandleInstance = {
  onPointerDown,
  isValid: isValidHandle,
}
