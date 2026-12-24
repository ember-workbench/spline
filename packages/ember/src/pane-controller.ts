// The pane controller (DEC-5, WI-5, WI-8, WI-9): one listener on the pane for each event type.
// It finds the node, the handle or the edge from the event target, so a static node has no
// listener (FR-2). Pointer Events give one path for the mouse, the pen and the touch screen
// (ADR-0001). During a gesture, the controller listens on the document for the moves and the
// release, and removes these listeners at the end.
//
// Pan and zoom are not here: the ported XYPanZoom (d3-zoom) has its listeners on the pane.
import {
  ConnectionMode,
  Position,
  clickSelection,
  getClosestHandle,
  getHandle,
  getHandlePosition,
  getHelperLines,
  getSelectionChanges,
  snapMove,
  type Connection,
  type EdgeBase,
  type EdgeChange,
  type HandleBounds,
  type HandleType,
  type NodeBase,
  type NodeChange,
  type Rect,
  type XYPosition,
} from '@spline-ts/core'
import { ancestorIn, outermost } from './ancestry.ts'
import type { FlowState } from './flow-state.ts'

/** The options that the controller reads from the arguments of Flow, on each gesture. */
export interface PaneControllerHost<NodeType extends NodeBase, EdgeType extends EdgeBase> {
  readonly state: FlowState<NodeType, EdgeType>
  readonly nodesDraggable: boolean
  readonly nodesConnectable: boolean
  readonly elementsSelectable: boolean
  readonly snapGrid: [number, number] | null
  readonly helperLines: boolean
  readonly connectionRadius: number
  onNodesChange(changes: NodeChange<NodeType>[]): void
  onEdgesChange(changes: EdgeChange<EdgeType>[]): void
  onConnect(connection: Connection): void
  onReconnect(edge: EdgeType, connection: Connection): void
  isValidConnection(connection: Connection): boolean
  /** Stops (true) or starts again (false) the pan of d3-zoom, for a selection box. */
  pausePan(paused: boolean): void
  /** Called for each key press on the pane, out of a gesture. */
  onKeyDown?(event: KeyboardEvent): void
  /** Called before a user action changes the flow: one step of the history. */
  record(): void
  /** A click on an element with `data-spline-action` in the node `nodeId`. */
  onAction(action: string, nodeId: string | null, event: Event): void
  /** A message for the live region. */
  announce(kind: 'moved' | 'connected' | 'resized', ids: readonly string[]): void
}

/** The events of the pane. One listener for each (FR-2). */
export const PANE_EVENTS = [
  'pointerdown',
  'pointermove',
  'click',
  'pointerover',
  'pointerout',
  'keydown',
  'focusin',
  'focusout',
] as const

/** The events on the document during a gesture. */
const GESTURE_EVENTS = ['pointermove', 'pointerup', 'pointercancel', 'keydown'] as const

/** A move shorter than this (in page pixels) is a click. */
const CLICK_DISTANCE = { mouse: 1, pen: 2, touch: 4 } as const
/** A press of a finger on the pane for this time, with no move, starts a selection box. */
export const LONG_PRESS_MS = 500
/** The helper lines show within this distance, in pixels of the screen. */
const HELPER_DISTANCE = 6

type Kind = keyof typeof CLICK_DISTANCE

/** A node in a group of a drag: it moves with the group, and its own position does not change. */
interface Follower {
  id: string
  element: HTMLElement | null
  absoluteStart: XYPosition
}

interface DragItem {
  id: string
  element: HTMLElement | null
  /** The position of the node, relative to its parent. */
  start: XYPosition
  /** The absolute position at the start. */
  absoluteStart: XYPosition
  width: number
  height: number
  next: XYPosition
  followers: Follower[]
}

interface ConnectFrom {
  nodeId: string
  type: HandleType
  handleId: string | null
  /** The edge of a reconnect, and the end that moves. */
  reconnect?: { edge: EdgeBase; end: HandleType }
}

type Gesture =
  | {
      kind: 'resize'
      id: string
      control: string
      element: HTMLElement | null
      start: Rect
      absoluteStart: XYPosition
      min: { width: number; height: number }
      max: { width: number; height: number }
      next: Rect
    }
  | { kind: 'node'; id: string; additive: boolean; items: DragItem[] | null; cancelled: boolean }
  | { kind: 'edge'; id: string; additive: boolean }
  | { kind: 'pane'; additive: boolean; timer: ReturnType<typeof setTimeout> | null }
  | { kind: 'box'; origin: XYPosition; selected: Set<string> }
  | {
      kind: 'connect'
      from: ConnectFrom
      handle: HandleBounds
      started: boolean
      target: Element | null
      connection: Connection | null
      valid: boolean
    }

const kindOf = (event: PointerEvent): Kind =>
  event.pointerType === 'touch' || event.pointerType === 'pen' ? event.pointerType : 'mouse'

/** The node element of an event target in this pane, or null. */
function nodeElementOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const element = target.closest('.spline-node[data-id]')
  return element instanceof HTMLElement ? element : null
}

