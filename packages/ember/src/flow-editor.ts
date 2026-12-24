// The editor actions of a Flow (WI-10, WI-11, WI-12): delete, history, clipboard, groups, the
// keyboard and the texts of the live region. Flow owns one FlowEditor. Each action records one
// step of the history, then gives the changes to the app through `onNodesChange` and
// `onEdgesChange`, as a gesture does.
import {
  copyElements,
  diffElements,
  groupNodes,
  nearestInDirection,
  pasteElements,
  type ClipboardData,
  type Direction,
  type EdgeBase,
  type EdgeChange,
  type NodeBase,
  type NodeChange,
  type Rect,
  type SelectionChange,
  type XYPosition,
} from '@spline-ts/core'
import { outermost } from './ancestry.ts'
import { format, type Message } from './message-format.ts'
import type { FlowState } from './flow-state.ts'
import { messages } from './messages.ts'

/** The texts of the live region (WI-12), as `ariaLabelConfig` of React Flow. */
export interface FlowTexts {
  moved(label: string, position: XYPosition): string
  moveMany(count: number): string
  connected(source: string, target: string): string
  deleted(nodes: number, edges: number): string
  pasted(nodes: number): string
  resized(label: string, width: number, height: number): string
  undone(): string
  redone(): string
  grouped(count: number): string
  collapsed(label: string, collapsed: boolean): string
}

const round = (n: number) => Math.round(n * 100) / 100

/** Translates a message: `translate` with the context of a component, or `format` of msgid. */
export type Translate = (message: Message, values?: Record<string, unknown>) => string

/** The texts of the live region, from `messages` through `tr`. */
export function textsWith(tr: Translate): FlowTexts {
  const m = messages
  return {
    moved: (label, { x, y }) => tr(m.liveMoved, { label, x: round(x), y: round(y) }),
    moveMany: count => tr(m.liveMoveMany, { count }),
    connected: (source, target) => tr(m.liveConnected, { source, target }),
    deleted: (nodes, edges) =>
      tr(m.liveDeleted, {
        nodes: tr(m.liveNodeCount, { count: nodes }),
        edges: tr(m.liveEdgeCount, { count: edges }),
      }),
    pasted: count => tr(m.livePasted, { count }),
    resized: (label, width, height) =>
      tr(m.liveResized, { label, width: round(width), height: round(height) }),
    undone: () => tr(m.liveUndone),
    redone: () => tr(m.liveRedone),
    grouped: count => tr(m.liveGrouped, { count }),
    collapsed: (label, collapsed) => tr(collapsed ? m.liveCollapsed : m.liveExpanded, { label }),
  }
}

/** The texts of the live region in English. */
export const DEFAULT_TEXTS: FlowTexts = textsWith(format)

/** What the editor needs from its Flow. */
export interface FlowEditorHost<NodeType extends NodeBase, EdgeType extends EdgeBase> {
  readonly state: FlowState<NodeType, EdgeType>
  /** The lists of the app now (`@nodes` and `@edges`). */
  readonly nodes: readonly NodeType[]
  readonly edges: readonly EdgeType[]
  readonly texts: FlowTexts
  /** The label of a new group. */
  readonly groupLabel: string
  readonly editable: boolean
  /** False: the keys select nothing (`@elementsSelectable`, or the lock of Controls). */
  readonly selectable: boolean
  readonly gridStep: [number, number]
  emitNodes(changes: NodeChange<NodeType>[]): void
  emitEdges(changes: EdgeChange<EdgeType>[]): void
  /** Puts the focus on a node, after the render that mounts it. */
  focusNode(id: string): void
  /** Puts the focus on the pane, when the node with focus goes away. */
  focusPane(): void
  onDelete?(deleted: { nodes: NodeType[]; edges: EdgeType[] }): void
}

const ARROWS = new Map<string, Direction>([
  ['ArrowLeft', 'left'],
  ['ArrowRight', 'right'],
  ['ArrowUp', 'up'],
  ['ArrowDown', 'down'],
])

type ModAction = 'undo' | 'redo' | 'copy' | 'cut' | 'paste' | 'groupSelection' | 'ungroupSelection'

/** The actions of the keys with Ctrl or Meta. */
const MOD_KEYS = new Map<string, ModAction>([
  ['z', 'undo'],
  ['y', 'redo'],
  ['c', 'copy'],
  ['x', 'cut'],
  ['v', 'paste'],
  ['g', 'groupSelection'],
])

/** The keys of `MOD_KEYS` that do another action with Shift. */
const SHIFT_MOD_KEYS = new Map<string, ModAction>([
  ['z', 'redo'],
  ['g', 'ungroupSelection'],
])

