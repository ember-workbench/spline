/**
 * A Switchyard machine as Spline nodes and edges (FR-14, WI-19). Plain functions, with no Ember
 * and no runtime import of `@switchyard-ts/core`: the viewer and the tests use them.
 *
 * - Each state is a node, and its id is the path of the state (`loading.fetching`). A compound
 *   or parallel state is a group node, and its children have `parentId`. A child of a parallel
 *   state is a region.
 * - A compound state (and the machine) has an initial marker, with an edge to its initial child.
 *   The transitions of the machine itself (`on` of the root) start at an "any state" marker.
 * - Each transition with a target is an edge, with the event and the guard in its label.
 */
import { Position, type XYPosition } from '@spline-ts/core'
import type { MachineConfig, StateConfig, TransitionConfig } from '@switchyard-ts/core'
import type { Edge, Node } from '../types.ts'

/** The kind of a state node, as SCXML names it, or the kind of a marker. */
export type StatechartNodeKind =
  'atomic' | 'compound' | 'parallel' | 'final' | 'history' | 'initial' | 'any'

export interface StatechartNodeData extends Record<string, unknown> {
  /** The key of the state (`fetching`), or the text of a marker. */
  label: string
  /** The path of the state. For a marker, the path of its parent (`''` for the machine). */
  path: string
  kind: StatechartNodeKind
  /** A child of a parallel state. */
  region: boolean
  /** The kind of a history state. */
  history?: 'shallow' | 'deep'
  /** The state is in the configuration of the machine. */
  active: boolean
}

export type StatechartNodeType = 'statechart-state' | 'statechart-group' | 'statechart-marker'
export type StatechartNode = Node<StatechartNodeData, StatechartNodeType>

export interface StatechartEdgeData extends Record<string, unknown> {
  /**
   * The event as Switchyard diagrams write it: the event name, `always`, `after 600ms`,
   * `done: <actor>` or `error: <actor>`. Empty for the edge of an initial marker.
   */
  event: string
  /** The guard name, when the guard has one. */
  guard?: string
  /** `event [guard]`: the text on the edge. */
  label: string
  /** The path of the source state (`''` for the machine), or null for an initial marker. */
  from: string | null
  /**
   * The event descriptor that the interpreter matches (`load`, `error.*`,
   * `xstate.after.600.loading.fetching`), or null for an eventless transition.
   */
  descriptor: string | null
  /** Half the size of the source across the layout, after the layout: a back edge passes it. */
  sourceSpan?: number
  /** Half the size of the target across the layout. */
  targetSpan?: number
}

export type StatechartEdge = Edge<StatechartEdgeData, 'statechart-transition'>

export interface StatechartGraph {
  nodes: StatechartNode[]
  edges: StatechartEdge[]
}

/** The direction of the layout, as in `@spline-ts/layout`. */
export type StatechartDirection = 'RIGHT' | 'LEFT' | 'DOWN' | 'UP'

export interface MachineGraphOptions {
  /** The direction of the layout: the handles go on its sides. Default `RIGHT`. */
  direction?: StatechartDirection
}

/** One microstep of the interpreter: the `@xstate.microstep` inspection event. */
export interface Microstep {
  event?: { type: string }
  transitions: readonly { source: string; targets: readonly string[] }[]
}

const ROOT = '(root)'
/** The id of the initial marker of a compound state (or of the machine, for `''`). */
export const initialMarkerId = (path: string): string => `${path || ROOT}#initial`
/** The id of the "any state" marker: the source of the transitions of the machine itself. */
export const ANY_MARKER_ID = `${ROOT}#any`

const SIDES: Record<StatechartDirection, [Position, Position]> = {
  RIGHT: [Position.Right, Position.Left],
  LEFT: [Position.Left, Position.Right],
  DOWN: [Position.Bottom, Position.Top],
  UP: [Position.Top, Position.Bottom],
}

/** The size of a state with a label: about 7 pixels for each character of 12 px text. */
const stateSize = (label: string) => ({
  width: Math.max(88, Math.ceil(label.length * 7.5) + 36),
  height: 36,
})

/** The size of a state with no children. A history state is a circle. */
const leafSize = (kind: StatechartNodeKind, label: string) =>
  kind === 'history' ? { width: 32, height: 32 } : stateSize(label)

/** A group starts small. ELK makes it as large as its children (`sizes` of the layout). */
const GROUP_SIZE = { width: 120, height: 60 }