/** The id of the node of an event target, or null out of the nodes. */
const nodeIdOf = (target: EventTarget | null): string | null =>
  nodeElementOf(target)?.dataset['id'] ?? null

/** The parts of a node that keep their own pointer events: a button, a field, a toolbar. */
const NO_DRAG = '.nodrag, [data-spline-action], input, textarea, select, [contenteditable]'

type HandleGesture = Extract<Gesture, { kind: 'connect' }>
type NodeGesture = Extract<Gesture, { kind: 'node' }>
type ResizeGesture = Extract<Gesture, { kind: 'resize' }>

/** A gesture with nothing to do until the pointer goes up. */
const idleGesture = (additive = false): Extract<Gesture, { kind: 'pane' }> => ({
  kind: 'pane',
  additive,
  timer: null,
})

/** The selection box from `origin`. */
const boxGesture = (origin: XYPosition): Gesture => ({ kind: 'box', origin, selected: new Set() })

const samePoint = (a: XYPosition, b: XYPosition) => a.x === b.x && a.y === b.y
const sameSize = (a: Rect, b: Rect) => a.width === b.width && a.height === b.height
const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every(id => b.has(id))

/** A size in pixels for a style, or nothing. */
const pixels = (size: number | undefined) => (size === undefined ? '' : `${size}px`)

function moveElement(element: HTMLElement | null, { x, y }: XYPosition): void {
  if (element) element.style.transform = `translate(${x}px,${y}px)`
}

/** The side of the free end of a connection line: opposite to the side of its start. */
function oppositeOf(side: Position): Position {
  switch (side) {
    case Position.Left:
      return Position.Right
    case Position.Right:
      return Position.Left
    case Position.Top:
      return Position.Bottom
    default:
      return Position.Top
  }
}

/** The box of a resize: the control moves by `dx`, `dy`, and the size stays in the limits. */
function resizedBox({ start, control, min, max }: ResizeGesture, dx: number, dy: number): Rect {
  const width = (value: number) => Math.min(max.width, Math.max(min.width, value))
  const height = (value: number) => Math.min(max.height, Math.max(min.height, value))
  const box = { ...start }
  if (control.includes('right')) box.width = width(start.width + dx)
  if (control.includes('left')) {
    box.width = width(start.width - dx)
    box.x = start.x + start.width - box.width
  }
  if (control.includes('bottom')) box.height = height(start.height + dy)
  if (control.includes('top')) {
    box.height = height(start.height - dy)
    box.y = start.y + start.height - box.height
  }
  return box
}

/** The end of a reconnect that stays: the handle at the other end of the edge. */
const fixedEnd = (edge: EdgeBase, moving: HandleType): ConnectFrom =>
  moving === 'target'
    ? { nodeId: edge.source, type: 'source', handleId: edge.sourceHandle ?? null }
    : { nodeId: edge.target, type: 'target', handleId: edge.targetHandle ?? null }

/** The connection between the start of a gesture and a handle, from the source to the target. */
function connectionOf(from: ConnectFrom, nodeId: string, handle: HandleBounds): Connection {
  const handleId = handle.id ?? null
  return from.type === 'source'
    ? { source: from.nodeId, sourceHandle: from.handleId, target: nodeId, targetHandle: handleId }
    : { source: nodeId, sourceHandle: handleId, target: from.nodeId, targetHandle: from.handleId }
}

/** True when a handle is of the other type, and is not the handle at the start by node and id. */
const isOtherEnd = (from: ConnectFrom, nodeId: string | null, handle: HandleBounds | null) =>
  handle?.type !== from.type && !(nodeId === from.nodeId && (handle?.id ?? null) === from.handleId)

/** The end of a connection in progress: a handle, its node and its element, or null for each. */
interface ConnectTo {
  target: Element | null
  toNodeId: string | null
  toHandle: HandleBounds | null
}

/** The rectangle between two points. */
const rectOf = (a: XYPosition, b: XYPosition): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
})

/** The listener of each event of the pane. */
type PaneListeners = {
  [Type in 'pointerdown' | 'pointermove' | 'pointerover' | 'pointerout']: (
    event: PointerEvent,
  ) => void
} & {
  click(event: Event): void
  keydown(event: KeyboardEvent): void
  focusin(event: FocusEvent): void
  focusout(event: FocusEvent): void
}

export class PaneController<NodeType extends NodeBase, EdgeType extends EdgeBase> {
  readonly #pane: HTMLElement
  readonly #host: PaneControllerHost<NodeType, EdgeType>
  readonly #document: Document
  #gesture: Gesture | null = null
  #pointerId: number | null = null
  #pointerKind: Kind = 'mouse'
  #start: XYPosition = { x: 0, y: 0 }
  #last: XYPosition = { x: 0, y: 0 }
  #moved = false
  #frame = 0
  /** The CSS pixels of the pane for one page pixel, and the box of the pane, at the start. */
  #scale = 1
  #paneBox: DOMRect | null = null

