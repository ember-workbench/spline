import { sankey, sankeyLinkHorizontal } from 'd3-sankey'
import type { SankeyLink, SankeyNode } from 'd3-sankey'
import { chartColor } from '../colors.ts'

/** A node of a sankey. */
export interface SankeyNodeInput {
  id: string
  /** The text of the node. Default: the id. */
  name?: string
  /** A CSS color. Default: the chart colors in turn. */
  color?: string
}

/** A link of a sankey: a flow of `value` from the node `source` to the node `target`. */
export interface SankeyLinkInput {
  source: string
  target: string
  value: number
}

export interface SankeyLayoutOptions {
  width: number
  height: number
  /** The width of a node. Default 15. */
  nodeWidth?: number
  /** The space between two nodes of a column. Default 12. */
  nodePadding?: number
}

/** A node after the layout: its box and its total. */
export interface SankeyNodeLayout {
  id: string
  name: string
  color: string
  x0: number
  y0: number
  x1: number
  y1: number
  /** The larger of the flow in and the flow out. */
  value: number
}

/** A link after the layout: a path with a stroke width in proportion to its value. */
export interface SankeyLinkLayout {
  id: string
  source: string
  target: string
  value: number
  width: number
  path: string
  color: string
}

type NodeExtra = { id: string; name: string; color: string }
type LinkExtra = { id: string }

/** d3-sankey gives NaN (no scale) for a node or a link when nothing flows. */
const finite = (value: number | undefined) => (Number.isFinite(value) ? value! : 0)

/** The layout of a sankey, with d3-sankey: columns of nodes, and links between them. */
export function sankeyLayout(
  nodes: readonly SankeyNodeInput[],
  links: readonly SankeyLinkInput[],
  options: SankeyLayoutOptions,
): { nodes: SankeyNodeLayout[]; links: SankeyLinkLayout[] } {
  const ids = new Set(nodes.map(node => node.id))
  for (const link of links) {
    for (const end of [link.source, link.target]) {
      if (!ids.has(end)) {
        throw new Error(`sankey: the link ${link.source} -> ${link.target} has no node ${end}`)
      }
    }
  }
  // d3-sankey throws for no node.
  if (nodes.length === 0) return { nodes: [], links: [] }
  const generator = sankey<NodeExtra, LinkExtra>()
    .nodeId(node => node.id)
    .nodeWidth(options.nodeWidth ?? 15)
    .nodePadding(options.nodePadding ?? 12)
    .nodeSort(null)
    .extent([
      [0, 0],
      [options.width, options.height],
    ])
  const graph = generator({
    nodes: nodes.map((node, i) => ({
      id: node.id,
      name: node.name ?? node.id,
      color: node.color ?? chartColor(i),
    })),
    links: links.map((link, i) => ({
      id: `${link.source}->${link.target}#${i}`,
      source: link.source,
      target: link.target,
      value: link.value,
    })),
  })
  const path = sankeyLinkHorizontal<NodeExtra, LinkExtra>()
  const idOf = (end: SankeyLink<NodeExtra, LinkExtra>['source']) =>
    typeof end === 'object' ? (end as SankeyNode<NodeExtra, LinkExtra>).id : String(end)
  const colorOf = new Map(graph.nodes.map(node => [node.id, node.color]))
  return {
    nodes: graph.nodes.map(node => ({
      id: node.id,
      name: node.name,
      color: node.color,
      x0: finite(node.x0),
      y0: finite(node.y0),
      x1: finite(node.x1),
      y1: finite(node.y1),
      value: node.value ?? 0,
    })),
    links: graph.links.map(link => ({
      id: link.id,
      source: idOf(link.source),
      target: idOf(link.target),
      value: link.value,
      width: finite(link.width),
      path: Number.isFinite(link.width) ? (path(link) ?? '') : '',
      color: colorOf.get(idOf(link.source)) ?? chartColor(0),
    })),
  }
}