/** The grid steps, right and down, of a move in a direction. */
const STEPS: Record<Direction, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
}

/** The changes that select the items of `ids`, and no other item. */
function selectOnly(
  items: readonly { id: string; selected?: boolean }[],
  ids: ReadonlySet<string>,
): SelectionChange[] {
  const changes: SelectionChange[] = []
  for (const item of items) {
    const selected = ids.has(item.id)
    if ((item.selected ?? false) !== selected)
      changes.push({ type: 'select', id: item.id, selected })
  }
  return changes
}

/** The ids of the nodes that a delete removes: the selected nodes, and all the nodes in them. */
function removedIds(nodes: readonly NodeBase[]): Set<string> {
  const removed = new Set(nodes.filter(n => n.selected && n.deletable !== false).map(n => n.id))
  let grew = removed.size > 0
  while (grew) {
    grew = false
    for (const node of nodes) {
      if (!node.parentId || !removed.has(node.parentId) || removed.has(node.id)) continue
      removed.add(node.id)
      grew = true
    }
  }
  return removed
}

/** True when a key press goes to a field: the editor keys do not apply there. */
function inField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)
}

export class FlowEditor<NodeType extends NodeBase, EdgeType extends EdgeBase> {
  readonly #host: FlowEditorHost<NodeType, EdgeType>
  #clipboard: ClipboardData<NodeType, EdgeType> | null = null

  constructor(host: FlowEditorHost<NodeType, EdgeType>) {
    this.#host = host
  }