  /** The events of the pane: one listener for each (FR-2). */
  readonly #listeners: PaneListeners = {
    pointerdown: event => this.#pointerDown(event),
    pointermove: event => this.#pointerOnPane(event),
    click: event => this.#clickOnPane(event),
    pointerover: event => this.#state.setHovered(nodeIdOf(event.target)),
    pointerout: event => this.#state.setHovered(nodeIdOf(event.relatedTarget)),
    keydown: event => {
      if (!this.#gesture) this.#host.onKeyDown?.(event)
    },
    focusin: event => {
      const id = nodeIdOf(event.target)
      this.#state.setFocused(id)
      if (id !== null) this.#state.setActive(id)
    },
    focusout: event => this.#state.setFocused(nodeIdOf(event.relatedTarget)),
  }

  constructor(pane: HTMLElement, host: PaneControllerHost<NodeType, EdgeType>) {
    this.#pane = pane
    this.#host = host
    this.#document = pane.ownerDocument
    for (const type of PANE_EVENTS)
      pane.addEventListener(type, this.#listeners[type] as EventListener)
  }

  destroy(): void {
    for (const type of PANE_EVENTS)
      this.#pane.removeEventListener(type, this.#listeners[type] as EventListener)
    this.#end()
  }

  get #state(): FlowState<NodeType, EdgeType> {
    return this.#host.state
  }

  // --- Events ------------------------------------------------------------------------------

  /** Keeps the place of the pointer, for a paste. */
  #pointerOnPane(event: PointerEvent): void {
    if (this.#gesture) return
    this.#measurePane()
    this.#state.pointer = this.#flowPoint({ x: event.clientX, y: event.clientY })
  }

  /** A click on an element with `data-spline-action` goes to the host. */
  #clickOnPane(event: Event): void {
    const target = event.target instanceof Element ? event.target : null
    const action = target?.closest('[data-spline-action]')
    if (!action || !this.#pane.contains(action)) return
    const name = action.getAttribute('data-spline-action') ?? ''
    this.#host.onAction(name, nodeIdOf(action), event)
  }

  #onGestureEvent = (event: Event): void => {
    if (event.type === 'keydown') {
      if ((event as KeyboardEvent).key === 'Escape') this.#cancel()
      return
    }
    const pointer = event as PointerEvent
    if (pointer.pointerId !== this.#pointerId) return
    if (event.type === 'pointermove') this.#pointerMove(pointer)
    else if (event.type === 'pointerup') this.#pointerUp(pointer)
    else this.#cancel(true)
  }

  // --- Gestures ----------------------------------------------------------------------------