/** A guard name for the label. A guard function that has no name of its own gets `guard`. */
function guardName(transition: TransitionConfig): string | undefined {
  const name = transition.guard?.name
  return name && name !== 'guard' ? name : undefined
}

const KIND_NAMES: Record<StatechartNodeKind, string> = {
  atomic: 'state',
  compound: 'compound state',
  parallel: 'parallel state',
  final: 'final state',
  history: 'history state',
  initial: 'initial marker',
  any: 'marker',
}

/** The accessible name of a node: the label, the kind, and `active` for an active state. */
function accessibleName(data: StatechartNodeData): string {
  if (data.kind === 'initial') return `start of ${data.path || 'the machine'}`
  return `${data.label}, ${kindName(data)}${data.active ? ', active' : ''}`
}

/** The kind of a node, for its accessible name. */
function kindName({ kind, history, region }: StatechartNodeData): string {
  if (kind === 'history' && history === 'deep') return 'deep history state'
  return region ? 'region' : KIND_NAMES[kind]
}

/** The classes of a node, for the kind and the active state. */
function classOf(data: StatechartNodeData): string {
  return `spline-sc spline-sc-${data.kind}${data.region ? ' spline-sc-region' : ''}${
    data.active ? ' spline-sc-active' : ''
  }`
}

/** The kind of a state, as the interpreter finds it. */
function kindOf(config: StateConfig, isRoot: boolean): StatechartNodeKind {
  if (config.type) return config.type
  return Object.keys(config.states ?? {}).length > 0 || isRoot ? 'compound' : 'atomic'
}

/** True when the machine itself has transitions, so it needs the "any state" marker. */
function hasTransitions({ on, always, after, invoke }: MachineConfig): boolean {
  if (Object.keys(on ?? {}).length > 0 || always?.length || after) return true
  return invoke?.some(({ onDone, onError }) => onDone ?? onError) ?? false
}

/** A transition of a state, with its event for the label and for the interpreter. */
interface EventTransition {
  event: string
  descriptor: string | null
  transition: TransitionConfig
}

/** The transitions of a state for an event, for no event and after a delay, in this order. */
function timedTransitions({ on, always, after }: StateConfig, id: string): EventTransition[] {
  const events = Object.entries(on ?? {}).flatMap(([event, list]) =>
    [list].flat().map(transition => ({ event, descriptor: event, transition })),
  )
  const eventless = (always ?? []).map(transition => ({
    event: 'always',
    descriptor: null,
    transition,
  }))
  const delayed = Object.entries(after ?? {}).flatMap(([delay, list]) =>
    [list].flat().map(transition => ({
      event: /^\d+$/.test(delay) ? `after ${delay}ms` : `after ${delay}`,
      descriptor: `xstate.after.${delay}.${id}`,
      transition,
    })),
  )
  return [...events, ...eventless, ...delayed]
}

/** The transitions at the end of the actors of a state. */
function actorTransitions({ invoke }: StateConfig, stateId: string): EventTransition[] {
  return (invoke ?? []).flatMap(({ id: given, onDone, onError }, index) => {
    const id = given ?? `${stateId}:invocation[${index}]`
    const ends: EventTransition[] = []
    if (onDone)
      ends.push({ event: `done: ${id}`, descriptor: `xstate.done.actor.${id}`, transition: onDone })
    if (onError)
      ends.push({
        event: `error: ${id}`,
        descriptor: `xstate.error.actor.${id}`,
        transition: onError,
      })
    return ends
  })
}

/** The path of the parent of a state, or undefined for a top state. */
const parentPath = (path: string) =>
  path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : undefined

/** What a node is, for `GraphBuilder.addNode`. */
interface NodeSpec {
  id: string
  type: StatechartNodeType
  data: Omit<StatechartNodeData, 'active'>
  size: { width: number; height: number }
  parentId: string | undefined
}

/** Makes the nodes and the edges of a machine, state by state. */
class GraphBuilder {
  readonly nodes: StatechartNode[] = []
  readonly edges: StatechartEdge[] = []
  readonly #ids = new Set<string>()
  readonly #sides: [Position, Position]

  constructor(direction: StatechartDirection) {
    this.#sides = SIDES[direction]
  }

