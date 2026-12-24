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
  /** The pointers that are down on the pane: two fingers are a pinch, not a gesture of ours. */
  #down = new Set<number>()
  /** The CSS pixels of the pane for one page pixel, and the box of the pane, at the start. */
  #scale = 1
  #paneBox: DOMRect | null = null

  constructor(pane: HTMLElement, host: PaneControllerHost<NodeType, EdgeType>) {
    this.#pane = pane
    this.#host = host
    this.#document = pane.ownerDocument
    for (const type of PANE_EVENTS) pane.addEventListener(type, this.#onPaneEvent)
  }

  destroy(): void {
    for (const type of PANE_EVENTS) this.#pane.removeEventListener(type, this.#onPaneEvent)
    this.#end()
  }

  get #state(): FlowState<NodeType, EdgeType> {
    return this.#host.state
  }

  // --- Events ------------------------------------------------------------------------------

  #onPaneEvent = (event: Event): void => {
    switch (event.type) {
      case 'pointerdown':
        this.#pointerDown(event as PointerEvent)
        break
      case 'pointermove': {
        const pointer = event as PointerEvent
        if (!this.#gesture)
          this.#state.pointer = this.#flowPoint({ x: pointer.clientX, y: pointer.clientY }, true)
        break
      }
      case 'click': {
        const target = event.target instanceof Element ? event.target : null
        const action = target?.closest('[data-spline-action]')
        if (action && this.#pane.contains(action)) {
          const node = nodeElementOf(action)?.dataset['id'] ?? null
          this.#host.onAction(action.getAttribute('data-spline-action') ?? '', node, event)
        }
        break
      }
      case 'pointerover':
        this.#state.setHovered(nodeElementOf(event.target)?.dataset['id'] ?? null)
        break
      case 'pointerout': {
        const related = (event as PointerEvent).relatedTarget
        this.#state.setHovered(nodeElementOf(related)?.dataset['id'] ?? null)
        break
      }
      case 'focusin': {
        const id = nodeElementOf(event.target)?.dataset['id'] ?? null
        this.#state.setFocused(id)
        if (id !== null) this.#state.setActive(id)
        break
      }
      case 'focusout':
        this.#state.setFocused(
          nodeElementOf((event as FocusEvent).relatedTarget)?.dataset['id'] ?? null,
        )
        break
      case 'keydown':
        if (!this.#gesture) this.#host.onKeyDown?.(event as KeyboardEvent)
        break
    }
  }

  #onGestureEvent = (event: Event): void => {
    if (event.type === 'keydown') {
      if ((event as KeyboardEvent).key === 'Escape') this.#cancel()
      return
    }
    const pointer = event as PointerEvent
    if (pointer.pointerId !== this.#pointerId) {
      if (event.type !== 'pointermove') this.#down.delete(pointer.pointerId)
      return
    }
    if (event.type === 'pointermove') this.#pointerMove(pointer)
    else if (event.type === 'pointerup') this.#pointerUp(pointer)
    else this.#cancel(true)
  }

  // --- Gestures ----------------------------------------------------------------------------

  #pointerDown(event: PointerEvent): void {
    const kind = kindOf(event)
    if (kind === 'mouse' && event.button !== 0) return
    this.#down.add(event.pointerId)
    if (this.#gesture) {
      // A second finger: a pinch. d3-zoom handles it, so the gesture of the first finger ends.
      if (kind === 'touch') this.#cancel(true)
      return
    }
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    const gesture = this.#gestureFor(target, event)
    if (!gesture) return
    if (gesture.kind !== 'pane') event.preventDefault()
    this.#gesture = gesture
    this.#pointerId = event.pointerId
    this.#pointerKind = kind
    this.#start = this.#last = { x: event.clientX, y: event.clientY }
    this.#moved = false
    this.#paneBox = this.#pane.getBoundingClientRect()
    this.#scale = this.#pane.offsetWidth > 0 ? this.#paneBox.width / this.#pane.offsetWidth : 1
    for (const type of GESTURE_EVENTS) this.#document.addEventListener(type, this.#onGestureEvent)
    this.#document.addEventListener('touchmove', this.#onTouchMove, { capture: true })
    if (gesture.kind === 'box') this.#updateBox()
    if (gesture.kind === 'node' || gesture.kind === 'resize') this.#focusNode(gesture.id)
    else if (gesture.kind !== 'pane' && gesture.kind !== 'box') this.#focusPane()
  }

  /** Puts the focus on a node element, as a click on a node does in the roving model (FR-13). */
  #focusNode(id: string): void {
    const element = this.#nodeElement(id)
    if (element && this.#document.activeElement !== element) element.focus({ preventScroll: true })
  }

  #nodeElement(id: string): HTMLElement | null {
    return this.#pane.querySelector<HTMLElement>(`.spline-nodes > [data-id="${CSS.escape(id)}"]`)
  }

  #gestureFor(target: Element, event: PointerEvent): Gesture | null {
    const host = this.#host
    const end = target.closest('[data-spline-edge-end]')
    if (end && host.nodesConnectable) {
      const edge = this.#state.edgeLookup.get(end.getAttribute('data-edge-id') ?? '')
      const moving = end.getAttribute('data-spline-edge-end') as HandleType
      if (edge) {
        const fixed: ConnectFrom =
          moving === 'target'
            ? { nodeId: edge.source, type: 'source', handleId: edge.sourceHandle ?? null }
            : { nodeId: edge.target, type: 'target', handleId: edge.targetHandle ?? null }
        return this.#connectGesture({ ...fixed, reconnect: { edge, end: moving } })
      }
    }
    const node = nodeElementOf(target)
    const resize = target.closest('[data-spline-resize]')
    if (resize && node) return this.#resizeGesture(node, resize)
    // A control in a node (a button, a field, a toolbar) keeps its own pointer events.
    if (
      node &&
      target.closest('.nodrag, [data-spline-action], input, textarea, select, [contenteditable]')
    )
      return null
    const handle = target.closest('.spline-handle')
    if (handle && node && host.nodesConnectable && handle.classList.contains('connectable')) {
      const type: HandleType = handle.classList.contains('target') ? 'target' : 'source'
      return this.#connectGesture({
        nodeId: node.dataset['id'] ?? '',
        type,
        handleId: handle.getAttribute('data-handleid'),
      })
    }
    if (node) {
      return {
        kind: 'node',
        id: node.dataset['id'] ?? '',
        additive: event.shiftKey,
        items: null,
        cancelled: false,
      }
    }
    const edge = target.closest('.spline-edge[data-id]')
    if (edge)
      return { kind: 'edge', id: edge.getAttribute('data-id') ?? '', additive: event.shiftKey }
    if (!target.closest('.spline-pane')) return null
    if (event.shiftKey && kindOf(event) !== 'touch' && host.elementsSelectable)
      return { kind: 'box', origin: { x: event.clientX, y: event.clientY }, selected: new Set() }
    const gesture: Gesture = { kind: 'pane', additive: event.shiftKey, timer: null }
    if (kindOf(event) === 'touch' && host.elementsSelectable) {
      gesture.timer = setTimeout(() => this.#longPress(), LONG_PRESS_MS)
    }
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
    this.#gesture = { kind: 'box', origin: this.#start, selected: new Set() }
    this.#updateBox()
  }

  #pointerMove(event: PointerEvent): void {
    this.#last = { x: event.clientX, y: event.clientY }
    const gesture = this.#gesture
    if (!gesture) return
    if (!this.#moved) {
      const distance = Math.hypot(this.#last.x - this.#start.x, this.#last.y - this.#start.y)
      if (distance < CLICK_DISTANCE[this.#pointerKind]) return
      this.#moved = true
      if (gesture.kind === 'pane' && gesture.timer) clearTimeout(gesture.timer)
      if (gesture.kind === 'node') this.#startDrag(gesture)
    }
    if (gesture.kind === 'pane' || gesture.kind === 'edge') return
    event.preventDefault()
    if (!this.#frame) this.#frame = requestAnimationFrame(() => this.#onFrame())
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
    const gesture = this.#gesture
    if (this.#frame) {
      cancelAnimationFrame(this.#frame)
      this.#onFrame()
    }
    if (gesture) {
      // A box shows from the press, so it also ends with no move.
      if (gesture.kind === 'box') this.#endBox()
      else if (!this.#moved) this.#click(gesture)
      else if (gesture.kind === 'node') this.#commitDrag(gesture)
      else if (gesture.kind === 'resize') this.#commitResize(gesture)
      else if (gesture.kind === 'connect') this.#endConnect(gesture)
    }
    this.#end()
  }

  /** Escape, a cancelled pointer or a second finger: undo what the gesture showed. */
  #cancel(ended = false): void {
    const gesture = this.#gesture
    if (gesture?.kind === 'resize') {
      this.#resetResize(gesture)
      this.#moved = false
      this.#gesture = { kind: 'pane', additive: false, timer: null }
    } else if (gesture?.kind === 'node' && gesture.items) {
      this.#resetDrag(gesture.items)
      gesture.items = null
      gesture.cancelled = true
    } else if (gesture?.kind === 'box') {
      this.#state.setSelectionRect(null)
      this.#host.pausePan(false)
      this.#gesture = { kind: 'pane', additive: false, timer: null }
      this.#moved = true
    } else if (gesture?.kind === 'connect') {
      this.#markHandle(gesture, null, false)
      this.#state.setConnection(null)
      // The next move of the pointer must not start the connection again.
      this.#gesture = { kind: 'pane', additive: false, timer: null }
    } else if (gesture?.kind === 'pane' && gesture.timer) {
      clearTimeout(gesture.timer)
      gesture.timer = null
    }
    this.#moved = true
    if (ended) this.#end()
  }

  #end(): void {
    const gesture = this.#gesture
    if (gesture?.kind === 'pane' && gesture.timer) clearTimeout(gesture.timer)
    if (this.#frame) cancelAnimationFrame(this.#frame)
    this.#frame = 0
    if (this.#pointerId !== null) this.#down.delete(this.#pointerId)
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

  #resizeFrame(gesture: Extract<Gesture, { kind: 'resize' }>): void {
    const zoom = this.#state.viewport.zoom
    const dx = (this.#last.x - this.#start.x) / this.#scale / zoom
    const dy = (this.#last.y - this.#start.y) / this.#scale / zoom
    const { start, min, max, control } = gesture
    const clampW = (w: number) => Math.min(max.width, Math.max(min.width, w))
    const clampH = (h: number) => Math.min(max.height, Math.max(min.height, h))
    let { x, y, width, height } = start
    if (control.includes('right')) width = clampW(start.width + dx)
    if (control.includes('left')) {
      width = clampW(start.width - dx)
      x = start.x + start.width - width
    }
    if (control.includes('bottom')) height = clampH(start.height + dy)
    if (control.includes('top')) {
      height = clampH(start.height - dy)
      y = start.y + start.height - height
    }
    gesture.next = { x, y, width, height }
    const absolute = {
      x: gesture.absoluteStart.x + x - start.x,
      y: gesture.absoluteStart.y + y - start.y,
    }
    const element = gesture.element
    if (element) {
      element.style.width = `${width}px`
      element.style.height = `${height}px`
      element.style.transform = `translate(${absolute.x}px,${absolute.y}px)`
    }
    this.#state.setLiveSize(gesture.id, { width, height })
    this.#state.setLivePositions(new Map([[gesture.id, absolute]]))
  }

  /** Puts the node element back at the size and the position of the store. */
  #resetResize(gesture: Extract<Gesture, { kind: 'resize' }>): void {
    const element = gesture.element
    const node = this.#state.store.nodeLookup.get(gesture.id)
    if (element && node) {
      const user = node.internals.userNode
      const width = user.width ?? user.initialWidth
      const height = user.height ?? user.initialHeight
      element.style.width = width === undefined ? '' : `${width}px`
      element.style.height = height === undefined ? '' : `${height}px`
      const { x, y } = node.internals.positionAbsolute
      element.style.transform = `translate(${x}px,${y}px)`
    }
    this.#state.setLiveSize(gesture.id, null)
    this.#state.clearLivePositions()
  }

  /** The end of a resize: one step of the history, and a size change (and a move). */
  #commitResize(gesture: Extract<Gesture, { kind: 'resize' }>): void {
    this.#resetResize(gesture)
    const { start, next } = gesture
    if (start.width === next.width && start.height === next.height) return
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
    if (next.x !== start.x || next.y !== start.y)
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

  /** A pointer point in flow units. `fresh` reads the box of the pane now. */
  #flowPoint(point: XYPosition, fresh = false): XYPosition {
    const { x, y, zoom } = this.#state.peekViewport()
    if (fresh) {
      this.#paneBox = this.#pane.getBoundingClientRect()
      this.#scale = this.#pane.offsetWidth > 0 ? this.#paneBox.width / this.#pane.offsetWidth : 1
    }
    const pane = this.#panePoint(point)
    return { x: (pane.x - x) / zoom, y: (pane.y - y) / zoom }
  }

  // --- Selection ---------------------------------------------------------------------------

  #click(gesture: Gesture): void {
    // A click on the empty pane takes the focus from a node, so the node is static again.
    if (gesture.kind === 'pane' && this.#document.activeElement !== this.#pane)
      this.#pane.focus({ preventScroll: true })
    if (!this.#host.elementsSelectable) return
    if (gesture.kind === 'node' && !gesture.cancelled)
      this.#select(gesture.id, null, gesture.additive)
    else if (gesture.kind === 'edge') this.#select(null, gesture.id, gesture.additive)
    else if (gesture.kind === 'pane') this.#select(null, null, gesture.additive)
  }

  /** Selects the node `nodeId` or the edge `edgeId` (with Shift: adds or removes it). */
  #select(nodeId: string | null, edgeId: string | null, additive: boolean): void {
    const lookup = this.#state.store.nodeLookup
    const edges = this.#state.edgeLookup
    const nodes = clickSelection(
      lookup,
      edgeId === null ? nodeId : null,
      additive && edgeId === null,
    )
    if (edgeId !== null && additive) {
      for (const node of lookup.values()) if (node.selected) nodes.add(node.id)
    }
    const selectedEdges = clickSelection(
      edges,
      nodeId === null ? edgeId : null,
      additive && nodeId === null,
    )
    if (nodeId !== null && additive) {
      for (const edge of edges.values()) if (edge.selected) selectedEdges.add(edge.id)
    }
    this.#emitSelection(nodes, selectedEdges)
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
    const a = this.#panePoint(gesture.origin)
    const b = this.#panePoint(this.#last)
    const rect: Rect = {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(a.x - b.x),
      height: Math.abs(a.y - b.y),
    }
    this.#state.setSelectionRect(rect)
    const { x, y, zoom } = this.#state.viewport
    const flow = {
      x: (rect.x - x) / zoom,
      y: (rect.y - y) / zoom,
      right: (rect.x + rect.width - x) / zoom,
      bottom: (rect.y + rect.height - y) / zoom,
    }
    const selected = new Set<string>()
    for (const id of this.#state.store.nodeLookup.keys()) {
      const box = this.#state.nodeBox(id)
      if (!box || this.#state.store.nodeLookup.get(id)?.hidden) continue
      if (
        box.x >= flow.x &&
        box.y >= flow.y &&
        box.x + box.width <= flow.right &&
        box.y + box.height <= flow.bottom
      )
        selected.add(id)
    }
    if (
      selected.size === gesture.selected.size &&
      [...selected].every(id => gesture.selected.has(id))
    )
      return
    gesture.selected = selected
    this.#emitSelection(selected, new Set())
  }

  #endBox(): void {
    this.#state.setSelectionRect(null)
    this.#host.pausePan(false)
  }

  // --- Drag --------------------------------------------------------------------------------

  #startDrag(gesture: Extract<Gesture, { kind: 'node' }>): void {
    const lookup = this.#state.store.nodeLookup
    const node = lookup.get(gesture.id)
    if (!node || !this.#host.nodesDraggable || node.draggable === false) return
    let ids: string[]
    if (node.selected) {
      // A selected child of a selected group moves with the group.
      ids = outermost(
        [...lookup.values()].filter(n => n.selected && n.draggable !== false).map(n => n.id),
        id => lookup.get(id)?.parentId,
      )
    } else {
      ids = [gesture.id]
      if (this.#host.elementsSelectable) this.#select(gesture.id, null, gesture.additive)
    }
    gesture.items = ids.flatMap(id => {
      const internal = lookup.get(id)
      const box = this.#state.nodeBox(id)
      if (!internal || !box) return []
      return [
        {
          id,
          element: this.#nodeElement(id),
          start: { ...internal.position },
          absoluteStart: { ...internal.internals.positionAbsolute },
          width: box.width,
          height: box.height,
          next: { ...internal.position },
          followers: [],
        },
      ]
    })
    this.#addFollowers(gesture.items)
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
  #dragFrame(gesture: Extract<Gesture, { kind: 'node' }>): void {
    const items = gesture.items
    if (!items) return
    const zoom = this.#state.viewport.zoom
    let delta = {
      x: (this.#last.x - this.#start.x) / this.#scale / zoom,
      y: (this.#last.y - this.#start.y) / this.#scale / zoom,
    }
    const grid = this.#host.snapGrid
    const [first] = items
    if (grid && first) {
      const snapped = snapMove(first.start, delta, grid)
      delta = { x: snapped.x - first.start.x, y: snapped.y - first.start.y }
    }
    if (this.#host.helperLines && items.length === 1 && first) {
      const moving = {
        x: first.absoluteStart.x + delta.x,
        y: first.absoluteStart.y + delta.y,
        width: first.width,
        height: first.height,
      }
      const others: Rect[] = []
      const moved = new Set([first.id, ...first.followers.map(follower => follower.id)])
      for (const id of this.#state.nodeIds()) {
        const box = moved.has(id) ? null : this.#state.nodeBox(id)
        if (box) others.push(box)
      }
      const lines = getHelperLines(moving, others, HELPER_DISTANCE / zoom)
      if (lines.x !== undefined) delta.x = lines.x - first.absoluteStart.x
      if (lines.y !== undefined) delta.y = lines.y - first.absoluteStart.y
      this.#state.setHelperLines(
        lines.vertical === undefined && lines.horizontal === undefined
          ? null
          : { vertical: lines.vertical, horizontal: lines.horizontal },
      )
    }
    const live = new Map<string, XYPosition>()
    for (const item of items) {
      item.next = this.#inParent(item, { x: item.start.x + delta.x, y: item.start.y + delta.y })
      for (const { id, element, absoluteStart } of [item, ...item.followers]) {
        const absolute = {
          x: absoluteStart.x + item.next.x - item.start.x,
          y: absoluteStart.y + item.next.y - item.start.y,
        }
        if (element) element.style.transform = `translate(${absolute.x}px,${absolute.y}px)`
        live.set(id, absolute)
      }
    }
    this.#state.setLivePositions(live)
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
      const { x, y } = node?.internals.positionAbsolute ?? absoluteStart
      if (element) element.style.transform = `translate(${x}px,${y}px)`
    }
    this.#state.clearLivePositions()
    this.#state.setHelperLines(null)
  }

  /** The end of a drag: one `onNodesChange` call with a position change for each node. */
  #commitDrag(gesture: Extract<Gesture, { kind: 'node' }>): void {
    const items = gesture.items
    if (!items) return
    this.#resetDrag(items)
    const changes = items
      .filter(item => item.next.x !== item.start.x || item.next.y !== item.start.y)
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

  #connectFrame(gesture: Extract<Gesture, { kind: 'connect' }>): void {
    const state = this.#state
    const lookup = state.store.nodeLookup
    const fromNode = state.edgeNode(gesture.from.nodeId)
    if (!fromNode) return
    gesture.started = true
    const pointer = this.#flowPoint(this.#last)
    const below = this.#document.elementFromPoint(this.#last.x, this.#last.y)
    // A handle of another flow on the page is no target: its node ids are of the other flow.
    let target: Element | null = this.#pane.contains(below)
      ? (below?.closest('.spline-handle') ?? null)
      : null
    let toHandle: HandleBounds | null
    let toNodeId: string | null
    if (target) {
      toNodeId = nodeElementOf(target)?.dataset['id'] ?? null
      const type: HandleType = target.classList.contains('target') ? 'target' : 'source'
      toHandle = toNodeId
        ? getHandle(
            toNodeId,
            type,
            target.getAttribute('data-handleid'),
            lookup,
            ConnectionMode.Strict,
          )
        : null
    } else {
      const radius = this.#host.connectionRadius * (this.#pointerKind === 'touch' ? 1.2 : 1)
      toHandle = getClosestHandle(pointer, radius / state.viewport.zoom, lookup, {
        nodeId: gesture.from.nodeId,
        type: gesture.from.type,
        id: gesture.from.handleId,
      })
      toNodeId = toHandle?.nodeId ?? null
      target = toHandle && toNodeId ? this.#handleElement(toNodeId, toHandle) : null
    }
    let connection: Connection | null = null
    let valid = false
    if (toHandle && toNodeId) {
      const fromIsSource = gesture.from.type === 'source'
      const toType = toHandle.type
      connection = fromIsSource
        ? {
            source: gesture.from.nodeId,
            sourceHandle: gesture.from.handleId,
            target: toNodeId,
            targetHandle: toHandle.id ?? null,
          }
        : {
            source: toNodeId,
            sourceHandle: toHandle.id ?? null,
            target: gesture.from.nodeId,
            targetHandle: gesture.from.handleId,
          }
      const sameHandle =
        toNodeId === gesture.from.nodeId && (toHandle.id ?? null) === gesture.from.handleId
      const connectable = target?.classList.contains('connectable') ?? true
      valid =
        connectable &&
        toType !== gesture.from.type &&
        !sameHandle &&
        this.#host.isValidConnection(connection)
    }
    this.#markHandle(gesture, target, valid)
    gesture.connection = connection
    gesture.valid = valid
    const from = getHandlePosition(fromNode, gesture.handle, gesture.handle.position)
    const toNode = toNodeId ? state.edgeNode(toNodeId) : undefined
    state.setConnection({
      from,
      fromPosition: gesture.handle.position,
      to: toHandle && toNode ? getHandlePosition(toNode, toHandle, toHandle.position) : pointer,
      toPosition:
        toHandle?.position ??
        (gesture.handle.position === Position.Left
          ? Position.Right
          : gesture.handle.position === Position.Right
            ? Position.Left
            : gesture.handle.position === Position.Top
              ? Position.Bottom
              : Position.Top),
      valid: toHandle ? valid : null,
    })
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
  #markHandle(
    gesture: Extract<Gesture, { kind: 'connect' }>,
    target: Element | null,
    valid: boolean,
  ): void {
    if (gesture.target && gesture.target !== target)
      gesture.target.classList.remove('spline-handle-valid', 'spline-handle-invalid')
    gesture.target = target
    if (!target) return
    target.classList.toggle('spline-handle-valid', valid)
    target.classList.toggle('spline-handle-invalid', !valid)
  }

  #endConnect(gesture: Extract<Gesture, { kind: 'connect' }>): void {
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
