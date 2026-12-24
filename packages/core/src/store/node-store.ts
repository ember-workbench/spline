// Spline file (not ported). The NodeStore replaces upstream `adoptUserNodes` (WI-3).
//
// Upstream calls `adoptUserNodes` with the full node list for each change, and it clears and
// builds the node lookup and the parent lookup again. In a drag, that is one loop over all the
// nodes in each frame. The NodeStore keeps its two lookups. It finds the changed nodes by object
// identity, and it calculates again only those nodes and their descendants. `updateNodes` and
// `removeNodes` take only the changed nodes, so their cost does not grow with the flow.
//
// For the 'basic' and 'manual' z-index modes, the lookups are the same as those that
// `adoptUserNodes` makes (tests/store/node-store.test.ts). In the 'auto' mode, a root parent
// gets its number when it first has a child, and it keeps that number when it changes.
//
// `measure()` replaces upstream `updateNodeInternals`: it writes through the store, and it takes
// the scale from the caller, so it does not read the computed style of the viewport.
import { dimensionChange } from '../changes/create'
import type { DimensionChange } from '../changes/types'
import type {
  CoordinateExtent,
  Dimensions,
  InternalNodeBase,
  NodeBase,
  NodeLookup,
  NodeOrigin,
  ParentLookup,
  ZIndexMode,
} from '../types'
import { infiniteExtent } from '../utils/constants'
import { getDimensions, getHandleBounds } from '../utils/dom'
import {
  ROOT_PARENT_Z_INCREMENT,
  SELECTED_NODE_Z,
  calculateChildXYZ,
  calculateZ,
  getPositionAbsolute,
  isManualZIndexMode,
  parseHandles,
} from '../utils/store'

/** The options of a NodeStore. They are the options of upstream `adoptUserNodes`. */
export type NodeStoreOptions<NodeType extends NodeBase = NodeBase> = {
  nodeOrigin?: NodeOrigin
  nodeExtent?: CoordinateExtent
  elevateNodesOnSelect?: boolean
  zIndexMode?: ZIndexMode
  /** Values for each node. A field of the node replaces the value. */
  defaults?: Partial<NodeType>
  /**
   * Spline: when the app gives a node again with no `measured` size, keep the size and the handle
   * bounds that the store measured. A ResizeObserver measures the element again when its size
   * changes. Off by default, as in `adoptUserNodes`.
   */
  keepMeasured?: boolean
}

/** A node element to measure. `force` measures the handles again when the size is the same. */
export type NodeMeasurement = {
  id: string
  element: HTMLDivElement
  force?: boolean
}

/** A root parent with its number, and the z of the number, in the 'auto' mode. */
function withRootParentIndex<NodeType extends NodeBase>(
  parent: InternalNodeBase<NodeType>,
  rootParentIndex: number,
): InternalNodeBase<NodeType> {
  const z = parent.internals.z + rootParentIndex * ROOT_PARENT_Z_INCREMENT
  return { ...parent, internals: { ...parent.internals, rootParentIndex, z } }
}

/** What the z of a node grows by when the user selects it. */
const selectedZ = (elevate: boolean, zIndexMode: ZIndexMode) =>
  elevate && !isManualZIndexMode(zIndexMode) ? SELECTED_NODE_Z : 0

/** The size that the app gives a node. */
const sizeOf = ({ measured }: NodeBase) => ({ width: measured?.width, height: measured?.height })

const hasNoMeasure = ({ measured, handles }: NodeBase) => !measured && !handles

const isSameSize = (a: Partial<Dimensions>, b: Dimensions) =>
  a.width === b.width && a.height === b.height

/** True when two versions of a node have the same absolute position and the same z. */
const isSamePlace = ({ internals: a }: InternalNodeBase, { internals: b }: InternalNodeBase) =>
  a.positionAbsolute.x === b.positionAbsolute.x &&
  a.positionAbsolute.y === b.positionAbsolute.y &&
  a.z === b.z

export class NodeStore<NodeType extends NodeBase = NodeBase> {
  /** The internal node of each node id, in the order of the node list. */
  readonly nodeLookup: NodeLookup<InternalNodeBase<NodeType>> = new Map()
  /** The children of each parent id. Each value is the object in `nodeLookup`. */
  readonly parentLookup: ParentLookup<InternalNodeBase<NodeType>> = new Map()

  readonly #nodeOrigin: NodeOrigin
  readonly #nodeExtent: CoordinateExtent
  readonly #zIndexMode: ZIndexMode
  readonly #selectedNodeZ: number
  readonly #defaults: Partial<NodeType>
  readonly #keepMeasured: boolean
  /** The visible nodes that have no measured width or height. */
  #unmeasured = 0
  #selected = 0
  /** The last number that a root parent got in the 'auto' z-index mode. */
  #rootParents = 0
  /** In `measure()`: the ids of the nodes whose position or z changed. */
  #moved: Set<string> | null = null