  addNode({ id, type, data, size, parentId }: NodeSpec): void {
    const [sourcePosition, targetPosition] = this.#sides
    const full = { ...data, active: false } as StatechartNodeData
    this.nodes.push({
      id,
      type,
      position: { x: 0, y: 0 },
      data: full,
      ...size,
      ...(parentId ? { parentId } : {}),
      sourcePosition,
      targetPosition,
      class: classOf(full),
      ariaLabel: accessibleName(full),
    })
  }

  #addEdge(
    source: string,
    target: string,
    data: { event: string; descriptor: string | null; from: string | null; guard?: string },
  ): void {
    const label = `${data.event}${data.guard ? ` [${data.guard}]` : ''}`
    const base = `${source}->${target}:${data.event}`
    let id = base
    for (let n = 2; this.#ids.has(id); n++) id = `${base}#${n}`
    this.#ids.add(id)
    this.edges.push({ id, source, target, type: 'statechart-transition', data: { ...data, label } })
  }

  /** An edge for each target of each transition of a state (or of the machine, for `''`). */
  addTransitions(state: StateConfig, path: string): void {
    const id = path || ROOT
    for (const { event, descriptor, transition } of [
      ...timedTransitions(state, id),
      ...actorTransitions(state, id),
    ]) {
      const guard = guardName(transition)
      for (const target of [transition.target ?? []].flat())
        this.#addEdge(path || ANY_MARKER_ID, target, {
          event,
          descriptor,
          from: path,
          ...(guard ? { guard } : {}),
        })
    }
  }

  /** The initial marker of a compound state, and its edge to the initial child. */
  addInitial(state: StateConfig, path: string): void {
    const states = Object.entries(state.states ?? {})
    const initial = state.initial ?? states.find(([, child]) => child.type !== 'history')?.[0]
    if (!initial) return
    const id = initialMarkerId(path)
    this.addNode({
      id,
      type: 'statechart-marker',
      data: { label: 'initial', path, kind: 'initial', region: false },
      size: { width: 14, height: 14 },
      parentId: path || undefined,
    })
    this.#addEdge(id, path ? `${path}.${initial}` : initial, {
      event: '',
      descriptor: null,
      from: null,
    })
  }

  /** The node, the edges and the children of a state. */
  addState(state: StateConfig, key: string, path: string, region: boolean): void {
    const kind = kindOf(state, false)
    const children = Object.entries(state.states ?? {})
    const group = children.length > 0
    const history = kind === 'history' ? { history: state.history ?? 'shallow' } : {}
    this.addNode({
      id: path,
      type: group ? 'statechart-group' : 'statechart-state',
      data: { label: key, path, kind, region, ...history },
      size: group ? GROUP_SIZE : leafSize(kind, key),
      parentId: parentPath(path),
    })
    if (kind === 'compound' && group) this.addInitial(state, path)
    this.addTransitions(state, path)
    for (const [childKey, child] of children)
      this.addState(child, childKey, `${path}.${childKey}`, state.type === 'parallel')
  }
}

/**
 * The nodes and the edges of a machine config (`MachineClass.toConfig()`). The nodes come in
 * document order, each parent before its children. Each node has a size for the layout.
 */
export function machineGraph(
  config: MachineConfig,
  options: MachineGraphOptions = {},
): StatechartGraph {
  const graph = new GraphBuilder(options.direction ?? 'RIGHT')
  // The machine itself is not a node: its states are the top nodes.
  if (kindOf(config, true) === 'compound') graph.addInitial(config, '')
  if (hasTransitions(config))
    graph.addNode({
      id: ANY_MARKER_ID,
      type: 'statechart-marker',
      data: { label: 'any state', path: '', kind: 'any', region: false },
      size: { width: 84, height: 28 },
      parentId: undefined,
    })
  graph.addTransitions(config, '')
  for (const [key, child] of Object.entries(config.states ?? {}))
    graph.addState(child, key, key, config.type === 'parallel')
  return { nodes: graph.nodes, edges: graph.edges }
}

/** The paths of the active states: the leaves of a configuration and all their parents. */
export function activeStateIds(configuration: readonly string[]): Set<string> {
  const active = new Set<string>()
  for (const leaf of configuration) {
    const parts = leaf.split('.')
    for (let i = 1; i <= parts.length; i++) active.add(parts.slice(0, i).join('.'))
  }
  return active
}

/** True when an event descriptor (`load`, `error.*`, `*`, or a list) matches an event type. */
function matchesEvent(descriptors: string, type: string): boolean {
  return descriptors.split(/\s+/).some(descriptor => {
    if (descriptor === '*' || descriptor === type) return true
    if (!descriptor.endsWith('.*')) return false
    const prefix = descriptor.slice(0, -2)
    return type === prefix || type.startsWith(`${prefix}.`)
  })
}