  get #state(): FlowState<NodeType, EdgeType> {
    return this.#host.state
  }

  /** The label of a node, for a text of the live region. */
  label(id: string): string {
    const node = this.#state.store.nodeLookup.get(id)
    const label = node?.data?.['label']
    if (typeof node?.ariaLabel === 'string') return node.ariaLabel
    return typeof label === 'string' || typeof label === 'number' ? String(label) : id
  }

  /** Records one step of the history: the lists of the app before the action. */
  record(): void {
    this.#state.history.record(this.#host.nodes, this.#host.edges)
    this.#state.historyChanged()
  }

  /** Applies `nodes` and `edges` as the next lists, as one step of the history. */
  #commit(nodes: readonly NodeType[], edges: readonly EdgeType[]): void {
    const nodeChanges = diffElements(this.#host.nodes, nodes) as NodeChange<NodeType>[]
    const edgeChanges = diffElements(this.#host.edges, edges) as EdgeChange<EdgeType>[]
    if (nodeChanges.length === 0 && edgeChanges.length === 0) return
    this.record()
    if (nodeChanges.length > 0) this.#host.emitNodes(nodeChanges)
    if (edgeChanges.length > 0) this.#host.emitEdges(edgeChanges)
  }

  // --- Keys --------------------------------------------------------------------------------

  /** Handles a key press on the pane. Returns true when the editor used it. */
  keyDown(event: KeyboardEvent): boolean {
    // Alt with a key is a shortcut of the browser (Alt+ArrowLeft goes back) or types a character.
    if (event.altKey || inField(event.target)) return false
    const action =
      event.ctrlKey || event.metaKey ? this.#modAction(event) : this.#plainAction(event)
    if (!action) return false
    action()
    event.preventDefault()
    return true
  }

  /** The action of a key with Ctrl or Meta. */
  #modAction(event: KeyboardEvent): (() => void) | null {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    const name = (event.shiftKey && SHIFT_MOD_KEYS.get(key)) || MOD_KEYS.get(key)
    if (name) return () => this[name]()
    if (!this.#host.selectable) return null
    return key === 'a' ? () => this.selectAll() : this.#deselectAction(key)
  }

  /** The action of a key with no Ctrl and no Meta. */
  #plainAction({ key, shiftKey }: KeyboardEvent): (() => void) | null {
    const direction = ARROWS.get(key)
    if (direction)
      return () => (shiftKey ? this.moveSelection(direction) : this.focusNext(direction))
    if (key === 'Delete' || key === 'Backspace') return () => this.deleteSelection()
    if (!this.#host.selectable) return null
    if (key === 'Enter' || key === ' ') return () => this.selectFocused(shiftKey)
    return this.#deselectAction(key)
  }

  #deselectAction(key: string): (() => void) | null {
    return key === 'Escape' ? () => this.select(new Set()) : null
  }

  // --- Selection ---------------------------------------------------------------------------

  /** Selects the nodes of `ids` and no edge. */
  select(ids: ReadonlySet<string>): void {
    const changes = selectOnly(this.#host.nodes, ids) as NodeChange<NodeType>[]
    if (changes.length > 0) this.#host.emitNodes(changes)
    const edgeChanges = selectOnly(this.#host.edges, new Set()) as EdgeChange<EdgeType>[]
    if (edgeChanges.length > 0) this.#host.emitEdges(edgeChanges)
  }

  selectAll(): void {
    this.select(new Set(this.#host.nodes.map(node => node.id)))
  }

  /** Enter or Space on a node: selects it (with Shift, adds it). */
  selectFocused(additive: boolean): void {
    const id = this.#state.focused
    if (!id) return
    const ids = new Set(additive ? this.#host.nodes.filter(n => n.selected).map(n => n.id) : [])
    ids.add(id)
    this.select(ids)
  }

  // --- Keyboard focus and moves (FR-13) ------------------------------------------------------

  /** Moves the focus to the nearest node in `direction`. It mounts the node first. */
  focusNext(direction: Direction): void {
    const state = this.#state
    const from = state.focused ?? state.activeId
    if (!from) return
    const box = state.nodeBox(from)
    if (!box) return
    const next = nearestInDirection(box, this.#otherBoxes(from), direction)
    if (!next) return
    state.setActive(next)
    this.#host.focusNode(next)
  }

  /** The boxes of the nodes that can get the focus from `from`, with their ids. */
  #otherBoxes(from: string): [string, Rect][] {
    const state = this.#state
    const boxes: [string, Rect][] = []
    for (const [id, node] of state.store.nodeLookup) {
      if (id === from || state.isCollapsedChild(id) || node.hidden) continue
      const box = state.nodeBox(id)
      if (box) boxes.push([id, box])
    }
    return boxes
  }

  /** The nodes that a key moves: the selected nodes, or the node with focus. */
  #nodesToMove(): NodeType[] {
    const { nodes } = this.#host
    const selected = nodes.filter(node => node.selected && node.draggable !== false)
    if (selected.length === 0) return nodes.filter(node => node.id === this.#state.focused)
    // A selected child of a selected group moves with the group.
    const parents = new Map(nodes.map(node => [node.id, node.parentId]))
    const ids = selected.map(node => node.id)
    const moving = new Set(outermost(ids, id => parents.get(id)))
    return selected.filter(node => moving.has(node.id))
  }

  /** Shift and an arrow key: moves the selected nodes (or the focused node) one grid step. */
  moveSelection(direction: Direction): void {
    if (!this.#host.editable) return
    const nodes = this.#nodesToMove()
    if (nodes.length === 0) return
    const [gx, gy] = this.#host.gridStep
    const [x, y] = STEPS[direction]
    const dx = x * gx
    const dy = y * gy
    this.record()
    const changes: NodeChange<NodeType>[] = nodes.map(node => ({
      type: 'position',
      id: node.id,
      position: { x: node.position.x + dx, y: node.position.y + dy },
    }))
    this.#host.emitNodes(changes)
    const [first] = nodes
    if (nodes.length === 1 && first)
      this.#state.announce(
        this.#host.texts.moved(this.label(first.id), {
          x: first.position.x + dx,
          y: first.position.y + dy,
        }),
      )
    else this.#state.announce(this.#host.texts.moveMany(nodes.length))
  }

  // --- Delete, history, clipboard ------------------------------------------------------------

  /** Deletes the selected nodes (with their children), their edges and the selected edges. */
  deleteSelection(): void {
    if (!this.#host.editable) return
    const removed = removedIds(this.#host.nodes)
    const edges = this.#host.edges.filter(
      edge =>
        (edge.selected && edge.deletable !== false) ||
        removed.has(edge.source) ||
        removed.has(edge.target),
    )
    if (removed.size === 0 && edges.length === 0) return
    const goneEdges = new Set(edges.map(edge => edge.id))
    const focused = this.#state.focused
    if (focused !== null && removed.has(focused)) this.#host.focusPane()
    const deletedNodes = this.#host.nodes.filter(node => removed.has(node.id))
    this.#commit(
      this.#host.nodes.filter(node => !removed.has(node.id)),
      this.#host.edges.filter(edge => !goneEdges.has(edge.id)),
    )
    this.#host.onDelete?.({ nodes: deletedNodes, edges })
    this.#state.announce(this.#host.texts.deleted(removed.size, edges.length))
  }

  undo(): void {
    const step = this.#state.history.undo(this.#host.nodes, this.#host.edges)
    this.#state.historyChanged()
    if (!step) return
    if (step.nodeChanges.length > 0) this.#host.emitNodes(step.nodeChanges)
    if (step.edgeChanges.length > 0) this.#host.emitEdges(step.edgeChanges)
    this.#state.announce(this.#host.texts.undone())
  }

  redo(): void {
    const step = this.#state.history.redo(this.#host.nodes, this.#host.edges)
    this.#state.historyChanged()
    if (!step) return
    if (step.nodeChanges.length > 0) this.#host.emitNodes(step.nodeChanges)
    if (step.edgeChanges.length > 0) this.#host.emitEdges(step.edgeChanges)
    this.#state.announce(this.#host.texts.redone())
  }

  copy(): boolean {
    const data = copyElements(this.#host.nodes, this.#host.edges)
    if (data.nodes.length === 0) return false
    this.#clipboard = data
    return true
  }

  cut(): void {
    if (this.copy()) this.deleteSelection()
  }

  /** Pastes the clipboard at the pointer (or a little to the right of the copied nodes). */
  paste(at?: XYPosition): void {
    const data = this.#clipboard
    if (!data || !this.#host.editable) return
    const fallback = data.nodes[0]
    const point = at ??
      this.#state.pointer ?? {
        x: (fallback?.position.x ?? 0) + 24,
        y: (fallback?.position.y ?? 0) + 24,
      }
    const taken = new Set([...this.#host.nodes.map(n => n.id), ...this.#host.edges.map(e => e.id)])
    const pasted = pasteElements(data, point, taken)
    const nodes = this.#host.nodes.map(node =>
      node.selected ? { ...node, selected: false } : node,
    )
    const edges = this.#host.edges.map(edge =>
      edge.selected ? { ...edge, selected: false } : edge,
    )
    this.#commit([...nodes, ...pasted.nodes], [...edges, ...pasted.edges])
    this.#state.announce(this.#host.texts.pasted(pasted.nodes.length))
  }

  /** Adds nodes (and edges), as one step of the history. */
  add(nodes: readonly NodeType[], edges: readonly EdgeType[] = []): void {
    this.#commit([...this.#host.nodes, ...nodes], [...this.#host.edges, ...edges])
  }

  /** Changes the data of a node, as one step of the history. */
  updateData(id: string, data: Partial<NodeType['data']>): void {
    this.#commit(
      this.#host.nodes.map(node =>
        node.id === id ? { ...node, data: { ...node.data, ...data } } : node,
      ),
      this.#host.edges,
    )
  }

  /** An id that no node and no edge has, from `base`. */
  uniqueId(base: string): string {
    const taken = new Set([...this.#host.nodes.map(n => n.id), ...this.#host.edges.map(e => e.id)])
    let n = 1
    while (taken.has(`${base}-${n}`)) n++
    return `${base}-${n}`
  }

  // --- Groups (FR-7) -------------------------------------------------------------------------

  /** Puts the selected nodes with the same parent in a new group node. */
  groupSelection(): void {
    if (!this.#host.editable) return
    const selected = this.#host.nodes.filter(node => node.selected)
    const [first] = selected
    if (!first) return
    const ids = selected.filter(node => node.parentId === first.parentId).map(node => node.id)
    const id = this.uniqueId('group')
    this.#commit(
      groupNodes(this.#host.nodes, ids, id, 20, { data: { label: this.#host.groupLabel } }),
      this.#host.edges,
    )
    this.#state.announce(this.#host.texts.grouped(ids.length))
  }

  /** Takes the children out of each selected group node, and removes the groups. */
  ungroupSelection(): void {
    if (!this.#host.editable) return
    const groups = new Map(
      this.#host.nodes.filter(n => n.selected && n.type === 'group').map(n => [n.id, n]),
    )
    if (groups.size === 0) return
    const nodes = this.#host.nodes.flatMap(node => {
      if (groups.has(node.id)) return []
      const parent = node.parentId ? groups.get(node.parentId) : undefined
      if (!parent) return [node]
      const next = {
        ...node,
        position: {
          x: node.position.x + parent.position.x,
          y: node.position.y + parent.position.y,
        },
      }
      if (parent.parentId) next.parentId = parent.parentId
      else delete next.parentId
      return [next]
    })
    this.#commit(nodes, this.#host.edges)
  }

  /** Collapses or expands the group node `id`. */
  toggleCollapse(id: string): void {
    const group = this.#host.nodes.find(node => node.id === id)
    if (!group) return
    const collapsed = group.data?.['collapsed'] !== true
    this.updateData(id, { collapsed } as Partial<NodeType['data']>)
    this.#state.announce(this.#host.texts.collapsed(this.label(id), collapsed))
  }
}