  constructor(options: NodeStoreOptions<NodeType> = {}) {
    const {
      nodeOrigin,
      nodeExtent,
      zIndexMode,
      defaults,
      keepMeasured,
      elevateNodesOnSelect: elevate,
    } = options
    this.#nodeOrigin = nodeOrigin ?? [0, 0]
    this.#nodeExtent = nodeExtent ?? infiniteExtent
    this.#zIndexMode = zIndexMode ?? 'basic'
    this.#defaults = defaults ?? {}
    this.#keepMeasured = keepMeasured ?? false
    this.#selectedNodeZ = selectedZ(elevate ?? true, this.#zIndexMode)
  }

  /** True when there are nodes, and each visible node has a measured width and height. */
  get nodesInitialized(): boolean {
    return this.nodeLookup.size > 0 && this.#unmeasured === 0
  }

  /** True when a node is selected. */
  get hasSelectedNodes(): boolean {
    return this.#selected > 0
  }

  /**
   * Sets the full node list. A node object that the store has already is not calculated again.
   * Returns the ids of the internal nodes that changed or that the store removed.
   */
  setNodes(nodes: readonly NodeType[]): Set<string> {
    const changed: NodeType[] = []
    const seen = new Set<string>()
    let kept = 0
    for (const userNode of nodes) {
      if (seen.has(userNode.id)) continue
      seen.add(userNode.id)
      const internal = this.nodeLookup.get(userNode.id)
      if (internal) kept++
      if (internal?.internals.userNode !== userNode) changed.push(userNode)
    }
    const removed: string[] = []
    if (kept < this.nodeLookup.size) {
      for (const id of this.nodeLookup.keys()) if (!seen.has(id)) removed.push(id)
    }
    const updated = this.#apply(changed, removed)
    this.#sort(nodes)
    return updated
  }

