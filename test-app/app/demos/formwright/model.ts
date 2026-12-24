// The model of the node forms demo (WI-23): a price calculator. Each input node has a value
// that a Formwright form edits. A calc node takes the values of its two inputs (the handles `a`
// and `b`) along its edges, and computes its own value. A change runs through the flow at once.
import type { Connection } from '@spline-ts/core'
import type { Edge, Node } from '@spline-ts/ember'

export type Format = 'count' | 'money' | 'percent'

export interface PriceData extends Record<string, unknown> {
  label: string
  value: number | null
  format: Format
  /** An input node: the choices of its select. With none, the input is a number field. */
  options?: readonly { value: number; label: string }[]
  /** A calc node: what it computes from its inputs `a` and `b`. */
  op?: 'multiply' | 'discount' | 'add'
}

export type PriceNode = Node<PriceData, 'field' | 'calc'>

const field = (id: string, x: number, y: number, data: PriceData) =>
  ({ id, type: 'field', position: { x, y }, data }) satisfies PriceNode

const calc = (id: string, x: number, y: number, data: Pick<PriceData, 'label' | 'op'>) =>
  ({
    id,
    type: 'calc',
    position: { x, y },
    data: { ...data, value: null, format: 'money' },
  }) satisfies PriceNode

export const DISCOUNTS = [
  { value: 0, label: 'None' },
  { value: 5, label: '5%' },
  { value: 10, label: '10%' },
  { value: 20, label: '20%' },
] as const

/**
 * The first calculator: quantity × unit price, less the discount. A calc node is second, so a
 * drag of the second node (as the touch check does) starts on a node with no form.
 */
export function initialNodes(): PriceNode[] {
  return propagate(
    [
      field('quantity', 0, 0, { label: 'Quantity', value: 3, format: 'count' }),
      calc('subtotal', 280, 60, { label: 'Subtotal', op: 'multiply' }),
      field('price', 0, 130, { label: 'Unit price', value: 12.5, format: 'money' }),
      field('discount', 280, 230, {
        label: 'Discount',
        value: 10,
        format: 'percent',
        options: DISCOUNTS,
      }),
      calc('total', 560, 140, { label: 'Total', op: 'discount' }),
      field('shipping', 560, 290, { label: 'Shipping', value: 4.5, format: 'money' }),
      calc('grand', 840, 200, { label: 'Grand total', op: 'add' }),
    ],
    initialEdges(),
  )
}

export function initialEdges(): Edge[] {
  return [
    { id: 'quantity-subtotal', source: 'quantity', target: 'subtotal', targetHandle: 'a' },
    { id: 'price-subtotal', source: 'price', target: 'subtotal', targetHandle: 'b' },
    { id: 'subtotal-total', source: 'subtotal', target: 'total', targetHandle: 'a' },
    { id: 'discount-total', source: 'discount', target: 'total', targetHandle: 'b' },
    // Shipping is not connected: connect it to the input b of Grand total.
    { id: 'total-grand', source: 'total', target: 'grand', targetHandle: 'a' },
  ]
}

function compute(op: PriceData['op'], a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null
  if (op === 'multiply') return Math.round(a * b * 100) / 100
  if (op === 'discount') return Math.round(a * (100 - b)) / 100
  if (op === 'add') return Math.round((a + b) * 100) / 100
  return null
}

/**
 * The nodes with the value of each calc node from its inputs. The values go along the edges, so
 * a chain of calc nodes takes as many passes as it is long. A node changes only when its value
 * changes, so Spline renders only that node again.
 */
export function propagate(nodes: readonly PriceNode[], edges: readonly Edge[]): PriceNode[] {
  let current = [...nodes]
  for (let pass = 0; pass <= nodes.length; pass++) {
    const values = new Map(current.map(node => [node.id, node.data.value]))
    const input = (id: string, handle: string) => {
      const edge = edges.find(e => e.target === id && e.targetHandle === handle)
      return edge ? (values.get(edge.source) ?? null) : null
    }
    let changed = false
    current = current.map(node => {
      if (node.type !== 'calc') return node
      const value = compute(node.data.op, input(node.id, 'a'), input(node.id, 'b'))
      if (value === node.data.value) return node
      changed = true
      return { ...node, data: { ...node.data, value } }
    })
    if (!changed) break
  }
  return current
}

/** A connection goes from a node to an input (`a` or `b`) of a calc node. */
export function isValidConnection(nodes: readonly PriceNode[], connection: Connection): boolean {
  const target = nodes.find(node => node.id === connection.target)
  return (
    connection.source !== connection.target &&
    target?.type === 'calc' &&
    (connection.targetHandle === 'a' || connection.targetHandle === 'b')
  )
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

/** The text of a value: "—" when an input is missing. */
export function formatValue(data: PriceData): string {
  if (data.value === null) return '—'
  if (data.format === 'money') return money.format(data.value)
  if (data.format === 'percent') return `${data.value}%`
  return String(data.value)
}
