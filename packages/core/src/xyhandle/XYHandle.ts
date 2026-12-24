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
  type Transform,
  type XYPosition,
} from '../types'

import { getClosestHandle, isConnectionValid, getHandleType, getHandle } from './utils'
import {
  type IsValidParams,
  type OnPointerDownParams,
  type Result,
  type XYHandleInstance,
} from './types'

const alwaysValid = () => true

type PointerInput = MouseEvent | TouchEvent

const MOVE_EVENTS = ['mousemove', 'touchmove']
const UP_EVENTS = ['mouseup', 'touchend']

/** A connection in progress, from the pointer down on a handle to the pointer up. */
class ConnectionDrag<NodeType extends NodeBase, EdgeType extends EdgeBase> {
  readonly #event: PointerInput
  readonly #params: OnPointerDownParams<NodeType, EdgeType>
  readonly #containerBounds: DOMRect
  // when xyflow is used inside a shadow root we can't use document
  readonly #doc: Document | ShadowRoot
  // Stays the same for all consecutive pointermove events
  readonly #fromHandle: HandleBounds
  #previousConnection: ConnectionInProgress<InternalNodeBase<NodeType>>
  #position: XYPosition
  #isStarted = false
  #autoPanId = 0
  #autoPanStarted = false
  #closestHandle: HandleBounds | null = null
  #connection: Connection | null = null
  #isValid: boolean | null = false
  #resultHandleDomNode: Element | null = null