/** The edges for an event: with its descriptor, or else with no event, or else each edge. */
function pickEdges(edges: readonly StatechartEdge[], type: string): readonly StatechartEdge[] {
  const byEvent = edges.filter(edge => {
    const descriptor = edge.data?.descriptor
    return typeof descriptor === 'string' && matchesEvent(descriptor, type)
  })
  if (byEvent.length > 0) return byEvent
  const eventless = edges.filter(edge => edge.data?.descriptor === null)
  return eventless.length > 0 ? eventless : edges
}

/**
 * The ids of the edges of the transitions that a microstep took. When two edges have the same
 * ends, the event picks one. A transition with no target has no edge.
 */
export function takenEdgeIds(edges: readonly StatechartEdge[], step: Microstep): string[] {
  const taken = new Set<string>()
  const type = step.event?.type ?? ''
  for (const { source, targets } of step.transitions) {
    const from = edges.filter(edge => edge.data?.from === source)
    for (const target of targets) {
      const candidates = from.filter(edge => edge.target === target)
      for (const edge of pickEdges(candidates, type)) taken.add(edge.id)
    }
  }
  return [...taken]
}

/**
 * The nodes with `data.active`, the class `spline-sc-active` and `active` in the accessible name
 * for each active state. A node that did not change keeps its object, so Flow renders only the
 * changed nodes again (DEC-8). `cache` keeps the marked objects from one call to the next.
 */
export function markActive(
  nodes: readonly StatechartNode[],
  active: ReadonlySet<string>,
  cache: WeakMap<StatechartNode, StatechartNode>,
): StatechartNode[] {
  return nodes.map(node => {
    const want = node.data.kind !== 'initial' && node.data.kind !== 'any' && active.has(node.id)
    if (want === node.data.active) return node
    const last = cache.get(node)
    if (last && last.data.active === want) return last
    const data = { ...node.data, active: want }
    const marked = { ...node, data, class: classOf(data), ariaLabel: accessibleName(data) }
    cache.set(node, marked)
    return marked
  })
}

/** The class of a flashed edge: `a` and `b` take turns, so a new flash starts the animation again. */
export type FlashPhase = 'a' | 'b'

/** The edges, with the class of a flash on each edge in `flashes`. */
export function markFlashed(
  edges: readonly StatechartEdge[],
  flashes: ReadonlyMap<string, FlashPhase>,
  cache: WeakMap<StatechartEdge, StatechartEdge>,
): StatechartEdge[] {
  return edges.map(edge => {
    const phase = flashes.get(edge.id)
    if (!phase) return edge
    const className = `spline-sc-taken spline-sc-taken-${phase}`
    const last = cache.get(edge)
    if (last?.class === className) return last
    const marked = { ...edge, class: className }
    cache.set(edge, marked)
    return marked
  })
}

/** Positions and sizes, as the `layout()` of `@spline-ts/layout` gives them. */
export interface Placement {
  positions: ReadonlyMap<string, XYPosition>
  sizes: ReadonlyMap<string, { width: number; height: number }>
}

export interface FitHeadersOptions {
  /** The height of the header of a group, over its children. Default 28. */
  header?: number
  /** More room under the children of a group, for the transitions back. Default 0. */
  footer?: number
}

/**
 * Makes room for the header of each group. ELK puts the children of a group 12 px under its top.
 * This moves them down by `header`, makes the group taller, and moves down each node under a
 * group that grew, so no two nodes overlap. Positions stay relative to the parent.
 */
