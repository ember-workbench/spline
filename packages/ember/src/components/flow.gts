import Component from '@glimmer/component'
import { htmlSafe, type SafeString } from '@ember/template'
import type Owner from '@ember/owner'
import { isDestroying } from '@ember/destroyable'
import { buildWaiter, waitForPromise } from '@ember/test-waiters'
import { modifier } from 'ember-modifier'
import type { WithBoundArgs } from '@glint/template'
import {
  PanOnScrollMode,
  XYPanZoom,
  getViewportForBounds,
  type Connection,
  type CoordinateExtent,
  type Dimensions,
  type EdgeBase,
  type EdgeChange,
  type NodeBase,
  type NodeChange,
  type NodeOrigin,
  type Padding,
  type PanZoomInstance,
  type Rect,
  type Viewport,
  type XYPosition,
} from '@spline-ts/core'
import '../styles/spline.css'
import EdgeLayer from './edge-layer.gts'
import NodeLayer from './node-layer.gts'
import FlowOverlays from './flow-overlays.gts'
import LodLayer from './lod-layer.gts'
import Background from './background.gts'
import Controls from './controls.gts'
import MiniMap from './minimap.gts'
import { FlowState, type FlowStateOptions } from '../flow-state.ts'
import { FlowEditor, textsWith, type FlowTexts } from '../flow-editor.ts'
import { t, translate } from '../i18n.ts'
import { absoluteTargets, movesTo, positionsAt } from '../layout-animation.ts'
import { messages } from '../messages.ts'
import { PaneController, type PaneControllerHost } from '../pane-controller.ts'
import type { Edge, EdgeTypes, Node, NodeTypes } from '../types.ts'

const paneWaiter = buildWaiter('@spline-ts/ember:pane-size')

/** The level of detail for `@lodThreshold`: 0 turns it off, and the default needs 2,000 nodes. */
function lodOf(threshold: number | undefined): { threshold: number; minNodes: number } | null {
  if (threshold === undefined) return { threshold: 0.25, minNodes: 2000 }
  return threshold === 0 ? null : { threshold, minNodes: 0 }
}

/** True when the user asks the system for less motion. */
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** The box around the nodes `ids` that are not hidden, or null when there is none. */
function boundsOf<NodeType extends NodeBase, EdgeType extends EdgeBase>(
  state: FlowState<NodeType, EdgeType>,
  ids: readonly string[],
): Rect | null {
  let bounds: Rect | null = null
  for (const id of ids) {
    const box = state.nodeBox(id)
    if (!box || state.store.nodeLookup.get(id)?.hidden) continue
    bounds = bounds ? boundsOfTwo(bounds, box) : box
  }
  return bounds
}

