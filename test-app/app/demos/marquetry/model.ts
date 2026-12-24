// The model of the AI flow demo (WI-22). A model writes a flow spec: one JSON patch (RFC 6902) on
// each line, as `{"op":"add","path":"/state/nodes/-","value":{...}}`. Marquetry applies the
// patches to a spec, and the demo makes Spline nodes and edges from `spec.state`.
import {
  applyPatch,
  createSpecStream,
  emptySpec,
  isSpec,
  type PatchOp,
  type Spec,
} from '@ember-marquetry/core'
import type { XYPosition } from '@spline-ts/core'
import type { Edge, Node } from '@spline-ts/ember'
import orderFlow from './recordings/order-flow.json'
import ciPipeline from './recordings/ci-pipeline.json'
import supportTriage from './recordings/support-triage.json'

export type StepKind = 'trigger' | 'action' | 'decision' | 'ai' | 'output'

export interface StepData extends Record<string, unknown> {
  label: string
  kind: StepKind
}

export type FlowStep = Node<StepData, 'flowstep'>

/** The icon and the color of each kind. The colors are dark: white text on them has contrast. */
export const KINDS: Record<StepKind, { icon: string; color: string; title: string }> = {
  trigger: { icon: 'TR', color: '#be185d', title: 'Trigger' },
  action: { icon: 'AC', color: '#0369a1', title: 'Action' },
  decision: { icon: 'IF', color: '#b45309', title: 'Decision' },
  ai: { icon: 'AI', color: '#6d28d9', title: 'AI step' },
  output: { icon: 'OUT', color: '#475569', title: 'Output' },
}

const isKind = (value: unknown): value is StepKind =>
  typeof value === 'string' && Object.hasOwn(KINDS, value)

// --- The recordings ------------------------------------------------------------------------

/** A recording of a stream, in the format of the recordings of Marquetry. */
export interface Recording {
  format: 'marquetry-recording'
  version: number
  source: string
  prompt: string
  chunks: { at: number; text: string }[]
}

export interface Example {
  /** The text of the button. */
  label: string
  recording: Recording
}

const recording = (value: unknown): Recording => value as Recording

/** The example prompts, each with its recorded stream. */
export const EXAMPLES: readonly Example[] = [
  { label: 'Order flow', recording: recording(orderFlow) },
  { label: 'CI pipeline', recording: recording(ciPipeline) },
  { label: 'Support triage', recording: recording(supportTriage) },
]

const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter(word => word.length > 3),
  )

/** The example whose prompt has the most words of `prompt`. */
export function nearestExample(prompt: string): Example {
  const asked = words(prompt)
  let best = EXAMPLES[0]!
  let score = -1
  for (const example of EXAMPLES) {
    const shared = [...words(example.recording.prompt)].filter(word => asked.has(word)).length
    if (shared > score) {
      best = example
      score = shared
    }
  }
  return best
}

// --- The spec ------------------------------------------------------------------------------

/** An empty flow spec: `state.nodes` and `state.edges` are empty lists. */
export function emptyFlowSpec(): Spec {
  return { ...emptySpec(), state: { nodes: [], edges: [] } }
}

