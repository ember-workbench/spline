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
  const kind =
    data.kind === 'history' && data.history === 'deep'
      ? 'deep history state'
      : data.region
        ? 'region'
        : KIND_NAMES[data.kind]
  return `${data.label}, ${kind}${data.active ? ', active' : ''}`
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

/**
 * The nodes and the edges of a machine config (`MachineClass.toConfig()`). The nodes come in
 * document order, each parent before its children. Each node has a size for the layout.
 */
export function machineGraph(
  config: MachineConfig,
  options: MachineGraphOptions = {},
): StatechartGraph {
  const [sourcePosition, targetPosition] = SIDES[options.direction ?? 'RIGHT']
  const nodes: StatechartNode[] = []
  const edges: StatechartEdge[] = []
  const ids = new Set<string>()

  const addNode = (
    id: string,
    type: StatechartNodeType,
    data: {
      label: string
      path: string
      kind: StatechartNodeKind
      region: boolean
      history?: 'shallow' | 'deep'
    },
    size: { width: number; height: number },
    parentId: string | undefined,
  ) => {
    const full: StatechartNodeData = { ...data, active: false }
    nodes.push({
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

  const addEdge = (
    source: string,
    target: string,
    data: { event: string; descriptor: string | null; from: string | null; guard?: string },
  ) => {
    const label = `${data.event}${data.guard ? ` [${data.guard}]` : ''}`
    const base = `${source}->${target}:${data.event}`
    let id = base
    for (let n = 2; ids.has(id); n++) id = `${base}#${n}`
    ids.add(id)
    edges.push({ id, source, target, type: 'statechart-transition', data: { ...data, label } })
  }

  const transitionsOf = (state: StateConfig, path: string) => {
    const source = path || ANY_MARKER_ID
    const add = (event: string, descriptor: string | null, transition: TransitionConfig) => {
      const guard = guardName(transition)
      for (const target of [transition.target ?? []].flat())
        addEdge(source, target, {
          event,
          descriptor,
          from: path,
          ...(guard ? { guard } : {}),
        })
    }
    for (const [event, list] of Object.entries(state.on ?? {}))
      for (const transition of [list].flat()) add(event, event, transition)
    for (const transition of state.always ?? []) add('always', null, transition)
    for (const [delay, list] of Object.entries(state.after ?? {}))
      for (const transition of [list].flat())
        add(
          /^\d+$/.test(delay) ? `after ${delay}ms` : `after ${delay}`,
          `xstate.after.${delay}.${path || ROOT}`,
          transition,
        )
    ;(state.invoke ?? []).forEach((invoke, index) => {
      const id = invoke.id ?? `${path || ROOT}:invocation[${index}]`
      if (invoke.onDone) add(`done: ${id}`, `xstate.done.actor.${id}`, invoke.onDone)
      if (invoke.onError) add(`error: ${id}`, `xstate.error.actor.${id}`, invoke.onError)
    })
  }

  /** The initial marker of a compound state, and its edge to the initial child. */
  const initialOf = (state: StateConfig, path: string, parentId: string | undefined) => {
    const keys = Object.keys(state.states ?? {})
    const initial = state.initial ?? keys.find(key => state.states?.[key]?.type !== 'history')
    if (!initial) return
    const id = initialMarkerId(path)
    addNode(
      id,
      'statechart-marker',
      { label: 'initial', path, kind: 'initial', region: false },
      { width: 14, height: 14 },
      parentId,
    )
    addEdge(id, path ? `${path}.${initial}` : initial, {
      event: '',
      descriptor: null,
      from: null,
    })
  }

  const visit = (state: StateConfig, key: string, path: string, parent?: StateConfig) => {
    const kind = kindOf(state, false)
    const region = parent?.type === 'parallel'
    const parentId = path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : undefined
    const group = Object.keys(state.states ?? {}).length > 0
    const data = {
      label: key,
      path,
      kind,
      region,
      ...(kind === 'history' ? { history: state.history ?? 'shallow' } : {}),
    }
    const size = group
      ? GROUP_SIZE
      : kind === 'history'
        ? { width: 32, height: 32 }
        : stateSize(key)
    addNode(path, group ? 'statechart-group' : 'statechart-state', data, size, parentId)
    if (kind === 'compound' && group) initialOf(state, path, path)
    transitionsOf(state, path)
    for (const [childKey, child] of Object.entries(state.states ?? {}))
      visit(child, childKey, `${path}.${childKey}`, state)
  }

  // The machine itself is not a node: its states are the top nodes.
  if (kindOf(config, true) === 'compound') initialOf(config, '', undefined)
  if (hasTransitions(config))
    addNode(
      ANY_MARKER_ID,
      'statechart-marker',
      { label: 'any state', path: '', kind: 'any', region: false },
      { width: 84, height: 28 },
      undefined,
    )
  transitionsOf(config, '')
  for (const [key, child] of Object.entries(config.states ?? {})) visit(child, key, key, config)
  return { nodes, edges }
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

/**
 * The ids of the edges of the transitions that a microstep took. When two edges have the same
 * ends, the event picks one. A transition with no target has no edge.
 */
export function takenEdgeIds(edges: readonly StatechartEdge[], step: Microstep): string[] {
  const taken: string[] = []
  const type = step.event?.type ?? ''
  for (const transition of step.transitions) {
    for (const target of transition.targets) {
      const candidates = edges.filter(
        edge => edge.data?.from === transition.source && edge.target === target,
      )
      const byEvent = candidates.filter(edge => {
        const descriptor = edge.data?.descriptor
        return descriptor !== null && descriptor !== undefined && matchesEvent(descriptor, type)
      })
      const eventless = candidates.filter(edge => edge.data?.descriptor === null)
      const picked = byEvent.length ? byEvent : eventless.length ? eventless : candidates
      for (const edge of picked) if (!taken.includes(edge.id)) taken.push(edge.id)
    }
  }
  return taken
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
    const kids = children.get(parent?.id) ?? []
    const growth = new Map(kids.map(kid => [kid.id, children.has(kid.id) ? fit(kid) : 0]))
    const top = parent ? header : 0
    let most = 0
    for (const kid of kids) {
      const { x, y } = positionOf(kid)
      let shift = 0
      for (const other of kids) if (positionOf(other).y < y) shift += growth.get(other.id) ?? 0
      positions.set(kid.id, { x, y: y + top + shift })
      most = Math.max(most, shift + (growth.get(kid.id) ?? 0))
    }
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
 * The edges for the layout, with no cycle: a depth-first walk from the initial markers, in the
 * order of the machine, turns each edge back to a state on its path. So the states come in the
 * order that the machine enters them. A group leads to its initial marker and its regions. A
 * transition to its own state stays. The edges of the view do not change.
 */
export function acyclicEdges(
  nodes: readonly StatechartNode[],
  edges: readonly StatechartEdge[],
): StatechartEdge[] {
  const next = new Map<string, string[]>()
  const link = (from: string, to: string) => next.set(from, [...(next.get(from) ?? []), to])
  for (const node of nodes) {
    if (!node.parentId) continue
    const marker = node.data.kind === 'initial'
    const parent = nodes.find(each => each.id === node.parentId)
    if (marker || (node.data.region && parent)) link(node.parentId, node.id)
  }
  for (const edge of edges) if (edge.source !== edge.target) link(edge.source, edge.target)
  const state = new Map<string, 'open' | 'done'>()
  const back = new Set<string>()
  const visit = (id: string) => {
    state.set(id, 'open')
    for (const to of next.get(id) ?? []) {
      const seen = state.get(to)
      if (seen === 'open')
        for (const edge of edges) if (edge.source === id && edge.target === to) back.add(edge.id)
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