  constructor(
    event: PointerInput,
    params: OnPointerDownParams<NodeType, EdgeType>,
    fromHandle: HandleBounds,
    containerBounds: DOMRect,
  ) {
    this.#event = event
    this.#params = params
    this.#doc = getHostForElement(event.target)
    this.#containerBounds = containerBounds
    this.#fromHandle = fromHandle
    this.#position = getEventPosition(event, containerBounds)

    const fromNode = params.nodeLookup.get(params.nodeId)!
    this.#previousConnection = {
      inProgress: true,
      isValid: null,

      from: getHandlePosition(fromNode, fromHandle, Position.Left, true),
      fromHandle,
      fromPosition: fromHandle.position,
      fromNode,

      to: this.#position,
      toHandle: null,
      toPosition: oppositePosition[fromHandle.position],
      toNode: null,
      pointer: this.#position,
    }
  }

  start() {
    if (this.#params.dragThreshold === 0) {
      this.#startConnection()
    }

    MOVE_EVENTS.forEach(type => this.#doc.addEventListener(type, this.#onPointerMove))
    UP_EVENTS.forEach(type => this.#doc.addEventListener(type, this.#onPointerUp))
  }

  #startConnection() {
    const { updateConnection, onConnectStart, nodeId, handleId } = this.#params
    this.#isStarted = true
    updateConnection(this.#previousConnection)
    onConnectStart?.(this.#event, { nodeId, handleId, handleType: this.#fromHandle.type })
  }

  // when the user is moving the mouse close to the edge of the canvas while connecting we move the canvas
  #autoPan = (): void => {
    const { autoPanOnConnect, autoPanSpeed, panBy } = this.#params
    if (!autoPanOnConnect) {
      return
    }
    const [x, y] = calcAutoPan(this.#position, this.#containerBounds, autoPanSpeed)

    void panBy({ x, y })
    this.#autoPanId = requestAnimationFrame(this.#autoPan)
  }

  #crossesThreshold(event: PointerInput) {
    const { dragThreshold = 1 } = this.#params
    const start = getEventPosition(this.#event)
    const { x, y } = getEventPosition(event)
    const dx = x - start.x
    const dy = y - start.y
    return dx * dx + dy * dy > dragThreshold * dragThreshold
  }

  #onPointerMove = (domEvent: Event) => {
    const event = domEvent as PointerInput
    if (!this.#isStarted) {
      if (!this.#crossesThreshold(event)) {
        return
      }

      this.#startConnection()
    }

    const { getFromHandle, getTransform, updateConnection } = this.#params
    if (!getFromHandle()) {
      this.#onPointerUp(event)
      return
    }

    const transform = getTransform()
    const toHandle = this.#findTarget(event, transform)
    const newConnection = this.#getConnection(toHandle, transform)

    updateConnection(newConnection)
    this.#previousConnection = newConnection
  }

  /** Finds the handle under or near the pointer, and keeps the connection to it. */
  #findTarget(event: PointerInput, transform: Transform): HandleBounds | null {
    const { nodeId, handleId, isTarget, connectionRadius, nodeLookup, ...params } = this.#params
    this.#position = getEventPosition(event, this.#containerBounds)
    this.#closestHandle = getClosestHandle(
      pointToRendererPoint(this.#position, transform, false, [1, 1]),
      connectionRadius,
      nodeLookup,
      this.#fromHandle,
    )

    if (!this.#autoPanStarted) {
      this.#autoPan()
      this.#autoPanStarted = true
    }

    const result = isValidHandle(event, {
      ...params,
      nodeLookup,
      handle: this.#closestHandle,
      fromNodeId: nodeId,
      fromHandleId: handleId,
      fromType: isTarget ? 'target' : 'source',
      doc: this.#doc,
    })

    this.#resultHandleDomNode = result.handleDomNode
    this.#connection = result.connection
    this.#isValid = isConnectionValid(!!this.#closestHandle, result.isValid)
    return result.toHandle
  }

  /** The connection to a handle, or to the pointer. */
  #getConnection(toHandle: HandleBounds | null, transform: Transform) {
    const { nodeId, nodeLookup } = this.#params
    const fromNode = nodeLookup.get(nodeId)
    const target = this.#isValid ? toHandle : null

    return {
      ...this.#previousConnection,
      from: fromNode
        ? getHandlePosition(fromNode, this.#fromHandle, Position.Left, true)
        : this.#previousConnection.from,
      isValid: this.#isValid,
      to: target ? rendererPointToPoint({ x: target.x, y: target.y }, transform) : this.#position,
      toHandle,
      toPosition: target ? target.position : oppositePosition[this.#fromHandle.position],
      toNode: toHandle ? nodeLookup.get(toHandle.nodeId)! : null,
      pointer: this.#position,
    }
  }

  #endConnection(event: PointerInput) {
    const { onConnect, onConnectEnd, onReconnectEnd, edgeUpdaterType, getTransform } = this.#params
    const hasHandle = this.#closestHandle || this.#resultHandleDomNode
    if (hasHandle && this.#connection && this.#isValid) {
      onConnect?.(this.#connection)
    }

    /*
     * it's important to get a fresh reference from the store here
     * in order to get the latest state of onConnectEnd
     */
    const { inProgress: _inProgress, ...connectionState } = this.#previousConnection
    const finalConnectionState = {
      ...connectionState,
      to: pointToRendererPoint(connectionState.to, getTransform()),
      toPosition: connectionState.toHandle ? connectionState.toPosition : null,
    }

    onConnectEnd?.(event, finalConnectionState)

    if (edgeUpdaterType) {
      onReconnectEnd?.(event, finalConnectionState)
    }
  }

  #onPointerUp = (domEvent: Event) => {
    const event = domEvent as PointerInput
    // Prevent multi-touch aborting connection
    if ('touches' in event && event.touches.length > 0) {
      return
    }

    if (this.#isStarted) {
      this.#endConnection(event)
    }

    const { cancelConnection } = this.#params
    cancelConnection()
    cancelAnimationFrame(this.#autoPanId)
    this.#autoPanStarted = false
    this.#isValid = false
    this.#connection = null
    this.#resultHandleDomNode = null

    MOVE_EVENTS.forEach(type => this.#doc.removeEventListener(type, this.#onPointerMove))
    UP_EVENTS.forEach(type => this.#doc.removeEventListener(type, this.#onPointerUp))
  }
}

function onPointerDown<NodeType extends NodeBase = NodeBase, EdgeType extends EdgeBase = EdgeBase>(
  event: PointerInput,
  params: OnPointerDownParams<NodeType, EdgeType>,
) {
  const { connectionMode, handleId, nodeId, nodeLookup } = params
  const type = getHandleType(params.edgeUpdaterType, params.handleDomNode)
  const containerBounds = params.domNode?.getBoundingClientRect()

  if (!containerBounds || !type) {
    return
  }

  const handle = getHandle(nodeId, type, handleId, nodeLookup, connectionMode)
  if (!handle) {
    return
  }

  const fromHandle = { ...handle, nodeId, type }
  new ConnectionDrag(event, { ...params }, fromHandle, containerBounds).start()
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