export function fitHeaders(
  nodes: readonly StatechartNode[],
  placement: Placement,
  options: FitHeadersOptions = {},
): { positions: Map<string, XYPosition>; sizes: Map<string, { width: number; height: number }> } {
  const header = options.header ?? 28
  const footer = options.footer ?? 0
  const positions = new Map(placement.positions)
  const sizes = new Map(placement.sizes)
  const children = new Map<string | undefined, StatechartNode[]>()
  for (const node of nodes) {
    const list = children.get(node.parentId) ?? []
    list.push(node)
    children.set(node.parentId, list)
  }
  const positionOf = (node: StatechartNode) => placement.positions.get(node.id) ?? node.position
  const sizeOf = (node: StatechartNode) =>
    placement.sizes.get(node.id) ?? { width: node.width ?? 0, height: node.height ?? 0 }

  /** Fits the children of `parent`, and gives how much taller `parent` gets. */
  const fit = (parent: StatechartNode | undefined): number => {
    const kids = (children.get(parent?.id) ?? []).map(node => ({ node, ...positionOf(node) }))
    const growth = kids.map(({ node }) => (children.has(node.id) ? fit(node) : 0))
    const top = parent ? header : 0
    let most = 0
    kids.forEach(({ node, x, y }, index) => {
      const shift = growth.reduce((sum, grown, i) => (kids[i]!.y < y ? sum + grown : sum), 0)
      positions.set(node.id, { x, y: y + top + shift })
      most = Math.max(most, shift + growth[index]!)
    })
    if (!parent) return 0
    const size = sizeOf(parent)
    const grown = top + footer + most
    sizes.set(parent.id, { width: size.width, height: size.height + grown })
    return grown
  }
  fit(undefined)
  return { positions, sizes }
}

/** The nodes at the positions of a placement, and each group at its size. */
export function placeNodes(
  nodes: readonly StatechartNode[],
  placement: Placement,
): StatechartNode[] {
  return nodes.map(node => {
    const position = placement.positions.get(node.id)
    const size = placement.sizes.get(node.id)
    if (!position && !size) return node
    return { ...node, ...(position ? { position } : {}), ...(size ? size : {}) }
  })
}

/**
 * The edges with the half sizes of their nodes across the layout (`sourceSpan`, `targetSpan`):
 * half the height for `RIGHT` and `LEFT`, half the width for `DOWN` and `UP`.
 */
export function withSpans(
  edges: readonly StatechartEdge[],
  nodes: readonly StatechartNode[],
  direction: StatechartDirection = 'RIGHT',
): StatechartEdge[] {
  const across = direction === 'RIGHT' || direction === 'LEFT' ? 'height' : 'width'
  const half = new Map(nodes.map(node => [node.id, (node[across] ?? 0) / 2]))
  return edges.map(edge => {
    const sourceSpan = half.get(edge.source)
    const targetSpan = half.get(edge.target)
    if (!edge.data || sourceSpan === undefined || targetSpan === undefined) return edge
    return { ...edge, data: { ...edge.data, sourceSpan, targetSpan } }
  })
}

/**
 * The steps of the walk of `acyclicEdges`: a group leads to its initial marker and its regions,
 * and each edge leads to its target.
 */
function stepsOf(
  nodes: readonly StatechartNode[],
  edges: readonly StatechartEdge[],
): Map<string, string[]> {
  const next = new Map<string, string[]>()
  const link = (from: string, to: string) => next.set(from, [...(next.get(from) ?? []), to])
  const ids = new Set(nodes.map(node => node.id))
  for (const { id, parentId, data } of nodes) {
    if (!parentId) continue
    if (data.kind === 'initial' || (data.region && ids.has(parentId))) link(parentId, id)
  }
  for (const edge of edges) if (edge.source !== edge.target) link(edge.source, edge.target)
  return next
}

/**
 * The edges for the layout, with no cycle: a depth-first walk from the initial markers, in the
 * order of the machine, turns each edge back to a state on its path. So the states come in the
 * order that the machine enters them. A group leads to its initial marker and its regions. A
 * transition to its own state stays. The edges of the view do not change.
 */
export function acyclicEdges(
  nodes: readonly StatechartNode[],
  edges: readonly StatechartEdge[],
): StatechartEdge[] {
  const next = stepsOf(nodes, edges)
  const state = new Map<string, 'open' | 'done'>()
  const back = new Set<string>()
  const turn = (source: string, target: string) => {
    for (const edge of edges)
      if (edge.source === source && edge.target === target) back.add(edge.id)
  }
  const visit = (id: string) => {
    state.set(id, 'open')
    for (const to of next.get(id) ?? []) {
      const seen = state.get(to)
      if (seen === 'open') turn(id, to)
      if (!seen) visit(to)
    }
    state.set(id, 'done')
  }
  const starts = [
    ...nodes.filter(node => node.data.kind === 'initial' && !node.parentId),
    ...nodes.filter(node => node.data.kind === 'any'),
    ...nodes,
  ]
  for (const node of starts) if (!state.has(node.id)) visit(node.id)
  return edges.map(edge =>
    back.has(edge.id) ? { ...edge, source: edge.target, target: edge.source } : edge,
  )
}
