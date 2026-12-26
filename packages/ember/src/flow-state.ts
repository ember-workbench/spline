// The reactive state of a Flow. The NodeStore of @spline-ts/core holds the nodes. FlowState adds
// one raw Glimmer tag for each node id and each edge id (DEC-8, Lattice ADR 0001): a template
// that reads a node consumes the tag of that node, and a change dirties only the tags of the
// nodes that changed. So a node component renders again only when its own node changes.
//
// The node and edge ids are the ids that the culler keeps: the nodes and the edges that meet the
// view of the pane. FlowState culls again when the nodes, the edges, the viewport, the size of
// the pane or a measured size changes, and it dirties a list tag only when its list changed.
import { consumeTag, createTag, dirtyTag } from '@glimmer/validator'
import {
  FlowHistory,
  NodeStore,
  collapsedAncestors,
  ShapeCache,
  cullEdges,
  cullNodes,
  hasHandles,
  nodeHasDimensions,
  viewRect,
  type DimensionChange,
  type EdgeBase,
  type InternalNodeBase,
  type NodeBase,
  type NodeMeasurement,
  type NodeStoreOptions,
  type Position,
  type Rect,
  type Viewport,
  type XYPosition,
} from '@spline-ts/core'

type Tag = ReturnType<typeof createTag>

/** One Glimmer tag for each key. A read consumes the tag of its key; a change dirties it. */
class TagMap {
  #tags = new Map<string, Tag>()

  consume(key: string): void {
    let tag = this.#tags.get(key)
    if (!tag) this.#tags.set(key, (tag = createTag()))
    consumeTag(tag)
  }

  dirty(key: string): void {
    const tag = this.#tags.get(key)
    if (tag) dirtyTag(tag)
  }

  delete(key: string): void {
    this.dirty(key)
    this.#tags.delete(key)
  }
}

/** The connection line of a connection in progress, in flow units. */
export interface ConnectionLine {
  from: XYPosition
  fromPosition: Position
  to: XYPosition
  toPosition: Position
  /** True over a valid handle, false over a refused handle, null over no handle. */
  valid: boolean | null
}

/** The helper lines of a drag, in flow units. */
export interface HelperLineState {
  vertical?: number
  horizontal?: number
}

/** True when the two lists have the same items in the same order. */
const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i])

/** The level of detail: the canvas layer draws below `threshold`, with `minNodes` or more. */
interface Lod {
  threshold: number
  minNodes: number
}

const sameLod = (a: Lod | null, b: Lod | null) =>
  a === b || (a?.threshold === b?.threshold && a?.minNodes === b?.minNodes)

export type FlowStateOptions<NodeType extends NodeBase = NodeBase> = Omit<
  NodeStoreOptions<NodeType>,
  'keepMeasured'
> & {
  /** The first viewport. The default is `{ x: 0, y: 0, zoom: 1 }`. */
  viewport?: Viewport
}

export class FlowState<NodeType extends NodeBase = NodeBase, EdgeType extends EdgeBase = EdgeBase> {
  /** The nodes. A node keeps its measured size when the app gives it again with no size. */
  readonly store: NodeStore<NodeType>