  #pointerDown(event: PointerEvent): void {
    const kind = kindOf(event)
    if (kind === 'mouse' && event.button !== 0) return
    if (this.#gesture) {
      // A second finger: a pinch. d3-zoom handles it, so the gesture of the first finger ends.
      if (kind === 'touch') this.#cancel(true)
      return
    }
    const gesture = event.target instanceof Element ? this.#gestureFor(event.target, event) : null
    if (!gesture) return
    if (gesture.kind !== 'pane') event.preventDefault()
    this.#gesture = gesture
    this.#pointerKind = kind
    this.#listen(event)
    this.#begin(gesture)
  }

  /** Follows the pointer of `event` until `#end`. */
  #listen(event: PointerEvent): void {
    this.#pointerId = event.pointerId
    this.#start = this.#last = { x: event.clientX, y: event.clientY }
    this.#moved = false
    this.#measurePane()
    for (const type of GESTURE_EVENTS) this.#document.addEventListener(type, this.#onGestureEvent)
    this.#document.addEventListener('touchmove', this.#onTouchMove, { capture: true })
  }

  /** What a gesture does at the press: the box shows, or the focus moves. */
  #begin(gesture: Gesture): void {
    switch (gesture.kind) {
      case 'box':
        this.#updateBox()
        break
      case 'node':
      case 'resize':
        this.#focusNode(gesture.id)
        break
      case 'edge':
      case 'connect':
        this.#focusPane()
        break
    }
  }

  /** Reads the box of the pane, and the CSS pixels of the pane for one page pixel. */
  #measurePane(): void {
    this.#paneBox = this.#pane.getBoundingClientRect()
    this.#scale = this.#pane.offsetWidth > 0 ? this.#paneBox.width / this.#pane.offsetWidth : 1
  }

  /** Puts the focus on a node element, as a click on a node does in the roving model (FR-13). */
  #focusNode(id: string): void {
    const element = this.#nodeElement(id)
    if (element && this.#document.activeElement !== element) element.focus({ preventScroll: true })
  }

  #nodeElement(id: string): HTMLElement | null {
    return this.#pane.querySelector<HTMLElement>(`.spline-nodes > [data-id="${CSS.escape(id)}"]`)
  }

  /** The gesture of a press on `target`, or null when Spline has none for it. */
  #gestureFor(target: Element, event: PointerEvent): Gesture | null {
    const edgeEnd = this.#edgeOfEnd(target)
    if (edgeEnd) return this.#connectGesture(edgeEnd)
    const node = nodeElementOf(target)
    if (node) return this.#nodeGesture(target, node, event)
    const edge = target.closest('.spline-edge[data-id]')
    if (edge)
      return { kind: 'edge', id: edge.getAttribute('data-id') ?? '', additive: event.shiftKey }
    return target.closest('.spline-pane') ? this.#paneGesture(event) : null
  }

  /** The start of a reconnect, for a press on an end of an edge. */
  #edgeOfEnd(target: Element): ConnectFrom | null {
    const end = target.closest('[data-spline-edge-end]')
    if (!end || !this.#host.nodesConnectable) return null
    const edge = this.#state.edgeLookup.get(end.getAttribute('data-edge-id') ?? '')
    if (!edge) return null
    const moving = end.getAttribute('data-spline-edge-end') as HandleType
    return { ...fixedEnd(edge, moving), reconnect: { edge, end: moving } }
  }

  /** The gesture of a press in a node: a resize, a connection or a drag. */
  #nodeGesture(target: Element, node: HTMLElement, event: PointerEvent): Gesture | null {
    const resize = target.closest('[data-spline-resize]')
    if (resize) return this.#resizeGesture(node, resize)
    if (target.closest(NO_DRAG)) return null
    const id = node.dataset['id'] ?? ''
    const handle = target.closest('.spline-handle')
    if (handle?.classList.contains('connectable') && this.#host.nodesConnectable) {
      return this.#connectGesture({
        nodeId: id,
        type: handle.classList.contains('target') ? 'target' : 'source',
        handleId: handle.getAttribute('data-handleid'),
      })
    }
    return { kind: 'node', id, additive: event.shiftKey, items: null, cancelled: false }
  }

  /** The gesture of a press on the empty pane: d3-zoom pans, or a selection box starts. */
  #paneGesture(event: PointerEvent): Gesture {
    const gesture = idleGesture(event.shiftKey)
    if (!this.#host.elementsSelectable) return gesture
    if (kindOf(event) === 'touch')
      gesture.timer = setTimeout(() => this.#longPress(), LONG_PRESS_MS)
    else if (event.shiftKey) return boxGesture({ x: event.clientX, y: event.clientY })
    return gesture
  }

  #resizeGesture(node: HTMLElement, control: Element): Gesture | null {
    const id = node.dataset['id'] ?? ''
    const internal = this.#state.store.nodeLookup.get(id)
    const box = this.#state.nodeBox(id)
    if (!internal || !box) return null
    const resizer = control.closest('.spline-resizer')
    const read = (name: string, fallback: number) => {
      const value = Number(resizer?.getAttribute(`data-${name}`))
      return Number.isFinite(value) && value > 0 ? value : fallback
    }
    const start = {
      x: internal.position.x,
      y: internal.position.y,
      width: box.width,
      height: box.height,
    }
    return {
      kind: 'resize',
      id,
      control: control.getAttribute('data-spline-resize') ?? 'bottom-right',
      element: node,
      start,
      absoluteStart: { ...internal.internals.positionAbsolute },
      min: { width: read('min-width', 10), height: read('min-height', 10) },
      max: { width: read('max-width', Infinity), height: read('max-height', Infinity) },
      next: { ...start },
    }
  }

  #connectGesture(from: ConnectFrom): Gesture | null {
    const handle = getHandle(
      from.nodeId,
      from.type,
      from.handleId,
      this.#state.store.nodeLookup,
      ConnectionMode.Strict,
    )
    if (!handle) return null
    return {
      kind: 'connect',
      from,
      handle,
      started: false,
      target: null,
      connection: null,
      valid: false,
    }
  }

  #longPress(): void {
    const gesture = this.#gesture
    if (gesture?.kind !== 'pane' || this.#moved) return
    this.#host.pausePan(true)
    this.#gesture = boxGesture(this.#start)
    this.#updateBox()
  }

  #pointerMove(event: PointerEvent): void {
    this.#last = { x: event.clientX, y: event.clientY }
    const gesture = this.#gesture
    if (!gesture) return
    if (!this.#moved && !this.#startMove(gesture)) return
    if (gesture.kind === 'pane' || gesture.kind === 'edge') return
    event.preventDefault()
    if (!this.#frame) this.#frame = requestAnimationFrame(() => this.#onFrame())
  }

  /** Starts the move of a gesture. False while the move is so short that it is a click. */
  #startMove(gesture: Gesture): boolean {
    const distance = Math.hypot(this.#last.x - this.#start.x, this.#last.y - this.#start.y)
    if (distance < CLICK_DISTANCE[this.#pointerKind]) return false
    this.#moved = true
    this.#stopTimer(gesture)
    if (gesture.kind === 'node') this.#startDrag(gesture)
    return true
  }

  /** Stops the wait for a long press. */
  #stopTimer(gesture: Gesture | null): void {
    if (gesture?.kind !== 'pane' || !gesture.timer) return
    clearTimeout(gesture.timer)
    gesture.timer = null
  }

  #onFrame(): void {
    this.#frame = 0
    const gesture = this.#gesture
    if (!gesture) return
    if (gesture.kind === 'node') this.#dragFrame(gesture)
    else if (gesture.kind === 'resize') this.#resizeFrame(gesture)
    else if (gesture.kind === 'box') this.#updateBox()
    else if (gesture.kind === 'connect') this.#connectFrame(gesture)
  }

  #pointerUp(event: PointerEvent): void {
    this.#last = { x: event.clientX, y: event.clientY }
    if (this.#frame) {
      cancelAnimationFrame(this.#frame)
      this.#onFrame()
    }
    const gesture = this.#gesture
    // A box shows from the press, so it also ends with no move.
    if (gesture?.kind === 'box') this.#endBox()
    else if (gesture && !this.#moved) this.#click(gesture)
    else if (gesture) this.#commit(gesture)
    this.#end()
  }

  /** Gives the result of a gesture to the host. */
  #commit(gesture: Gesture): void {
    if (gesture.kind === 'node') this.#commitDrag(gesture)
    else if (gesture.kind === 'resize') this.#commitResize(gesture)
    else if (gesture.kind === 'connect') this.#endConnect(gesture)
  }

  /** Escape, a cancelled pointer or a second finger: undo what the gesture showed. */
  #cancel(ended = false): void {
    const gesture = this.#gesture
    if (gesture) this.#undoGesture(gesture)
    this.#stopTimer(gesture)
    this.#moved = true
    if (ended) this.#end()
  }

  /** Takes away what a gesture showed. The next move of the pointer does not start it again. */
  #undoGesture(gesture: Gesture): void {
    switch (gesture.kind) {
      case 'resize':
        this.#resetResize(gesture)
        this.#gesture = idleGesture()
        break
      case 'node':
        if (!gesture.items) break
        this.#resetDrag(gesture.items)
        gesture.items = null
        gesture.cancelled = true
        break
      case 'box':
        this.#endBox()
        this.#gesture = idleGesture()
        break
      case 'connect':
        this.#markHandle(gesture, null, false)
        this.#state.setConnection(null)
        this.#gesture = idleGesture()
        break
    }
  }

  #end(): void {
    this.#stopTimer(this.#gesture)
    if (this.#frame) cancelAnimationFrame(this.#frame)
    this.#frame = 0
    this.#gesture = null
    this.#pointerId = null
    for (const type of GESTURE_EVENTS)
      this.#document.removeEventListener(type, this.#onGestureEvent)
    this.#document.removeEventListener('touchmove', this.#onTouchMove, { capture: true })
  }

  /**
   * A selection box with a finger: d3-zoom started a pan at the touch start, so stop its touch
   * moves before they reach the pane. The pane does not move under the box.
   */
  #onTouchMove = (event: Event): void => {
    if (this.#gesture?.kind === 'box') event.stopPropagation()
  }

  // --- Resize ------------------------------------------------------------------------------

  /** The move of the pointer since the press, in flow units. */
  #delta(): XYPosition {
    const zoom = this.#state.viewport.zoom
    return {
      x: (this.#last.x - this.#start.x) / this.#scale / zoom,
      y: (this.#last.y - this.#start.y) / this.#scale / zoom,
    }
  }

  #resizeFrame(gesture: ResizeGesture): void {
    const { start, absoluteStart, element, id } = gesture
    const delta = this.#delta()
    const next = resizedBox(gesture, delta.x, delta.y)
    gesture.next = next
    const absolute = {
      x: absoluteStart.x + next.x - start.x,
      y: absoluteStart.y + next.y - start.y,
    }
    if (element) {
      element.style.width = pixels(next.width)
      element.style.height = pixels(next.height)
    }
    moveElement(element, absolute)
    this.#state.setLiveSize(id, { width: next.width, height: next.height })
    this.#state.setLivePositions(new Map([[id, absolute]]))
  }

  /** Puts the node element back at the size and the position of the store. */
  #resetResize({ id, element }: ResizeGesture): void {
    const node = this.#state.store.nodeLookup.get(id)
    if (element && node) {
      const { userNode, positionAbsolute } = node.internals
      element.style.width = pixels(userNode.width ?? userNode.initialWidth)
      element.style.height = pixels(userNode.height ?? userNode.initialHeight)
      moveElement(element, positionAbsolute)
    }
    this.#state.setLiveSize(id, null)
    this.#state.clearLivePositions()
  }

  /** The end of a resize: one step of the history, and a size change (and a move). */
  #commitResize(gesture: ResizeGesture): void {
    this.#resetResize(gesture)
    const { start, next } = gesture
    if (sameSize(start, next)) return
    this.#host.record()
    const changes: NodeChange<NodeType>[] = [
      {
        type: 'dimensions',
        id: gesture.id,
        dimensions: { width: next.width, height: next.height },
        resizing: false,
        setAttributes: true,
      },
    ]
    if (!samePoint(next, start))
      changes.push({ type: 'position', id: gesture.id, position: { x: next.x, y: next.y } })
    this.#host.onNodesChange(changes)
    this.#host.announce('resized', [gesture.id])
  }

  #focusPane(): void {
    if (!this.#pane.contains(this.#document.activeElement))
      this.#pane.focus({ preventScroll: true })
  }

  /** A pointer point in pixels of the pane: CSS pixels from its top left corner. */
  #panePoint(point: XYPosition): XYPosition {
    const box = this.#paneBox ?? this.#pane.getBoundingClientRect()
    return { x: (point.x - box.left) / this.#scale, y: (point.y - box.top) / this.#scale }
  }

  /** A pointer point in flow units. */
  #flowPoint(point: XYPosition): XYPosition {
    const { x, y, zoom } = this.#state.peekViewport()
    const pane = this.#panePoint(point)
    return { x: (pane.x - x) / zoom, y: (pane.y - y) / zoom }
  }

  // --- Selection ---------------------------------------------------------------------------

  #click(gesture: Gesture): void {
    // A click on the empty pane takes the focus from a node, so the node is static again.
    if (gesture.kind === 'pane' && this.#document.activeElement !== this.#pane)
      this.#pane.focus({ preventScroll: true })
    if (!this.#host.elementsSelectable) return
    if (gesture.kind === 'pane') this.#selectNode(null, gesture.additive)
    else if (gesture.kind === 'edge') this.#selectEdge(gesture.id, gesture.additive)
    else if (gesture.kind === 'node' && !gesture.cancelled)
      this.#selectNode(gesture.id, gesture.additive)
  }

  /**
   * Selects the node `id`, or nothing for null. With Shift, it adds or removes the node, and a
   * node keeps the selected edges.
   */
  #selectNode(id: string | null, additive: boolean): void {
    const edges = this.#state.edgeLookup
    this.#emitSelection(
      clickSelection(this.#state.store.nodeLookup, id, additive),
      additive ? clickSelection(edges, null, true) : new Set(),
    )
  }

  /** Selects the edge `id`. With Shift, it adds or removes the edge, and keeps the nodes. */
  #selectEdge(id: string, additive: boolean): void {
    const nodes = this.#state.store.nodeLookup
    this.#emitSelection(
      additive ? clickSelection(nodes, null, true) : new Set(),
      clickSelection(this.#state.edgeLookup, id, additive),
    )
  }

  #emitSelection(nodes: Set<string>, edges: Set<string> | null): void {
    const nodeChanges = getSelectionChanges(this.#state.store.nodeLookup, nodes)
    if (nodeChanges.length > 0) this.#host.onNodesChange(nodeChanges as NodeChange<NodeType>[])
    if (!edges) return
    const edgeChanges = getSelectionChanges(this.#state.edgeLookup, edges)
    if (edgeChanges.length > 0) this.#host.onEdgesChange(edgeChanges as EdgeChange<EdgeType>[])
  }

  #updateBox(): void {
    const gesture = this.#gesture
    if (gesture?.kind !== 'box') return
    const rect = rectOf(this.#panePoint(gesture.origin), this.#panePoint(this.#last))
    this.#state.setSelectionRect(rect)
    const selected = this.#nodesIn(rect)
    if (sameIds(selected, gesture.selected)) return
    gesture.selected = selected
    this.#emitSelection(selected, new Set())
  }

  /** The ids of the nodes that are fully in `rect`, in pixels of the pane. */
  #nodesIn(rect: Rect): Set<string> {
    const { x, y, zoom } = this.#state.viewport
    const left = (rect.x - x) / zoom
    const top = (rect.y - y) / zoom
    const right = (rect.x + rect.width - x) / zoom
    const bottom = (rect.y + rect.height - y) / zoom
    const isIn = (box: Rect) =>
      box.x >= left && box.y >= top && box.x + box.width <= right && box.y + box.height <= bottom
    const ids = new Set<string>()
    for (const [id, node] of this.#state.store.nodeLookup) {
      const box = this.#state.nodeBox(id)
      if (box && !node.hidden && isIn(box)) ids.add(id)
    }
    return ids
  }

  #endBox(): void {
    this.#state.setSelectionRect(null)
    this.#host.pausePan(false)
  }

  // --- Drag --------------------------------------------------------------------------------

  #startDrag(gesture: NodeGesture): void {
    const node = this.#state.store.nodeLookup.get(gesture.id)
    if (!node || !this.#host.nodesDraggable || node.draggable === false) return
    const ids = node.selected ? this.#selectedToDrag() : [gesture.id]
    if (!node.selected && this.#host.elementsSelectable)
      this.#selectNode(gesture.id, gesture.additive)
    gesture.items = ids.flatMap(id => this.#dragItem(id) ?? [])
    this.#addFollowers(gesture.items)
  }

  /** The selected nodes that a drag moves. A selected child of a selected group moves with it. */
  #selectedToDrag(): string[] {
    const lookup = this.#state.store.nodeLookup
    const nodes = [...lookup.values()].filter(node => node.selected && node.draggable !== false)
    return outermost(
      nodes.map(node => node.id),
      id => lookup.get(id)?.parentId,
    )
  }

  #dragItem(id: string): DragItem | null {
    const internal = this.#state.store.nodeLookup.get(id)
    const box = this.#state.nodeBox(id)
    if (!internal || !box) return null
    return {
      id,
      element: this.#nodeElement(id),
      start: { ...internal.position },
      absoluteStart: { ...internal.internals.positionAbsolute },
      width: box.width,
      height: box.height,
      next: { ...internal.position },
      followers: [],
    }
  }

  /** Gives each item the nodes in it, at any depth. A flow with no groups has none. */
  #addFollowers(items: DragItem[]): void {
    const lookup = this.#state.store.nodeLookup
    const byId = new Map(items.map(item => [item.id, item]))
    const ids = new Set(byId.keys())
    for (const node of lookup.values()) {
      if (!node.parentId || ids.has(node.id)) continue
      const group = ancestorIn(node.id, ids, id => lookup.get(id)?.parentId)
      if (group === undefined) continue
      byId.get(group)?.followers.push({
        id: node.id,
        element: this.#nodeElement(node.id),
        absoluteStart: { ...node.internals.positionAbsolute },
      })
    }
  }

  /** One frame of a drag: the transform of each node element, and the edges. No store write. */
  #dragFrame({ items }: NodeGesture): void {
    if (!items) return
    const delta = this.#dragDelta(items)
    const live = new Map<string, XYPosition>()
    for (const item of items) {
      item.next = this.#inParent(item, { x: item.start.x + delta.x, y: item.start.y + delta.y })
      for (const { id, element, absoluteStart } of [item, ...item.followers]) {
        const absolute = {
          x: absoluteStart.x + item.next.x - item.start.x,
          y: absoluteStart.y + item.next.y - item.start.y,
        }
        moveElement(element, absolute)
        live.set(id, absolute)
      }
    }
    this.#state.setLivePositions(live)
  }

  /** The move of a drag, on the snap grid and on the helper lines. */
  #dragDelta(items: DragItem[]): XYPosition {
    const delta = this.#delta()
    const [first] = items
    if (!first) return delta
    const grid = this.#host.snapGrid
    if (grid) {
      const snapped = snapMove(first.start, delta, grid)
      delta.x = snapped.x - first.start.x
      delta.y = snapped.y - first.start.y
    }
    return this.#host.helperLines && items.length === 1 ? this.#toHelperLines(first, delta) : delta
  }

  /** Shows the helper lines of a node that moves by `delta`. Returns the move onto the lines. */
  #toHelperLines(item: DragItem, delta: XYPosition): XYPosition {
    const { absoluteStart, width, height } = item
    const moving = {
      x: absoluteStart.x + delta.x,
      y: absoluteStart.y + delta.y,
      width,
      height,
    }
    const distance = HELPER_DISTANCE / this.#state.viewport.zoom
    const { x, y, vertical, horizontal } = getHelperLines(moving, this.#boxesOut(item), distance)
    const none = vertical === undefined && horizontal === undefined
    this.#state.setHelperLines(none ? null : { vertical, horizontal })
    return {
      x: x === undefined ? delta.x : x - absoluteStart.x,
      y: y === undefined ? delta.y : y - absoluteStart.y,
    }
  }

  /** The boxes of the nodes that do not move with `item`. */
  #boxesOut(item: DragItem): Rect[] {
    const moved = new Set([item.id, ...item.followers.map(follower => follower.id)])
    const boxes: Rect[] = []
    for (const id of this.#state.nodeIds()) {
      const box = moved.has(id) ? null : this.#state.nodeBox(id)
      if (box) boxes.push(box)
    }
    return boxes
  }

  /** A position in the parent of the node, for a node with `extent: 'parent'` (FR-7). */
  #inParent(item: DragItem, position: XYPosition): XYPosition {
    const node = this.#state.store.nodeLookup.get(item.id)
    if (node?.extent !== 'parent' || !node.parentId) return position
    const parent = this.#state.nodeBox(node.parentId)
    if (!parent) return position
    return {
      x: Math.min(Math.max(0, position.x), Math.max(0, parent.width - item.width)),
      y: Math.min(Math.max(0, position.y), Math.max(0, parent.height - item.height)),
    }
  }

  /** Puts the node elements back at the positions of the store. */
  #resetDrag(items: DragItem[]): void {
    for (const { id, element, absoluteStart } of items.flatMap(item => [item, ...item.followers])) {
      const node = this.#state.store.nodeLookup.get(id)
      moveElement(element, node?.internals.positionAbsolute ?? absoluteStart)
    }
    this.#state.clearLivePositions()
    this.#state.setHelperLines(null)
  }

  /** The end of a drag: one `onNodesChange` call with a position change for each node. */
  #commitDrag({ items }: NodeGesture): void {
    if (!items) return
    this.#resetDrag(items)
    const changes = items
      .filter(item => !samePoint(item.next, item.start))
      .map(item => ({
        type: 'position' as const,
        id: item.id,
        position: item.next,
        dragging: false,
      }))
    if (changes.length === 0) return
    this.#host.record()
    this.#host.onNodesChange(changes as NodeChange<NodeType>[])
    this.#host.announce(
      'moved',
      changes.map(change => change.id),
    )
  }

  // --- Connect -----------------------------------------------------------------------------

  #connectFrame(gesture: HandleGesture): void {
    const state = this.#state
    const fromNode = state.edgeNode(gesture.from.nodeId)
    if (!fromNode) return
    gesture.started = true
    const pointer = this.#flowPoint(this.#last)
    const end = this.#handleBelow() ?? this.#handleNear(gesture.from, pointer)
    const { toNodeId, toHandle } = end
    this.#setTarget(gesture, end)
    const { position } = gesture.handle
    const toNode = toNodeId ? state.edgeNode(toNodeId) : undefined
    state.setConnection({
      from: getHandlePosition(fromNode, gesture.handle, position),
      fromPosition: position,
      to: toHandle && toNode ? getHandlePosition(toNode, toHandle, toHandle.position) : pointer,
      toPosition: toHandle?.position ?? oppositeOf(position),
      valid: toHandle ? gesture.valid : null,
    })
  }

  /** The handle under the pointer, or null when there is no handle element. */
  #handleBelow(): ConnectTo | null {
    const below = this.#document.elementFromPoint(this.#last.x, this.#last.y)
    // A handle of another flow on the page is no target: its node ids are of the other flow.
    const target = this.#pane.contains(below) ? below?.closest('.spline-handle') : null
    if (!target) return null
    const toNodeId = nodeIdOf(target)
    const toHandle = toNodeId
      ? getHandle(
          toNodeId,
          target.classList.contains('target') ? 'target' : 'source',
          target.getAttribute('data-handleid'),
          this.#state.store.nodeLookup,
          ConnectionMode.Strict,
        )
      : null
    return { target, toNodeId, toHandle }
  }

  /** The closest handle in the connection radius around `pointer`. */
  #handleNear(from: ConnectFrom, pointer: XYPosition): ConnectTo {
    const radius = this.#host.connectionRadius * (this.#pointerKind === 'touch' ? 1.2 : 1)
    const { store, viewport } = this.#state
    const toHandle = getClosestHandle(pointer, radius / viewport.zoom, store.nodeLookup, {
      nodeId: from.nodeId,
      type: from.type,
      id: from.handleId,
    })
    const toNodeId = toHandle?.nodeId ?? null
    const target = toHandle && toNodeId ? this.#handleElement(toNodeId, toHandle) : null
    return { target, toNodeId, toHandle }
  }

  /** Keeps the connection to a handle in the gesture, and shows its state on the handle. */
  #setTarget(gesture: HandleGesture, { target, toNodeId, toHandle }: ConnectTo): void {
    const { from } = gesture
    const connection = toHandle && toNodeId ? connectionOf(from, toNodeId, toHandle) : null
    const valid =
      connection !== null &&
      (target?.classList.contains('connectable') ?? true) &&
      isOtherEnd(from, toNodeId, toHandle) &&
      this.#host.isValidConnection(connection)
    this.#markHandle(gesture, target, valid)
    gesture.connection = connection
    gesture.valid = valid
  }

  #handleElement(nodeId: string, handle: HandleBounds): Element | null {
    const node = this.#pane.querySelector(`.spline-nodes > [data-id="${CSS.escape(nodeId)}"]`)
    if (!node) return null
    for (const element of node.querySelectorAll(`.spline-handle.${handle.type}`)) {
      if ((element.getAttribute('data-handleid') ?? null) === (handle.id ?? null)) return element
    }
    return null
  }

  /** Shows the valid or the invalid state on the handle under the connection line. */
  #markHandle(gesture: HandleGesture, target: Element | null, valid: boolean): void {
    if (gesture.target && gesture.target !== target)
      gesture.target.classList.remove('spline-handle-valid', 'spline-handle-invalid')
    gesture.target = target
    if (!target) return
    target.classList.toggle('spline-handle-valid', valid)
    target.classList.toggle('spline-handle-invalid', !valid)
  }

  #endConnect(gesture: HandleGesture): void {
    this.#markHandle(gesture, null, false)
    this.#state.setConnection(null)
    if (!gesture.started || !gesture.valid || !gesture.connection) return
    const reconnect = gesture.from.reconnect
    this.#host.record()
    if (reconnect) this.#host.onReconnect(reconnect.edge as EdgeType, gesture.connection)
    else this.#host.onConnect(gesture.connection)
    this.#host.announce('connected', [gesture.connection.source, gesture.connection.target])
  }
}