/** Applies a patch. A patch that does not apply leaves the spec as it was, and returns false. */
export function applyFlowPatch(spec: Spec, op: PatchOp): { spec: Spec; ok: boolean } {
  try {
    const next = applyPatch(spec, op)
    return isSpec(next) ? { spec: next, ok: true } : { spec, ok: false }
  } catch {
    return { spec, ok: false }
  }
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const list = (value: unknown): unknown[] => (Array.isArray(value) ? (value as unknown[]) : [])

interface FlowSpec {
  nodes: { id: string; label: string; kind: StepKind }[]
  edges: { id: string; source: string; target: string }[]
}

/** A node of a spec, or null for a bad shape. */
function nodeOf(item: unknown): FlowSpec['nodes'][number] | null {
  const { id, label, kind } = record(item) ?? {}
  if (typeof id !== 'string' || typeof label !== 'string' || !isKind(kind)) return null
  return { id, label, kind }
}

/** An edge of a spec, or null for a bad shape. */
function edgeOf(item: unknown): FlowSpec['edges'][number] | null {
  const { id, source, target } = record(item) ?? {}
  if (typeof source !== 'string' || typeof target !== 'string' || source === target) return null
  return { id: typeof id === 'string' ? id : `${source}-${target}`, source, target }
}

/** The items with a good shape. The first item of an id wins. */
function itemsOf<T extends { id: string }>(value: unknown, read: (item: unknown) => T | null): T[] {
  const byId = new Map<string, T>()
  for (const each of list(value)) {
    const item = read(each)
    if (item && !byId.has(item.id)) byId.set(item.id, item)
  }
  return [...byId.values()]
}

/** The nodes and the edges of a spec. An item with a bad shape is not in the result. */
export function flowOf(spec: Spec): FlowSpec {
  const nodes = itemsOf(spec.state['nodes'], nodeOf)
  const ids = new Set(nodes.map(node => node.id))
  const edges = itemsOf(spec.state['edges'], item => {
    const edge = edgeOf(item)
    return edge && ids.has(edge.source) && ids.has(edge.target) ? edge : null
  })
  return { nodes, edges }
}

// --- The layout ----------------------------------------------------------------------------

export interface LayeredOptions {
  /** The space between two layers (columns), in flow units. Default 240. */
  layerGap?: number
  /** The space between two nodes of a layer, in flow units. Default 90. */
  nodeGap?: number
}

/** Moves the target of each edge to the layer after its source. False when nothing moves. */
function pushTargets(
  layer: Map<string, number>,
  edges: readonly { source: string; target: string }[],
  last: number,
): boolean {
  let changed = false
  for (const { source, target } of edges) {
    const from = layer.get(source)
    const to = layer.get(target)
    if (from === undefined || to === undefined || to > from || from >= last) continue
    layer.set(target, from + 1)
    changed = true
  }
  return changed
}

/** The layer of each node: the longest path to it. */
function layersOf(
  nodes: readonly { id: string }[],
  edges: readonly { source: string; target: string }[],
): Map<string, number> {
  const layer = new Map(nodes.map(node => [node.id, 0]))
  for (let pass = 0; pass < nodes.length; pass++)
    if (!pushTargets(layer, edges, nodes.length - 1)) break
  return layer
}

/**
 * A simple layered placement, from left to right. The layer of a node is the longest path to it
 * from a node with no input. The nodes of a layer keep the order of the spec, and each layer is
 * centered on the tallest layer. Each position is 0 or more: before Flow measures a new type of
 * node, the culler gives it no size, so a node above or left of the view would mount late. A cycle does not stop it: a node takes at most `nodes.length` layers.
 */
export function layered(
  nodes: readonly { id: string }[],
  edges: readonly { source: string; target: string }[],
  options: LayeredOptions = {},
): Map<string, XYPosition> {
  const layerGap = options.layerGap ?? 240
  const nodeGap = options.nodeGap ?? 90
  const layer = layersOf(nodes, edges)
  const columns = new Map<number, string[]>()
  for (const { id } of nodes) {
    const index = layer.get(id) ?? 0
    columns.set(index, [...(columns.get(index) ?? []), id])
  }
  const positions = new Map<string, XYPosition>()
  const tallest = Math.max(0, ...[...columns.values()].map(ids => ids.length))
  for (const [index, ids] of columns) {
    const top = ((tallest - ids.length) * nodeGap) / 2
    ids.forEach((id, row) => positions.set(id, { x: index * layerGap, y: top + row * nodeGap }))
  }
  return positions
}

/**
 * The Spline nodes and edges of a spec. A node that the flow has keeps its position. A new node
 * goes to its place in the layered placement of the flow so far.
 */
export function toFlow(
  spec: Spec,
  current: readonly FlowStep[],
  currentEdges: readonly Edge[] = [],
): { nodes: FlowStep[]; edges: Edge[] } {
  const flow = flowOf(spec)
  const placed = layered(flow.nodes, flow.edges)
  const byId = new Map(current.map(node => [node.id, node]))
  const nodes = flow.nodes.map(({ id, label, kind }) => {
    const old = byId.get(id)
    if (old && old.data.label === label && old.data.kind === kind) return old
    return {
      id,
      type: 'flowstep' as const,
      position: old?.position ?? placed.get(id) ?? { x: 0, y: 0 },
      data: { label, kind },
    }
  })
  const edgesById = new Map(currentEdges.map(edge => [edge.id, edge]))
  const edges = flow.edges.map(edge => {
    const old = edgesById.get(edge.id)
    return old && old.source === edge.source && old.target === edge.target ? old : { ...edge }
  })
  return { nodes, edges }
}

/** The final flow of a recording, laid out: the demo shows it before the first run. */
export function exampleFlow(example: Example): { nodes: FlowStep[]; edges: Edge[] } {
  const stream = createSpecStream({ mixed: true })
  let spec = emptyFlowSpec()
  const events = [
    ...example.recording.chunks.flatMap(chunk => stream.push(chunk.text)),
    ...stream.end(),
  ]
  for (const event of events) if (event.type === 'patch') spec = applyFlowPatch(spec, event.op).spec
  const flow = toFlow(spec, [])
  const placed = layered(flow.nodes, flow.edges)
  return {
    nodes: flow.nodes.map(node => ({ ...node, position: placed.get(node.id) ?? node.position })),
    edges: flow.edges,
  }
}
