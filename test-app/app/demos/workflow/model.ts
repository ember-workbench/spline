// The model of the workflow editor: the node kinds, their typed ports, and the first workflow.
import type { Connection } from '@spline-ts/core'
import type { Edge, Node } from '@spline-ts/ember'

/** The type of the data on a port. A connection needs the same type at its two ends. */
export type PortType = 'json' | 'text'

export interface Port {
  id: string
  label?: string
  type: PortType
}

export interface Kind {
  title: string
  /** Two letters for the icon. */
  icon: string
  /** The CSS color of the icon. */
  color: string
  trigger?: boolean
  inputs: readonly Port[]
  outputs: readonly Port[]
}

export type RunStatus = 'idle' | 'running' | 'done'

export interface StepData extends Record<string, unknown> {
  kind: string
  label: string
  detail: string
  status?: RunStatus
}

export type Step = Node<StepData, 'step'>

const json = (id: string, label?: string): Port => ({
  id,
  type: 'json',
  ...(label ? { label } : {}),
})
const text = (id: string): Port => ({ id, type: 'text' })

export const KINDS: Record<string, Kind> = {
  webhook: {
    title: 'Webhook',
    icon: 'WH',
    color: '#be185d',
    trigger: true,
    inputs: [],
    outputs: [json('out')],
  },
  schedule: {
    title: 'Schedule',
    icon: 'SC',
    color: '#be185d',
    trigger: true,
    inputs: [],
    outputs: [json('out')],
  },
  http: {
    title: 'HTTP request',
    icon: 'HT',
    color: '#0369a1',
    inputs: [json('in')],
    outputs: [json('out')],
  },
  filter: {
    title: 'If',
    icon: 'IF',
    color: '#b45309',
    inputs: [json('in')],
    outputs: [json('true', 'true'), json('false', 'false')],
  },
  transform: {
    title: 'Set fields',
    icon: 'SE',
    color: '#0f766e',
    inputs: [json('in')],
    outputs: [json('out')],
  },
  summarize: {
    title: 'Summarize',
    icon: 'AI',
    color: '#6d28d9',
    inputs: [json('in')],
    outputs: [text('out')],
  },
  email: { title: 'Send email', icon: 'EM', color: '#475569', inputs: [text('in')], outputs: [] },
  slack: {
    title: 'Post to Slack',
    icon: 'SL',
    color: '#475569',
    inputs: [text('in')],
    outputs: [],
  },
}

/** The items of the palette: one for each kind. */
export const PALETTE = Object.entries(KINDS).map(([kind, def]) => ({
  type: 'step',
  label: def.title,
  description: def.trigger
    ? 'Trigger'
    : `${def.inputs[0]?.type ?? ''} → ${def.outputs[0]?.type ?? 'end'}`,
  data: { kind, label: def.title, detail: def.trigger ? 'Starts the flow' : 'New step' },
}))

const step = (id: string, kind: string, [x, y]: [number, number], detail: string): Step => ({
  id,
  type: 'step',
  position: { x, y },
  data: { kind, label: KINDS[kind]!.title, detail, status: 'idle' },
})

/** The places of the first workflow on a narrow screen: one column that goes down. */
const NARROW: Record<string, [number, number]> = {
  hook: [0, 0],
  fetch: [60, 100],
  big: [0, 200],
  sum: [60, 300],
  tag: [-160, 340],
  mail: [0, 420],
  chat: [120, 500],
}

/** The first workflow: an order webhook, a filter, a summary, and two messages. */
export function initialSteps(narrow = false): Step[] {
  const steps = wide()
  if (!narrow) return steps
  return steps.map(s => {
    const [x, y] = NARROW[s.id] ?? [s.position.x, s.position.y]
    return { ...s, position: { x, y } }
  })
}

function wide(): Step[] {
  return [
    step('hook', 'webhook', [0, 120], 'POST /orders'),
    step('fetch', 'http', [260, 120], 'GET /customers/:id'),
    step('big', 'filter', [520, 120], 'total > 500'),
    step('sum', 'summarize', [780, 40], 'Write a short note'),
    step('mail', 'email', [1040, 0], 'To: sales@'),
    step('chat', 'slack', [1040, 110], '#orders'),
    step('tag', 'transform', [780, 230], 'tag = "small"'),
  ]
}

export function initialEdges(): Edge[] {
  return [
    { id: 'e1', source: 'hook', sourceHandle: 'out', target: 'fetch', targetHandle: 'in' },
    { id: 'e2', source: 'fetch', sourceHandle: 'out', target: 'big', targetHandle: 'in' },
    { id: 'e3', source: 'big', sourceHandle: 'true', target: 'sum', targetHandle: 'in' },
    { id: 'e4', source: 'sum', sourceHandle: 'out', target: 'mail', targetHandle: 'in' },
    { id: 'e5', source: 'sum', sourceHandle: 'out', target: 'chat', targetHandle: 'in' },
    { id: 'e6', source: 'big', sourceHandle: 'false', target: 'tag', targetHandle: 'in' },
  ]
}

/** The type of a port of a node, or undefined. */
export function portType(
  nodes: readonly Step[],
  nodeId: string,
  handle: string | null,
  side: 'in' | 'out',
): PortType | undefined {
  const node = nodes.find(n => n.id === nodeId)
  const kind = node ? KINDS[node.data.kind] : undefined
  const ports = side === 'in' ? kind?.inputs : kind?.outputs
  return ports?.find(port => port.id === (handle ?? ports[0]?.id))?.type
}

/** A connection is valid when the two ports have the same type, and it does not go back to its node. */
export function isValidConnection(nodes: readonly Step[], connection: Connection): boolean {
  if (connection.source === connection.target) return false
  const from = portType(nodes, connection.source, connection.sourceHandle ?? null, 'out')
  const to = portType(nodes, connection.target, connection.targetHandle ?? null, 'in')
  return from !== undefined && from === to
}

/** The order of a run: the nodes from the triggers, by the edges, in waves. */
export function runOrder(nodes: readonly Step[], edges: readonly Edge[]): string[][] {
  const next = new Map<string, string[]>()
  for (const edge of edges) next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target])
  let wave = nodes.filter(node => KINDS[node.data.kind]?.trigger).map(node => node.id)
  const seen = new Set(wave)
  const waves: string[][] = []
  while (wave.length > 0) {
    waves.push(wave)
    wave = [...new Set(wave.flatMap(id => next.get(id) ?? []))].filter(id => !seen.has(id))
    for (const id of wave) seen.add(id)
  }
  return waves
}