  #nodeTags = new TagMap()
  /** A measure dirties the size tag of a node, and its node tag only when it moved the node. */
  #sizeTags = new TagMap()
  #edgeTags = new TagMap()
  #nodeList = createTag()
  #edgeList = createTag()
  #viewportTag = createTag()
  #initializedTag = createTag()
  #hasNodesTag = createTag()
  #shapesTag = createTag()
  #engagedTags = new TagMap()
  #liveTags = new TagMap()
  #connectionTag = createTag()
  #helperTag = createTag()
  #selectionTag = createTag()
  #lockedTag = createTag()
  #paneTag = createTag()
  #allNodesTag = createTag()
  #locked = false
  /** The ids of all the nodes, in the order of the store: the minimap reads them. */
  #allNodeIds: readonly string[] = []
  #hovered: string | null = null
  #focused: string | null = null
  /** The positions of the nodes of a drag, in flow units: the edges read them in each frame. */
  #live = new Map<string, XYPosition>()
  #connection: ConnectionLine | null = null
  #helperLines: HelperLineState | null = null
  #selectionRect: Rect | null = null
  /** The level of detail (WI-7): below `threshold`, the canvas layer draws the nodes. */
  #lod: Lod | null = null
  #lodActive = false
  #lodTag = createTag()
  /** Dirtied on each change of the nodes, the edges or a drag: the canvas layer packs again. */
  #versionTag = createTag()
  #activeTag = createTag()
  #liveTag = createTag()
  #historyTag = createTag()
  /** The node in the tab order (the roving tabindex), or null for the first node. */
  #active: string | null = null
  #liveMessage = ''
  /** For each node in a collapsed group, the outermost collapsed group around it. */
  #collapsed = new Map<string, string>()
  /** The last pointer position over the pane, in flow units. */
  pointer: XYPosition | null = null
  /** The undo history of the user actions (WI-10). */
  readonly history = new FlowHistory<NodeType, EdgeType>()

  /** The ids that the culler keeps. */
  #nodeIds: readonly string[] = []
  #edgeIds: readonly string[] = []
  /** The edges that are not hidden, in order. */
  #shownEdges: EdgeType[] = []
  #edges = new Map<string, EdgeType>()
  #shapes = new ShapeCache()
  #viewport: Viewport
  /** The size of the pane in pixels. The culler keeps no node until it is known. */
  #pane: { width: number; height: number } | null = null
  #initialized = false
  #hasNodes = false

  constructor({ viewport, ...options }: FlowStateOptions<NodeType> = {}) {
    this.store = new NodeStore<NodeType>({ ...options, keepMeasured: true })
    this.#viewport = viewport ?? { x: 0, y: 0, zoom: 1 }
  }

  // --- Nodes -------------------------------------------------------------------------------