  /**
   * Adds or replaces the given nodes. The other nodes do not change. A new node goes to the end
   * of the order. Returns the ids of the internal nodes that changed.
   */
  updateNodes(nodes: readonly NodeType[]): Set<string> {
    return this.#apply(
      nodes.filter(node => this.nodeLookup.get(node.id)?.internals.userNode !== node),
      [],
    )
  }

  /** Removes the nodes with the given ids. Returns the ids of the internal nodes that changed. */
  removeNodes(ids: Iterable<string>): Set<string> {
    return this.#apply([], [...ids])
  }

  /**
   * Reads the size and the handles of node elements. A node changes when its size changed, when
   * it has no handle bounds yet, or with `force`. A new size places the node and its descendants
   * again. Returns a dimension change for each new size, the ids of the changed nodes, and the
   * ids of the nodes whose position or z changed (`moved`): with a node origin, or in a resized
   * parent. For the other changed nodes, only the size and the handles changed.
   *
   * `zoom` is the page pixels of one flow unit. Upstream gives the zoom of the viewport; a caller
   * that knows the scale of the page around the flow (a CSS transform) gives the zoom times it.
   */
  measure(
    entries: Iterable<NodeMeasurement>,
    zoom: number,
  ): { changes: DimensionChange[]; updated: Set<string>; moved: Set<string> } {
    const moved = (this.#moved = new Set<string>())
    try {
      return { ...this.#measure(entries, zoom), moved }
    } finally {
      this.#moved = null
    }
  }

  #measure(
    entries: Iterable<NodeMeasurement>,
    zoom: number,
  ): { changes: DimensionChange[]; updated: Set<string> } {
    const updated = new Set<string>()
    const changes: DimensionChange[] = []
    const resized = new Set<string>()
    for (const entry of entries) {
      const node = this.nodeLookup.get(entry.id)
      const dimensions = node && this.#measureNode(node, entry, zoom, updated)
      if (!dimensions) continue
      changes.push(dimensionChange(entry.id, dimensions))
      resized.add(entry.id)
    }
    // A new size moves a child with an origin or a parent extent, and the children of a parent.
    this.#placeAll(resized, updated)
    return { changes, updated }
  }

  /** Measures one node. Returns its size when it is new, or null. */
  #measureNode(
    node: InternalNodeBase<NodeType>,
    { element, force }: NodeMeasurement,
    zoom: number,
    updated: Set<string>,
  ): Dimensions | null {
    if (node.hidden) {
      this.#dropHandles(node, updated)
      return null
    }
    const dimensions = getDimensions(element)
    if (!dimensions.width || !dimensions.height) return null
    const resized = !isSameSize(node.measured, dimensions)
    if (!resized && node.internals.handleBounds && !force) return null
    this.#put(this.#withSize(node, element, dimensions, zoom), updated)
    return resized ? dimensions : null
  }

  /** A hidden node has no element to measure, so it loses its handle bounds. */
  #dropHandles(node: InternalNodeBase<NodeType>, updated: Set<string>): void {
    if (node.internals.handleBounds)
      this.#put({ ...node, internals: { ...node.internals, handleBounds: undefined } }, updated)
  }

  /** A node with the size and the handle bounds of its element. */
  #withSize(
    node: InternalNodeBase<NodeType>,
    element: HTMLDivElement,
    dimensions: Dimensions,
    zoom: number,
  ): InternalNodeBase<NodeType> {
    const bounds = element.getBoundingClientRect()
    const measuredNode = { ...node, measured: dimensions }
    return {
      ...measuredNode,
      internals: {
        ...node.internals,
        positionAbsolute: node.parentId
          ? node.internals.positionAbsolute
          : getPositionAbsolute(measuredNode, this.#nodeOrigin, this.#nodeExtent),
        handleBounds: {
          source: getHandleBounds('source', element, bounds, zoom, node.id),
          target: getHandleBounds('target', element, bounds, zoom, node.id),
        },
      },
    }
  }

  #apply(changed: readonly NodeType[], removed: readonly string[]): Set<string> {
    const updated = new Set<string>()
    // The parents that got or lost a child. Their `isParent` flag can change.
    const relinked = new Set<string>()
    for (const id of removed) this.#remove(id, updated, relinked)
    const dirty = new Set<string>()
    for (const userNode of changed) {
      this.#write(userNode, updated, relinked)
      dirty.add(userNode.id)
    }
    this.#placeAll(dirty, updated)
    for (const id of relinked) this.#updateIsParent(id, updated)
    return updated
  }

  #remove(id: string, updated: Set<string>, relinked: Set<string>): void {
    const old = this.nodeLookup.get(id)
    if (!old) return
    this.#count(old, -1)
    this.nodeLookup.delete(id)
    updated.add(id)
    if (!old.parentId) return
    this.#unlink(old.parentId, id)
    relinked.add(old.parentId)
  }

  /** Writes the internal node of a new or changed user node, and links it to its parent. */
  #write(userNode: NodeType, updated: Set<string>, relinked: Set<string>): void {
    const old = this.nodeLookup.get(userNode.id)
    const internal = this.#create(userNode, old)
    if (old?.parentId && old.parentId !== internal.parentId) {
      this.#unlink(old.parentId, internal.id)
      relinked.add(old.parentId)
    }
    if (internal.parentId) {
      this.#link(internal.parentId, internal)
      relinked.add(internal.parentId)
    }
    this.#put(internal, updated)
  }

  #updateIsParent(id: string, updated: Set<string>): void {
    const parent = this.nodeLookup.get(id)
    if (!parent) return
    const isParent = this.#hasChildren(id)
    if (parent.internals.isParent !== isParent)
      this.#put({ ...parent, internals: { ...parent.internals, isParent } }, updated)
  }

  #hasChildren(id: string): boolean {
    return (this.parentLookup.get(id)?.size ?? 0) > 0
  }

  /**
   * Calculates each dirty node and its descendants again, each parent before its children. A dirty
   * node under a dirty ancestor waits for that ancestor, in the order of the list.
   */
  #placeAll(dirty: Set<string>, updated: Set<string>): void {
    const placed = new Set<string>()
    for (const id of dirty) {
      if (!placed.has(id) && !this.#hasDirtyAncestor(id, dirty, placed))
        this.#place(id, updated, placed)
    }
  }

  /** A new internal node, as upstream `adoptUserNodes` makes it. */
  #create(userNode: NodeType, old: InternalNodeBase<NodeType> | undefined) {
    // With keepMeasured, a node with no size and no handles keeps what the store measured.
    const kept = this.#keepMeasured && hasNoMeasure(userNode) ? old : undefined
    const measured = kept?.measured ?? sizeOf(userNode)
    const sized = kept ? { ...userNode, measured } : userNode
    const internal: InternalNodeBase<NodeType> = {
      ...this.#defaults,
      ...userNode,
      measured,
      internals: {
        positionAbsolute: getPositionAbsolute(sized, this.#nodeOrigin, this.#nodeExtent),
        handleBounds: kept ? kept.internals.handleBounds : parseHandles(userNode, old),
        z: calculateZ(userNode, this.#selectedNodeZ, this.#zIndexMode),
        userNode,
        isParent: this.#hasChildren(userNode.id),
      },
    }
    return this.#keepRootIndex(internal, old)
  }

  /** A root parent keeps its number in the 'auto' mode. */
  #keepRootIndex(
    internal: InternalNodeBase<NodeType>,
    old: InternalNodeBase<NodeType> | undefined,
  ): InternalNodeBase<NodeType> {
    const index = old?.internals.rootParentIndex
    const isKept = this.#zIndexMode === 'auto' && index !== undefined && !internal.parentId
    return isKept ? withRootParentIndex(internal, index) : internal
  }

  #hasDirtyAncestor(id: string, dirty: Set<string>, placed: Set<string>): boolean {
    // The step limit stops the walk in a parent cycle, which is not a valid flow.
    let steps = this.nodeLookup.size
    for (let parentId = this.nodeLookup.get(id)?.parentId; parentId && steps-- > 0;) {
      if (dirty.has(parentId) && !placed.has(parentId)) return true
      parentId = this.nodeLookup.get(parentId)?.parentId
    }
    return false
  }

  /** Calculates the node and its descendants again, parents first. */
  #place(id: string, updated: Set<string>, placed: Set<string>) {
    const stack = [id]
    while (stack.length > 0) {
      const next = stack.pop()!
      if (placed.has(next)) continue
      placed.add(next)
      const node = this.nodeLookup.get(next)
      if (node?.parentId) this.#placeChild(node, node.parentId, updated)
      const children = this.parentLookup.get(next)
      if (children) stack.push(...[...children.keys()].reverse())
    }
  }

  /** The absolute position and the z of a child, from its parent. */
  #placeChild(child: InternalNodeBase<NodeType>, parentId: string, updated: Set<string>) {
    const found = this.nodeLookup.get(parentId)
    if (!found) {
      console.warn(`Parent node ${parentId} not found.`)
      return
    }
    const parent = this.#withRootIndex(found, updated)
    const { x, y, z } = calculateChildXYZ(
      child,
      parent,
      this.#nodeOrigin,
      this.#nodeExtent,
      this.#selectedNodeZ,
      this.#zIndexMode,
    )
    const { positionAbsolute } = child.internals
    const moved = x !== positionAbsolute.x || y !== positionAbsolute.y
    if (moved || z !== child.internals.z) {
      this.#put(
        {
          ...child,
          internals: {
            ...child.internals,
            positionAbsolute: moved ? { x, y } : positionAbsolute,
            z,
          },
        },
        updated,
      )
    }
  }

  /** In the 'auto' mode, gives a root parent its number when it does not have one. */
  #withRootIndex(
    parent: InternalNodeBase<NodeType>,
    updated: Set<string>,
  ): InternalNodeBase<NodeType> {
    const { internals } = parent
    if (this.#zIndexMode !== 'auto' || parent.parentId || internals.rootParentIndex !== undefined)
      return parent
    const numbered = withRootParentIndex(parent, ++this.#rootParents)
    this.#put(numbered, updated)
    return numbered
  }

  /** Writes an internal node to both lookups. */
  #put(node: InternalNodeBase<NodeType>, updated: Set<string>) {
    const old = this.nodeLookup.get(node.id)
    if (old && !isSamePlace(old, node)) this.#moved?.add(node.id)
    if (old) this.#count(old, -1)
    this.#count(node, 1)
    this.nodeLookup.set(node.id, node)
    if (node.parentId) this.parentLookup.get(node.parentId)?.set(node.id, node)
    updated.add(node.id)
  }

  #link(parentId: string, child: InternalNodeBase<NodeType>) {
    const children = this.parentLookup.get(parentId)
    if (children) children.set(child.id, child)
    else this.parentLookup.set(parentId, new Map([[child.id, child]]))
  }

  #unlink(parentId: string, childId: string) {
    const children = this.parentLookup.get(parentId)
    if (!children) return
    children.delete(childId)
    if (children.size === 0) this.parentLookup.delete(parentId)
  }

  #count(node: InternalNodeBase<NodeType>, sign: 1 | -1) {
    const { width, height } = node.measured
    if ((width === undefined || height === undefined) && !node.hidden) this.#unmeasured += sign
    if (node.internals.userNode.selected) this.#selected += sign
  }

  /** Puts the node lookup in the order of the list, when the order is not the same. */
  #sort(nodes: readonly NodeType[]) {
    let i = 0
    let sorted = true
    for (const id of this.nodeLookup.keys()) {
      if (nodes[i++]?.id !== id) {
        sorted = false
        break
      }
    }
    if (sorted) return
    const entries = nodes.map(node => [node.id, this.nodeLookup.get(node.id)!] as const)
    this.nodeLookup.clear()
    for (const [id, node] of entries) this.nodeLookup.set(id, node)
  }
}