/** The box around two boxes. */
function boundsOfTwo(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

/** The options of `fitView`. */
export interface FitViewOptions {
  /**
   * The space around the nodes. A number is pixels (as in the port of @xyflow/system 1.0.1),
   * `'20px'` is pixels, and `'5%'` is a part of the pane on each side. Default `'5%'`.
   */
  padding?: Padding
  /** The time of the move in milliseconds. 0 (the default) moves at once. */
  duration?: number
  /** Only these nodes. */
  nodes?: readonly string[]
  minZoom?: number
  maxZoom?: number
}

/** What `applyLayout` takes: the new positions of nodes, and new sizes. */
interface LayoutPlacement {
  positions: ReadonlyMap<string, XYPosition>
  sizes?: ReadonlyMap<string, { width: number; height: number }>
}

/** The instance API of a flow: the state and the methods. The parts of Flow take it as `@flow`. */
export interface FlowInstance<
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
> {
  /** The state of the flow, for the parts of Flow (Background, Controls, MiniMap). */
  readonly state: FlowState<NodeType, EdgeType>
  /** The smallest zoom (`@minZoom`). */
  readonly minZoom: number
  /** The largest zoom (`@maxZoom`). */
  readonly maxZoom: number
  fitView(options?: FitViewOptions): Promise<void>
  zoomIn(options?: { duration?: number }): Promise<void>
  zoomOut(options?: { duration?: number }): Promise<void>
  zoomTo(zoom: number, options?: { duration?: number }): Promise<void>
  setViewport(viewport: Viewport, options?: { duration?: number }): Promise<void>
  getViewport(): Viewport
  /** A point of the page (client pixels) in flow units. */
  screenToFlowPosition(point: XYPosition): XYPosition
  /** A point in flow units in page pixels. */
  flowToScreenPosition(point: XYPosition): XYPosition
  getNode(id: string): NodeType | undefined
  getEdge(id: string): EdgeType | undefined
  /** The nodes, the edges and the viewport, to save. */
  toObject(): { nodes: NodeType[]; edges: EdgeType[]; viewport: Viewport }
  /** Centers the view on a point of the flow, at `zoom` (default: the zoom of now). */
  setCenter(x: number, y: number, options?: { zoom?: number; duration?: number }): Promise<void>
  /** The point of the flow in the middle of the pane. */
  viewCenter(): XYPosition
  /** True when a page point is on the pane. */
  containsScreenPoint(point: XYPosition): boolean
  /** Undoes the last user action. */
  undo(): void
  /** Clears the undo and redo steps, for a reset or a new document. */
  clearHistory(): void
  redo(): void
  readonly canUndo: boolean
  readonly canRedo: boolean
  /**
   * Records one step of the history before a change that the app makes (an edit of the data of
   * a node, for example). The user actions of the flow record their own steps.
   */
  recordHistory(): void
  /** Adds nodes and edges, as one step of the history. */
  addNodes(nodes: readonly NodeType[], edges?: readonly EdgeType[]): void
  /** Deletes the selected nodes and edges, as the Delete key does. */
  deleteSelection(): void
  /** Changes the data of a node, as one step of the history. */
  updateNodeData(id: string, data: Partial<NodeType['data']>): void
  copy(): void
  paste(at?: XYPosition): void
  groupSelection(): void
  ungroupSelection(): void
  toggleCollapse(id: string): void
  /** An id from `base` that no node and no edge has. */
  uniqueId(base: string): string
  /**
   * Moves the nodes to the positions of a layout (the result of `layout()` of
   * `@spline-ts/layout`, or any map of positions) in an animation of `duration` ms (default 300;
   * 0 with `prefers-reduced-motion`). One step of the history: undo puts the nodes back. The
   * promise ends with the animation.
   */
  applyLayout(result: LayoutPlacement, options?: { duration?: number }): Promise<void>
}

/** The parts of Flow, with the flow bound: `<flow.Background />`. */
export interface FlowParts<NodeType extends NodeBase = NodeBase> {
  Background: WithBoundArgs<typeof Background, 'flow'>
  Controls: WithBoundArgs<typeof Controls, 'flow'>
  MiniMap: WithBoundArgs<typeof MiniMap<NodeType>, 'flow'>
}

/** What `Flow` yields: the instance API and the parts. */
export type FlowApi<
  NodeType extends NodeBase = NodeBase,
  EdgeType extends EdgeBase = EdgeBase,
> = FlowInstance<NodeType, EdgeType> & FlowParts<NodeType>

export interface FlowSignature<NodeType extends NodeBase, EdgeType extends EdgeBase> {
  Element: HTMLDivElement
  Args: {
    nodes?: readonly NodeType[]
    edges?: readonly EdgeType[]
    /** The node components by node type. They replace the built-in types of the same name. */
    nodeTypes?: NodeTypes<NodeType>
    /** The edge components by edge type. They replace the built-in types of the same name. */
    edgeTypes?: EdgeTypes<EdgeType>
    /** The first viewport. Read once, when the flow mounts. */
    defaultViewport?: Viewport
    /** The point of a node that its position gives. Read once. The default is `[0, 0]`. */
    nodeOrigin?: NodeOrigin
    /** The area that the nodes must stay in. Read once. */
    nodeExtent?: CoordinateExtent
    /** Raise a selected node over the others. Read once. The default is true. */
    elevateNodesOnSelect?: boolean
    /** The smallest zoom. Default 0.1. */
    minZoom?: number
    /** The largest zoom. Default 2. */
    maxZoom?: number
    /** Fit the view to the nodes when they have their sizes, once. */
    fitView?: boolean
    fitViewOptions?: FitViewOptions
    /** A drag on the pane pans. Default true. */
    panOnDrag?: boolean
    /** The wheel zooms. Default true. */
    zoomOnScroll?: boolean
    /** A pinch zooms. Default true. */
    zoomOnPinch?: boolean
    /** A double click zooms in. Default true. */
    zoomOnDoubleClick?: boolean
    /** The user can drag the nodes. Default true. */
    nodesDraggable?: boolean
    /** The user can connect the handles. Default true. */
    nodesConnectable?: boolean
    /** The user can select nodes and edges. Default true. */
    elementsSelectable?: boolean
    /** A drag puts the nodes on the grid of `@snapGrid`. */
    snapToGrid?: boolean
    /** The grid of a drag, in flow units. Default `[15, 15]`. */
    snapGrid?: [number, number]
    /** A drag of one node shows helper lines and snaps to the sides and the centers of the nodes. */
    helperLines?: boolean
    /** A connection snaps to a handle in this distance, in pixels. Default 20. */
    connectionRadius?: number
    /** The accessible name of the pane. Default "Flow". */
    ariaLabel?: string
    /** The changes of the nodes: sizes, positions and selection. The app applies them. */
    onNodesChange?: (changes: NodeChange<NodeType>[]) => void
    /** The changes of the edges: selection. The app applies them. */
    onEdgesChange?: (changes: EdgeChange<EdgeType>[]) => void
    /** A new connection from a drag between two handles. */
    onConnect?: (connection: Connection) => void
    /** A drag of the end of an edge to another handle. */
    onReconnect?: (edge: EdgeType, connection: Connection) => void
    /** Return false to refuse a connection. */
    isValidConnection?: (connection: Connection) => boolean
    /** Called with the viewport after each pan and zoom. */
    onViewportChange?: (viewport: Viewport) => void
    /**
     * The level of detail (WI-7): below this zoom, a canvas draws each node as a box and each
     * edge as a line, and only the pinned nodes stay in the DOM. The default is 0.25 for a flow
     * of 2,000 nodes or more. 0 turns it off.
     */
    lodThreshold?: number
    /** Called for each key press on the pane that the flow does not use. */
    onKeyDown?: (event: KeyboardEvent) => void
    /**
     * A click (or Enter) on an element with `data-spline-action` in a node: a button of a node
     * component with no listener of its own. The built-in `toggle-collapse` of a group node does
     * not come here.
     */
    onAction?: (action: string, nodeId: string | null, event: Event) => void
    /** Called after the Delete key or `deleteSelection` removed nodes and edges. */
    onDelete?: (deleted: { nodes: NodeType[]; edges: EdgeType[] }) => void
    /** The texts of the live region, for a translation (WI-12). */
    texts?: Partial<FlowTexts>
  }
  Blocks: { default: [FlowApi<NodeType, EdgeType>] }
}

const INFINITE_EXTENT: CoordinateExtent = [
  [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
  [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
]

/**
 * A flow: the nodes and the edges of `@nodes` and `@edges`, in a pane with a viewport.
 *
 * Only the nodes and the edges that meet the view of the pane render (the culler of FlowState).
 * The first render has no nodes: a ResizeObserver gives the size of the pane before the first
 * paint, and the nodes in the view render then.
 *
 * The pane has the only listeners (DEC-5): the pane controller for the pointer, the keys and the
 * focus, and d3-zoom (the ported XYPanZoom) for the pan and the zoom.
 */
export default class Flow<
  NodeType extends NodeBase = Node,
  EdgeType extends EdgeBase = Edge,
> extends Component<FlowSignature<NodeType, EdgeType>> {
  /** The state of the flow. The node and edge layers read it. */
  readonly state: FlowState<NodeType, EdgeType>
  /** The instance API. */
  readonly api: FlowInstance<NodeType, EdgeType>
  #yielded: FlowApi<NodeType, EdgeType> | null = null

  #nodes: readonly NodeType[] | undefined
  #edges: readonly EdgeType[] | undefined
  #panZoom: PanZoomInstance | null = null
  #pane: HTMLElement | null = null
  #userSelectionActive = false
  #fitted = false
  /** The editor actions: keys, history, clipboard and groups. */
  readonly editor: FlowEditor<NodeType, EdgeType>

  constructor(owner: Owner, args: FlowSignature<NodeType, EdgeType>['Args']) {
    super(owner, args)
    const options: FlowStateOptions<NodeType> = {}
    if (args.defaultViewport) options.viewport = args.defaultViewport
    if (args.nodeOrigin) options.nodeOrigin = args.nodeOrigin
    if (args.nodeExtent) options.nodeExtent = args.nodeExtent
    if (args.elevateNodesOnSelect !== undefined)
      options.elevateNodesOnSelect = args.elevateNodesOnSelect
    this.state = new FlowState<NodeType, EdgeType>(options)
    this.editor = this.#makeEditor()
    this.api = this.#makeApi()
  }

  get minZoom(): number {
    return this.args.minZoom ?? 0.1
  }

  get maxZoom(): number {
    return this.args.maxZoom ?? 2
  }

  /**
   * Gives the state the nodes and the edges of the arguments. The store changes only for a new
   * array, so a second call with the same arguments does nothing.
   *
   * The template calls it first, as a helper: Glimmer runs it again when `@nodes` or `@edges`
   * changes, and before the elements after it, in the first render and in each update. The sync
   * dirties the tags of the changed nodes, so it must come before each read of a node in the
   * render. The layers get `this.state`, which has no tag: when `@nodes` changes, only the nodes
   * that changed render again (DEC-8).
   */
  sync = (
    nodes: readonly NodeType[] | undefined,
    edges: readonly EdgeType[] | undefined,
    _lodThreshold?: number,
  ): void => {
    this.state.setLod(lodOf(this.args.lodThreshold))
    if (nodes !== this.#nodes) {
      this.#nodes = nodes
      this.state.setNodes(nodes ?? [])
    }
    if (edges !== this.#edges) {
      this.#edges = edges
      this.state.setEdges(edges ?? [])
    }
  }

  /** `empty`, `measuring` (until each node in the view has a size) or `ready`. */
  get status(): 'empty' | 'measuring' | 'ready' {
    if (!this.state.hasNodes) return 'empty'
    if (!this.state.nodesInitialized) return 'measuring'
    return 'ready'
  }

  /** `@fitView`: fits the view once, after the render where the flow is ready. */
  autoFit = modifier((_element: HTMLElement, [status]: ['empty' | 'measuring' | 'ready']) => {
    if (status !== 'ready' || !this.args.fitView || this.#fitted) return
    this.#fitted = true
    // The status gets `ready` in the ResizeObserver callback of the measure. A fit that zooms out
    // renders more nodes, and a node element that comes in that callback has no measure in the
    // same loop: the browser reports a ResizeObserver loop error. So the fit waits for the next
    // frame.
    const token: unknown = paneWaiter.beginAsync()
    requestAnimationFrame(() => {
      const done = () => paneWaiter.endAsync(token)
      if (isDestroying(this)) done()
      else void this.api.fitView(this.args.fitViewOptions).finally(done)
    })
  })

  /** Gives the state the size of the pane, now and on each change. */
  observePane = modifier((pane: HTMLElement) => {
    // Tests wait for the first size: the nodes render after it.
    let token: unknown = paneWaiter.beginAsync()
    const settle = () => {
      if (token === null) return
      paneWaiter.endAsync(token)
      token = null
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) this.state.setPaneSize(entry.contentRect.width, entry.contentRect.height)
      settle()
    })
    observer.observe(pane)
    return () => {
      observer.disconnect()
      settle()
    }
  })

  /** The pan and the zoom (d3-zoom) and the pane controller, on the pane element. */
  interact = modifier((pane: HTMLElement) => {
    this.#pane = pane
    const panZoom = XYPanZoom({
      domNode: pane,
      minZoom: this.minZoom,
      maxZoom: this.maxZoom,
      translateExtent: INFINITE_EXTENT,
      viewport: this.state.peekViewport(),
      onDraggingChange: () => undefined,
      onPanZoom: (_event, viewport) => this.args.onViewportChange?.(viewport),
    })
    this.#panZoom = panZoom
    this.#updatePanZoom()
    const controller = new PaneController(pane, this.#controllerHost())
    return () => {
      controller.destroy()
      panZoom.destroy()
      this.#panZoom = null
      this.#pane = null
    }
  })

  #updatePanZoom(): void {
    this.#panZoom?.update({
      noWheelClassName: 'nowheel',
      noPanClassName: 'spline-nopan',
      preventScrolling: true,
      panOnScroll: false,
      panOnDrag: this.args.panOnDrag ?? true,
      panOnScrollMode: PanOnScrollMode.Free,
      panOnScrollSpeed: 0.5,
      userSelectionActive: this.#userSelectionActive,
      zoomOnPinch: this.args.zoomOnPinch ?? true,
      zoomOnScroll: this.args.zoomOnScroll ?? true,
      zoomOnDoubleClick: this.args.zoomOnDoubleClick ?? true,
      zoomActivationKeyPressed: false,
      lib: 'spline',
      onTransformChange: ([x, y, zoom]) => this.state.setViewport({ x, y, zoom }),
      connectionInProgress: false,
      paneDragThreshold: 0,
    })
  }

  /** The texts of the live region: `@texts`, then the translator, then English. */
  get #texts(): FlowTexts {
    return {
      ...textsWith((message, values) => translate(this, message, values)),
      ...this.args.texts,
    }
  }

  #makeEditor(): FlowEditor<NodeType, EdgeType> {
    const flow = this as Flow<NodeType, EdgeType>
    return new FlowEditor<NodeType, EdgeType>({
      get state() {
        return flow.state
      },
      get nodes() {
        return flow.#nodes ?? []
      },
      get edges() {
        return flow.#edges ?? []
      },
      get texts() {
        return flow.#texts
      },
      get groupLabel() {
        return translate(flow, messages.groupDefaultLabel)
      },
      get editable() {
        return !flow.state.locked && (flow.args.nodesDraggable ?? true)
      },
      get selectable() {
        return !flow.state.locked && (flow.args.elementsSelectable ?? true)
      },
      get gridStep() {
        return flow.args.snapGrid ?? [10, 10]
      },
      emitNodes: changes => flow.args.onNodesChange?.(changes),
      emitEdges: changes => flow.args.onEdgesChange?.(changes),
      focusNode: id => flow.#focusNodeWhenMounted(id),
      focusPane: () => flow.#pane?.focus({ preventScroll: true }),
      onDelete: deleted => flow.args.onDelete?.(deleted),
    })
  }

  /**
   * Puts the focus on the node `id`. The node is the active node, so the culler pins it: it
   * mounts in the next render, and gets the focus then. The view moves to show it.
   */
  #focusNodeWhenMounted(id: string): void {
    this.#showNode(id)
    const tryFocus = (tries: number) => {
      const element = this.#pane?.querySelector<HTMLElement>(
        `.spline-nodes > [data-id="${CSS.escape(id)}"]`,
      )
      if (element) element.focus({ preventScroll: true })
      else if (tries > 0) requestAnimationFrame(() => tryFocus(tries - 1))
    }
    tryFocus(10)
  }

  /** Moves the view to the node `id` when a part of the node is out of the pane. */
  #showNode(id: string): void {
    const box = this.state.nodeBox(id)
    const pane = this.state.paneSize
    if (!box || !pane) return
    const { x, y, zoom } = this.state.peekViewport()
    const left = box.x * zoom + x
    const top = box.y * zoom + y
    const outside =
      left < 0 ||
      top < 0 ||
      left + box.width * zoom > pane.width ||
      top + box.height * zoom > pane.height
    if (outside) void this.api.setCenter(box.x + box.width / 2, box.y + box.height / 2)
  }

  /** The layout animation: transforms in each frame, one commit at the end (as a drag). */
  async #animateLayout(result: LayoutPlacement, duration: number): Promise<void> {
    const { state } = this
    const lookup = state.store.nodeLookup
    const moving = [...lookup.values()].filter(({ id, position }) => {
      const next = result.positions.get(id)
      return next && (next.x !== position.x || next.y !== position.y)
    })
    const moves = movesTo(lookup, absoluteTargets(lookup, result.positions))
    const time = reducedMotion() ? 0 : duration
    if (time > 0 && moving.length > 0) {
      await this.#runFrames(time, t => this.#showLive(positionsAt(moves, t)))
      // The flow went away during the animation: the app gets no change from it.
      if (isDestroying(this)) return
      state.clearLivePositions()
    }
    const changes = [
      ...moving.map(({ id }) => ({
        type: 'position' as const,
        id,
        position: result.positions.get(id)!,
      })),
      ...this.#sizeChanges(result.sizes ?? []),
    ]
    if (changes.length === 0) return
    this.editor.record()
    this.args.onNodesChange?.(changes)
  }

  /** The changes for the new sizes of the nodes of the flow. */
  #sizeChanges(sizes: Iterable<readonly [string, Dimensions]>): NodeChange<NodeType>[] {
    const changes: NodeChange<NodeType>[] = []
    for (const [id, dimensions] of sizes) {
      if (this.state.store.nodeLookup.has(id))
        changes.push({ type: 'dimensions', id, dimensions, setAttributes: true })
    }
    return changes
  }

  /** Calls `draw` in each frame for `time` milliseconds, with the part of the time from 0 to 1. */
  #runFrames(time: number, draw: (t: number) => void): Promise<void> {
    return new Promise(resolve => {
      const begin = performance.now()
      const frame = (now: number) => {
        if (isDestroying(this)) return resolve()
        const t = Math.min(1, (now - begin) / time)
        draw(t)
        if (t < 1) requestAnimationFrame(frame)
        else resolve()
      }
      requestAnimationFrame(frame)
    })
  }

  /** Shows the nodes at `positions`, with no change of the store. */
  #showLive(positions: ReadonlyMap<string, XYPosition>): void {
    const layer = this.#pane?.querySelector('.spline-nodes')
    for (const [id, { x, y }] of positions) {
      const element = layer?.querySelector<HTMLElement>(`:scope > [data-id="${CSS.escape(id)}"]`)
      if (element) element.style.transform = `translate(${x}px,${y}px)`
    }
    this.state.setLivePositions(positions)
  }

  #controllerHost(): PaneControllerHost<NodeType, EdgeType> {
    // The getters read the arguments of Flow on each gesture, so a change applies at once.
    const flow = this as Flow<NodeType, EdgeType>
    // The changes of the gesture that ends. The state gets them with the next render.
    let lastChanges: readonly NodeChange<NodeType>[] = []
    return {
      get state() {
        return flow.state
      },
      // The lock of Controls turns off the three.
      get nodesDraggable() {
        return (flow.args.nodesDraggable ?? true) && !flow.state.locked
      },
      get nodesConnectable() {
        return (flow.args.nodesConnectable ?? true) && !flow.state.locked
      },
      get elementsSelectable() {
        return (flow.args.elementsSelectable ?? true) && !flow.state.locked
      },
      get snapGrid() {
        return flow.args.snapToGrid ? (flow.args.snapGrid ?? [15, 15]) : null
      },
      get helperLines() {
        return flow.args.helperLines ?? false
      },
      get connectionRadius() {
        return flow.args.connectionRadius ?? 20
      },
      onNodesChange: changes => {
        lastChanges = changes
        flow.args.onNodesChange?.(changes)
      },
      onEdgesChange: changes => flow.args.onEdgesChange?.(changes),
      onConnect: connection => flow.args.onConnect?.(connection),
      onReconnect: (edge, connection) => flow.args.onReconnect?.(edge, connection),
      isValidConnection: connection => flow.args.isValidConnection?.(connection) ?? true,
      pausePan: paused => {
        flow.#userSelectionActive = paused
        flow.#updatePanZoom()
        if (!paused) flow.#panZoom?.syncViewport(flow.state.peekViewport())
      },
      onKeyDown: event => {
        if (!flow.editor.keyDown(event)) flow.args.onKeyDown?.(event)
      },
      record: () => flow.editor.record(),
      onAction: (action, nodeId, event) => {
        if (action === 'toggle-collapse' && nodeId) flow.editor.toggleCollapse(nodeId)
        else flow.args.onAction?.(action, nodeId, event)
      },
      announce: (kind, ids) => {
        const message = flow.#messageOf(kind, ids, lastChanges)
        if (message !== null) flow.state.announce(message)
      },
    }
  }

  /** The text of the live region for a gesture that gave `changes` for the nodes `ids`, or null. */
  #messageOf(
    kind: 'moved' | 'connected' | 'resized',
    ids: readonly string[],
    changes: readonly NodeChange<NodeType>[],
  ): string | null {
    const texts = this.#texts
    const label = (id: string) => this.editor.label(id)
    const [first, second] = ids
    if (kind === 'moved' && ids.length > 1) return texts.moveMany(ids.length)
    if (!first) return null
    if (kind === 'connected') return second ? texts.connected(label(first), label(second)) : null
    const type = kind === 'moved' ? 'position' : 'dimensions'
    const change = changes.find(each => each.id === first && each.type === type)
    if (change?.type === 'position' && change.position)
      return texts.moved(label(first), change.position)
    if (change?.type !== 'dimensions' || !change.dimensions) return null
    return texts.resized(label(first), change.dimensions.width, change.dimensions.height)
  }

  /**
   * The object that Flow yields: the instance API, with the parts bound to it. The template
   * curries the parts; the first call puts them on the API object, so the yield is always the
   * same object.
   */
  withParts = (
    Background: FlowParts<NodeType>['Background'],
    Controls: FlowParts<NodeType>['Controls'],
    MiniMap: FlowParts<NodeType>['MiniMap'],
  ): FlowApi<NodeType, EdgeType> => {
    this.#yielded ??= Object.assign(this.api, { Background, Controls, MiniMap })
    return this.#yielded
  }

  #makeApi(): FlowInstance<NodeType, EdgeType> {
    const state = this.state
    const flow = this as Flow<NodeType, EdgeType>
    const move = async (viewport: Viewport, duration = 0) => {
      if (flow.#panZoom) await flow.#panZoom.setViewport(viewport, { duration })
      else state.setViewport(viewport)
    }
    const paneOrigin = () => {
      const pane = flow.#pane
      if (!pane) return { x: 0, y: 0, scale: 1 }
      const box = pane.getBoundingClientRect()
      return {
        x: box.left,
        y: box.top,
        scale: pane.offsetWidth > 0 ? box.width / pane.offsetWidth : 1,
      }
    }
    return {
      state,
      get minZoom() {
        return flow.minZoom
      },
      get maxZoom() {
        return flow.maxZoom
      },
      fitView: async (options = {}) => {
        const pane = state.paneSize
        if (!pane) return
        const bounds = boundsOf(state, options.nodes ?? [...state.store.nodeLookup.keys()])
        if (!bounds) return
        const viewport = getViewportForBounds(
          bounds,
          pane.width,
          pane.height,
          options.minZoom ?? flow.minZoom,
          options.maxZoom ?? flow.maxZoom,
          options.padding ?? '5%',
        )
        await move(viewport, options.duration)
      },
      zoomIn: async options => {
        await flow.#panZoom?.scaleBy(1.2, { duration: options?.duration ?? 0 })
      },
      zoomOut: async options => {
        await flow.#panZoom?.scaleBy(1 / 1.2, { duration: options?.duration ?? 0 })
      },
      zoomTo: async (zoom, options) => {
        await flow.#panZoom?.scaleTo(zoom, { duration: options?.duration ?? 0 })
      },
      setViewport: (viewport, options) => move(viewport, options?.duration),
      getViewport: () => state.viewport,
      screenToFlowPosition: point => {
        const origin = paneOrigin()
        const { x, y, zoom } = state.viewport
        return {
          x: ((point.x - origin.x) / origin.scale - x) / zoom,
          y: ((point.y - origin.y) / origin.scale - y) / zoom,
        }
      },
      flowToScreenPosition: point => {
        const origin = paneOrigin()
        const { x, y, zoom } = state.viewport
        return {
          x: origin.x + (point.x * zoom + x) * origin.scale,
          y: origin.y + (point.y * zoom + y) * origin.scale,
        }
      },
      getNode: id => state.store.nodeLookup.get(id)?.internals.userNode,
      getEdge: id => state.edgeLookup.get(id),
      toObject: () => ({
        nodes: [...state.store.nodeLookup.values()].map(node => ({
          ...node.internals.userNode,
          position: { ...node.position },
        })),
        edges: [...state.edgeLookup.values()].map(edge => ({ ...edge })),
        viewport: { ...state.viewport },
      }),
      setCenter: async (x, y, options) => {
        const pane = state.paneSize
        if (!pane) return
        const zoom = options?.zoom ?? state.peekViewport().zoom
        await move(
          { x: pane.width / 2 - x * zoom, y: pane.height / 2 - y * zoom, zoom },
          options?.duration,
        )
      },
      viewCenter: () => {
        const pane = state.paneSize ?? { width: 0, height: 0 }
        const { x, y, zoom } = state.peekViewport()
        return { x: (pane.width / 2 - x) / zoom, y: (pane.height / 2 - y) / zoom }
      },
      containsScreenPoint: point => {
        const box = flow.#pane?.getBoundingClientRect()
        return (
          !!box &&
          point.x >= box.left &&
          point.x <= box.right &&
          point.y >= box.top &&
          point.y <= box.bottom
        )
      },
      undo: () => flow.editor.undo(),
      clearHistory: () => {
        state.history.clear()
        state.historyChanged()
      },
      redo: () => flow.editor.redo(),
      get canUndo() {
        return state.canUndo
      },
      get canRedo() {
        return state.canRedo
      },
      recordHistory: () => flow.editor.record(),
      addNodes: (nodes, edges) => flow.editor.add(nodes, edges),
      deleteSelection: () => flow.editor.deleteSelection(),
      updateNodeData: (id, data) => flow.editor.updateData(id, data),
      copy: () => void flow.editor.copy(),
      paste: at => flow.editor.paste(at),
      groupSelection: () => flow.editor.groupSelection(),
      ungroupSelection: () => flow.editor.ungroupSelection(),
      toggleCollapse: id => flow.editor.toggleCollapse(id),
      uniqueId: base => flow.editor.uniqueId(base),
      // A test waiter: `settled()` waits for the end of the animation.
      applyLayout: (result, options) =>
        waitForPromise(flow.#animateLayout(result, options?.duration ?? 300)),
    }
  }

  get viewportStyle(): SafeString {
    const { x, y, zoom } = this.state.viewport
    return htmlSafe(`transform:translate(${x}px,${y}px) scale(${zoom})`)
  }

  <template>
    {{this.sync @nodes @edges @lodThreshold}}
    <div class='spline' data-state={{this.status}} data-test-spline-flow ...attributes>
      <div
        class='spline-pane'
        role='application'
        aria-roledescription={{t messages.flowRole}}
        aria-label={{if @ariaLabel @ariaLabel (t messages.flowLabel)}}
        tabindex={{if this.state.hasNodes '-1' '0'}}
        data-test-spline-pane
        {{this.observePane}}
        {{this.interact}}
        {{this.autoFit this.status}}
      >
        <LodLayer @flow={{this.state}} />
        <div class='spline-viewport' style={{this.viewportStyle}} data-test-spline-viewport>
          <EdgeLayer @flow={{this.state}} @edgeTypes={{@edgeTypes}} />
          <NodeLayer
            @flow={{this.state}}
            @nodeTypes={{@nodeTypes}}
            @onNodesChange={{@onNodesChange}}
          />
          <FlowOverlays @flow={{this.state}} />
        </div>
        <FlowOverlays @flow={{this.state}} @pane={{true}} />
      </div>
      <div
        class='spline-sr-only'
        role='status'
        aria-live='polite'
        data-test-spline-live
      >{{this.state.liveMessage}}</div>
      {{yield
        (this.withParts
          (component Background flow=this.api)
          (component Controls flow=this.api)
          (component MiniMap flow=this.api)
        )
      }}
    </div>
  </template>
}
