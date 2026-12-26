/**
 * The layout of a statechart: ELK layered with hierarchy, in a worker, through
 * `@spline-ts/layout/elk`. `@spline-ts/layout` is an optional peer of `@spline-ts/ember`: only
 * this file imports it, with `import()`, so an app that does not show a statechart does not
 * load it.
 */
import type { XYPosition } from '@spline-ts/core'
import type { LayoutEngine } from '@spline-ts/layout'
import {
  acyclicEdges,
  fitHeaders,
  placeNodes,
  withSpans,
  type StatechartDirection,
  type StatechartGraph,
  type StatechartNode,
} from './convert.ts'

export interface StatechartLayoutOptions {
  direction?: StatechartDirection
  /** The engine. Default: ELK (`@spline-ts/layout/elk`), loaded on the first call. */
  engine?: LayoutEngine
  signal?: AbortSignal
}

/** The height of the header of a compound state, over its children. */
export const HEADER_HEIGHT = 28

/**
 * The room for the labels of the transitions, on each side of a state along the layout. ELK
 * reads its spacing options only on the top level, so in a compound state the gap between two
 * layers is its default (20). The layout gives each state this margin on each side, and the
 * gap between two states in a compound state is 20 + 2 × the margin.
 */
export const LABEL_MARGIN = 30

const isGroup = (node: StatechartNode) => node.type === 'statechart-group'

/** A state with the margin on both sides along the layout: its slot. */
const padNode = (node: StatechartNode, across: boolean): StatechartNode =>
  across
    ? { ...node, width: (node.width ?? 0) + 2 * LABEL_MARGIN }
    : { ...node, height: (node.height ?? 0) + 2 * LABEL_MARGIN }

/** The position of a state in the middle of its slot. */
const inSlot = ({ x, y }: XYPosition, across: boolean): XYPosition =>
  across ? { x: x + LABEL_MARGIN, y } : { x, y: y + LABEL_MARGIN }

/** The positions with each state in the middle of its slot: it goes back to its size. */
function centered(
  nodes: readonly StatechartNode[],
  slots: ReadonlyMap<string, XYPosition>,
  across: boolean,
): Map<string, XYPosition> {
  const positions = new Map(slots)
  for (const node of nodes) {
    const slot = positions.get(node.id)
    if (slot && !isGroup(node)) positions.set(node.id, inSlot(slot, across))
  }
  return positions
}

/**
 * The nodes of the graph at their places, and the edges with the sizes of their ends. ELK
 * places the states and sizes the compound states (`sizes`). Then each compound state gets room
 * for its header.
 */
export async function layoutStatechart(
  graph: StatechartGraph,
  options: StatechartLayoutOptions = {},
): Promise<StatechartGraph> {
  const direction = options.direction ?? 'RIGHT'
  const across = direction === 'RIGHT' || direction === 'LEFT'
  const [{ layout }, engine] = await Promise.all([
    import('@spline-ts/layout'),
    options.engine ?? import('@spline-ts/layout/elk').then(module => module.elk),
  ])
  const padded = graph.nodes.map(node => (isGroup(node) ? node : padNode(node, across)))
  const result = await layout(padded, acyclicEdges(graph.nodes, graph.edges), {
    engine,
    direction,
    // The gap between two layers on the top level: 30 + 2 × the margin.
    spacing: { node: 32, layer: 30 },
    ...(options.signal ? { signal: options.signal } : {}),
  })
  const positions = centered(graph.nodes, result.positions, across)
  const placement = fitHeaders(
    graph.nodes,
    { positions, sizes: result.sizes },
    // A transition back goes under its states (`RIGHT`, `LEFT`): room for it in each group.
    { header: HEADER_HEIGHT, footer: across ? 16 : 0 },
  )
  const nodes = placeNodes(graph.nodes, placement)
  return { nodes, edges: withSpans(graph.edges, nodes, direction) }
}