  /** Sets the node list. Only the tags of the changed nodes change. */
  setNodes(nodes: readonly NodeType[]): void {
    this.#bump()
    this.#dirtyNodes(this.store.setNodes(nodes))
    this.#setCollapsed(collapsedAncestors(nodes))
    if (this.#active !== null && !this.store.nodeLookup.has(this.#active)) this.setActive(null)
    const hasNodes = this.store.nodeLookup.size > 0
    if (hasNodes !== this.#hasNodes) {
      this.#hasNodes = hasNodes
      dirtyTag(this.#hasNodesTag)
    }
    this.#cull()
  }

  /** Dirties the tags of the nodes that changed, and of the list of all ids when it changed. */
  #dirtyNodes(updated: ReadonlySet<string>): void {
    const lookup = this.store.nodeLookup
    const ids = [...lookup.keys()]
    if (!sameOrder(ids, this.#allNodeIds)) {
      this.#allNodeIds = ids
      dirtyTag(this.#allNodesTag)
    }
    for (const id of updated) {
      if (lookup.has(id)) {
        this.#nodeTags.dirty(id)
        this.#sizeTags.dirty(id)
        this.#engagedTags.dirty(id)
      } else {
        this.#nodeTags.delete(id)
        this.#sizeTags.delete(id)
      }
    }
  }

  /** Sets the collapsed groups, and dirties the nodes that got another one, and each edge. */
  #setCollapsed(collapsed: Map<string, string>): void {
    const old = this.#collapsed
    if (collapsed.size === 0 && old.size === 0) return
    for (const id of new Set([...collapsed.keys(), ...old.keys()]))
      if (collapsed.get(id) !== old.get(id)) this.#nodeTags.dirty(id)
    for (const id of this.#edges.keys()) this.#edgeTags.dirty(id)
    this.#collapsed = collapsed
  }

  /**
   * The ids of the nodes that meet the view, in order: the nodes to render. A reader runs again
   * when the list changes.
   */
  nodeIds(): readonly string[] {
    consumeTag(this.#nodeList)
    return this.#nodeIds
  }

  /**
   * The ids of all the nodes, in the order of the store, in the view or out of it. A reader runs
   * again only when an id comes or goes, or the order changes. The minimap reads them.
   */
  allNodeIds(): readonly string[] {
    consumeTag(this.#allNodesTag)
    return this.#allNodeIds
  }

  /**
   * The internal node of `id`. A reader runs again when the app changes this node, or when a
   * measure moves it. A measure that changes only the size and the handles does not run it again:
   * read them with `nodeSize` or `edgeNode`. So a node does not render again after its measure.
   */
  node(id: string): InternalNodeBase<NodeType> | undefined {
    this.#nodeTags.consume(id)
    return this.store.nodeLookup.get(id)
  }

  /** The measured size of the node `id`. A reader runs again when it changes. */
  nodeSize(id: string): { width?: number; height?: number } | undefined {
    this.#sizeTags.consume(id)
    return this.store.nodeLookup.get(id)?.measured
  }

  /**
   * The node of `id` for an edge. A node that is not measured (out of the view) has the size and
   * the handles of a measured node of its type, when there is one. A reader runs again when this
   * node changes, and when the shapes change.
   */
  edgeNode(id: string): InternalNodeBase<NodeType> | undefined {
    const node = this.node(this.#collapsed.get(id) ?? id)
    this.#sizeTags.consume(id)
    this.#liveTags.consume(id)
    if (!node) return node
    let resolved = node
    if (!hasHandles(node)) {
      consumeTag(this.#shapesTag)
      resolved = this.#shapes.resolve(node) as InternalNodeBase<NodeType>
    }
    const live = this.#live.get(id)
    if (!live) return resolved
    return { ...resolved, internals: { ...resolved.internals, positionAbsolute: live } }
  }

  // --- Interaction -------------------------------------------------------------------------

  /**
   * True when the node `id` is engaged: under the pointer, with focus, or selected. Only an
   * engaged node mounts its interactive parts. A reader runs again when it changes.
   */
  isEngaged(id: string): boolean {
    this.#engagedTags.consume(id)
    if (this.#hovered === id || this.#focused === id) return true
    return this.store.nodeLookup.get(id)?.selected ?? false
  }

  /** The node under the pointer, or null. */
  get hovered(): string | null {
    return this.#hovered
  }

  /** Sets the node under the pointer. */
  setHovered(id: string | null): void {
    if (id === this.#hovered) return
    const old = this.#hovered
    this.#hovered = id
    if (old) this.#engagedTags.dirty(old)
    if (id) this.#engagedTags.dirty(id)
  }

  /**
   * The node in the tab order: the last node with focus, or the first node. A reader runs again
   * when it changes.
   */
  get activeId(): string | null {
    consumeTag(this.#activeTag)
    if (this.#active !== null) return this.#active
    for (const id of this.store.nodeLookup.keys()) if (!this.isCollapsedChild(id)) return id
    return null
  }

  setActive(id: string | null): void {
    if (id === this.#active) return
    this.#active = id
    dirtyTag(this.#activeTag)
    this.#cull()
  }

  /** The group that hides the node `id` (collapsed), or undefined. */
  collapsedGroupOf(id: string): string | undefined {
    return this.#collapsed.get(id)
  }

  isCollapsedChild(id: string): boolean {
    return this.#collapsed.has(id)
  }

  /** The text of the live region (WI-12). A reader runs again when it changes. */
  get liveMessage(): string {
    consumeTag(this.#liveTag)
    return this.#liveMessage
  }

  /** Tells `message` to a screen reader through the live region. */
  announce(message: string): void {
    this.#liveMessage = message
    dirtyTag(this.#liveTag)
  }

  /** True when undo has a step. A reader runs again after each record, undo and redo. */
  get canUndo(): boolean {
    consumeTag(this.#historyTag)
    return this.history.canUndo
  }

  get canRedo(): boolean {
    consumeTag(this.#historyTag)
    return this.history.canRedo
  }

  /** Tells the readers of `canUndo` and `canRedo` that the history changed. */
  historyChanged(): void {
    dirtyTag(this.#historyTag)
  }

  /** The node with focus, or null. */
  get focused(): string | null {
    return this.#focused
  }

  /** Sets the node with focus. The culler keeps it (a pinned node). */
  setFocused(id: string | null): void {
    if (id === this.#focused) return
    const old = this.#focused
    this.#focused = id
    if (old) this.#engagedTags.dirty(old)
    if (id) this.#engagedTags.dirty(id)
    this.#cull()
  }

  /**
   * Sets the positions of the nodes of a drag (absolute, in flow units). The edges of these nodes
   * read them, and render again; the node components do not. The store does not change.
   */
  setLivePositions(positions: ReadonlyMap<string, XYPosition>): void {
    if (this.#lodActive) this.#bump()
    for (const [id, position] of positions) {
      this.#live.set(id, position)
      this.#liveTags.dirty(id)
    }
  }

  /** The sizes of the nodes of a resize: the node layer reads them when it renders a node. */
  #liveSizes = new Map<string, { width: number; height: number }>()

  setLiveSize(id: string, size: { width: number; height: number } | null): void {
    if (size) this.#liveSizes.set(id, size)
    else this.#liveSizes.delete(id)
  }

  /**
   * The position and the size of a node in a gesture, with no read of a tag: when the app renders
   * a node again during a drag or a resize, the node keeps the box of the gesture.
   */
  peekLive(id: string): { position?: XYPosition; size?: { width: number; height: number } } | null {
    const position = this.#live.get(id)
    const size = this.#liveSizes.get(id)
    return position || size ? { position, size } : null
  }

  /** Clears the positions of a drag. */
  clearLivePositions(): void {
    for (const id of this.#live.keys()) this.#liveTags.dirty(id)
    const had = this.#live.size > 0
    this.#live.clear()
    if (had) this.#cull()
  }

  /** The ids of the nodes of the drag in progress. */
  get liveIds(): ReadonlySet<string> {
    return new Set(this.#live.keys())
  }

  /** The connection line of a connection in progress, or null. */
  get connection(): ConnectionLine | null {
    consumeTag(this.#connectionTag)
    return this.#connection
  }

  setConnection(connection: ConnectionLine | null): void {
    if (connection === null && this.#connection === null) return
    this.#connection = connection
    dirtyTag(this.#connectionTag)
  }

  /** The helper lines of a drag, or null. */
  get helperLines(): HelperLineState | null {
    consumeTag(this.#helperTag)
    return this.#helperLines
  }

  setHelperLines(lines: HelperLineState | null): void {
    const old = this.#helperLines
    if (old === lines) return
    if (old && lines && old.vertical === lines.vertical && old.horizontal === lines.horizontal)
      return
    this.#helperLines = lines
    dirtyTag(this.#helperTag)
  }

  /** The selection box in pixels of the pane, or null. */
  get selectionRect(): Rect | null {
    consumeTag(this.#selectionTag)
    return this.#selectionRect
  }

  setSelectionRect(rect: Rect | null): void {
    if (rect === null && this.#selectionRect === null) return
    this.#selectionRect = rect
    dirtyTag(this.#selectionTag)
  }

  /**
   * True when the lock of Controls is on: the user cannot drag, connect or select. A reader runs
   * again when it changes.
   */
  get locked(): boolean {
    consumeTag(this.#lockedTag)
    return this.#locked
  }

  setLocked(locked: boolean): void {
    if (locked === this.#locked) return
    this.#locked = locked
    dirtyTag(this.#lockedTag)
  }

  /** The width and the height of a node in flow units: measured, given, or of its shape. */
  nodeBox(id: string): Rect | null {
    const node = this.store.nodeLookup.get(id)
    if (!node) return null
    const { x, y } = this.#live.get(id) ?? node.internals.positionAbsolute
    return { x, y, width: this.#shapes.width(node), height: this.#shapes.height(node) }
  }

  /** The edges, by id. */
  get edgeLookup(): Map<string, EdgeType> {
    return this.#edges
  }

  /** The size of the pane in pixels, or null before the first measure. A reader runs again when it changes. */
  get paneSize(): { width: number; height: number } | null {
    consumeTag(this.#paneTag)
    return this.#pane
  }

  /** True when the flow has nodes, in the view or out of it. */
  get hasNodes(): boolean {
    consumeTag(this.#hasNodesTag)
    return this.#hasNodes
  }

  /** True when the pane has a size, and each node in the view has a size. */
  get nodesInitialized(): boolean {
    consumeTag(this.#initializedTag)
    return this.#initialized
  }

  /**
   * Measures node elements. `scale` is the page pixels of one flow unit: the zoom, times the
   * scale of the page around the flow (a CSS transform). The node layer gives it; the default is
   * the zoom. Returns the dimension changes, for `onNodesChange`.
   */
  measure(entries: Iterable<NodeMeasurement>, scale?: number): DimensionChange[] {
    const { changes, updated, moved } = this.store.measure(entries, scale ?? this.#viewport.zoom)
    if (updated.size > 0 || moved.size > 0) this.#bump()
    for (const id of moved) this.#nodeTags.dirty(id)
    for (const id of updated) this.#sizeTags.dirty(id)
    if (this.#learn(updated)) dirtyTag(this.#shapesTag)
    this.#cull()
    return changes
  }

  /** Keeps the shapes of measured nodes. Returns true when a shape is new. */
  #learn(ids: Iterable<string>): boolean {
    let learned = false
    for (const id of ids) {
      const node = this.store.nodeLookup.get(id)
      if (node && this.#shapes.learn(node)) learned = true
    }
    return learned
  }

  /** Sets the size of the pane in pixels, and culls again. */
  setPaneSize(width: number, height: number): void {
    if (this.#pane && this.#pane.width === width && this.#pane.height === height) return
    this.#pane = { width, height }
    dirtyTag(this.#paneTag)
    this.#cull()
  }

  /**
   * Culls the nodes and the edges, and dirties a list tag only when its list changed. A loop
   * over the nodes and one over the edges.
   */
  #cull(): void {
    const view = this.#pane && viewRect(this.#viewport, this.#pane.width, this.#pane.height)
    this.#updateLod()
    const nodeIds = view ? this.#nodesIn(view) : []
    if (!sameOrder(nodeIds, this.#nodeIds)) {
      this.#nodeIds = nodeIds
      dirtyTag(this.#nodeList)
    }
    const edgeIds = view ? this.#edgesIn(view) : []
    if (!sameOrder(edgeIds, this.#edgeIds)) {
      this.#edgeIds = edgeIds
      dirtyTag(this.#edgeList)
    }
    const initialized = view !== null && this.#haveSizes(nodeIds)
    if (initialized !== this.#initialized) {
      this.#initialized = initialized
      dirtyTag(this.#initializedTag)
    }
  }

  /** Turns the canvas layer on or off, for the zoom and the number of nodes. */
  #updateLod(): void {
    const lod = this.#lod
    const active =
      lod !== null &&
      this.#viewport.zoom < lod.threshold &&
      this.store.nodeLookup.size >= lod.minNodes
    if (active === this.#lodActive) return
    this.#lodActive = active
    dirtyTag(this.#lodTag)
  }

  /** The nodes to render: the nodes in the view, or only the pinned nodes over the canvas layer. */
  #nodesIn(view: Rect): string[] {
    const lookup = this.store.nodeLookup
    const pinned = new Set(this.#live.keys())
    if (this.#focused) pinned.add(this.#focused)
    if (this.#active !== null) pinned.add(this.#active)
    const ids = this.#lodActive
      ? [...lookup.values()]
          .filter(node => node.selected || node.dragging || pinned.has(node.id))
          .map(node => node.id)
      : cullNodes(lookup, view, this.#shapes, pinned)
    return this.#collapsed.size > 0 ? ids.filter(id => !this.#collapsed.has(id)) : ids
  }

  /** The edges to render: the canvas layer draws all the edges itself. */
  #edgesIn(view: Rect): string[] {
    if (this.#lodActive) return []
    return cullEdges(this.#visibleEdges(), this.store.nodeLookup, view, this.#shapes)
  }

  /** True when the flow has nodes, and each node of `ids` has a size. */
  #haveSizes(ids: readonly string[]): boolean {
    const lookup = this.store.nodeLookup
    if (lookup.size === 0) return false
    return ids.every(id => {
      const node = lookup.get(id)
      return node !== undefined && nodeHasDimensions(node)
    })
  }

  /**
   * The edges to cull: with a collapsed group, an edge to a hidden node goes to the group, and an
   * edge inside one collapsed group is not shown.
   */
  #visibleEdges(): EdgeBase[] {
    if (this.#collapsed.size === 0) return this.#shownEdges
    return this.#shownEdges.flatMap(edge => {
      const source = this.#endOf(edge.source)
      const target = this.#endOf(edge.target)
      if (source === target) return []
      const same = source === edge.source && target === edge.target
      return [same ? edge : { ...edge, source, target }]
    })
  }

  /** The node at an end of an edge: the collapsed group around the node, or the node. */
  #endOf(id: string): string {
    return this.#collapsed.get(id) ?? id
  }

  /**
   * Turns the level of detail on: below the zoom `threshold`, with `minNodes` nodes or more, the
   * canvas layer draws the nodes and the edges, and the node layer keeps only the pinned nodes.
   * Null turns it off.
   */
  setLod(lod: Lod | null): void {
    if (sameLod(this.#lod, lod)) return
    this.#lod = lod
    this.#cull()
  }

  /** True when the canvas layer draws the flow (below the threshold). */
  get lodActive(): boolean {
    consumeTag(this.#lodTag)
    return this.#lodActive
  }

  #versionCount = 0

  #bump(): void {
    this.#versionCount++
    dirtyTag(this.#versionTag)
  }

  /** A number that changes with each change of the nodes, the edges or the live positions. */
  get version(): number {
    consumeTag(this.#versionTag)
    return this.#versionCount
  }

  /** The edges that are not hidden, with the ends of collapsed groups. */
  visibleEdges(): EdgeBase[] {
    return this.#visibleEdges()
  }

  // --- Edges -------------------------------------------------------------------------------

  /** Sets the edge list. Only the tags of the changed edges change. */
  setEdges(edges: readonly EdgeType[]): void {
    const seen = new Set<string>()
    for (const edge of edges) {
      seen.add(edge.id)
      if (this.#edges.get(edge.id) === edge) continue
      this.#edges.set(edge.id, edge)
      this.#edgeTags.dirty(edge.id)
    }
    if (seen.size < this.#edges.size) this.#dropEdges(seen)
    this.#shownEdges = edges.filter(edge => !edge.hidden)
    this.#bump()
    this.#cull()
  }

  /** Deletes the edges that are not in `kept`. */
  #dropEdges(kept: ReadonlySet<string>): void {
    for (const id of this.#edges.keys()) {
      if (kept.has(id)) continue
      this.#edges.delete(id)
      this.#edgeTags.delete(id)
    }
  }

  /**
   * The ids of the edges that meet the view, in order: the edges to render. A reader runs again
   * when the list changes.
   */
  edgeIds(): readonly string[] {
    consumeTag(this.#edgeList)
    return this.#edgeIds
  }

  /** The edge of `id`. A reader runs again when this edge changes. */
  edge(id: string): EdgeType | undefined {
    this.#edgeTags.consume(id)
    return this.#edges.get(id)
  }

  // --- Viewport ----------------------------------------------------------------------------

  /** The viewport: the pan (x, y) and the zoom. */
  get viewport(): Viewport {
    consumeTag(this.#viewportTag)
    return this.#viewport
  }

  /** The viewport, with no read of its tag: for code that must not run again on a pan. */
  peekViewport(): Viewport {
    return this.#viewport
  }

  setViewport(viewport: Viewport): void {
    const { x, y, zoom } = this.#viewport
    if (viewport.x === x && viewport.y === y && viewport.zoom === zoom) return
    this.#viewport = viewport
    dirtyTag(this.#viewportTag)
    this.#cull()
  }
}
