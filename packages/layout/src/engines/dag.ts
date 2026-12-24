// The d3-dag adapter (MIT): a Sugiyama layout of the top nodes.
import * as d3 from 'd3-dag'
import type { GraphLink, GraphNode } from 'd3-dag'
import type { XYPosition } from '@spline-ts/core'
import { acyclic, emptyResult, frameSize, fromCenters, orient, resolve, topLevel } from '../graph'
import { syncEngine } from './sync'
import type { LayoutDirection, LayoutEdge, LayoutNode, LayoutOptions, LayoutResult } from '../types'

/** Above this count of nodes, the layout uses the fast operators, not the simplex ones. */
export const FAST_DAG_SIZE = 100

/** The route of each edge that keeps its ends: an edge to a child of a group has none. */
function routesOf(
  links: Iterable<GraphLink<LayoutNode, LayoutEdge>>,
  edges: readonly LayoutEdge[],
  direction: LayoutDirection,
): Map<string, XYPosition[]> {
  const original = new Map(edges.map(edge => [edge.id, edge]))
  const routes = new Map<string, XYPosition[]>()
  for (const { data, points } of links) {
    const edge = original.get(data.id)
    if (edge?.source !== data.source || edge.target !== data.target) continue
    routes.set(
      data.id,
      points.map(([u, v]) => orient(u, v, direction)),
    )
  }
  return routes
}

/** Lays out the top nodes with the Sugiyama layout of d3-dag. Each edge gets its points. */
export function layoutDag(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  options: LayoutOptions,
): LayoutResult {
  options.signal?.throwIfAborted()
  const flat = topLevel(nodes, edges)
  if (flat.nodes.length === 0) return emptyResult()
  const { direction, node, layer } = resolve(options)

  const graph = d3.graph<LayoutNode, LayoutEdge>()
  const handles = new Map(flat.nodes.map(each => [each.id, graph.node(each)]))
  for (const edge of acyclic(flat.nodes, flat.edges))
    graph.link(handles.get(edge.source)!, handles.get(edge.target)!, edge)

  const base = d3
    .sugiyama()
    .nodeSize((each: GraphNode<LayoutNode, LayoutEdge>) => {
      const { breadth, depth } = frameSize(each.data, direction)
      return [breadth, depth] as const
    })
    .gap([node, layer])
  const sugiyama =
    flat.nodes.length > FAST_DAG_SIZE
      ? base.layering(d3.layeringLongestPath()).coord(d3.coordGreedy())
      : base
  sugiyama(graph)

  const centers = new Map<string, XYPosition>()
  for (const each of graph.nodes()) centers.set(each.data.id, orient(each.x, each.y, direction))
  const routes = routesOf(graph.links(), edges, direction)
  return fromCenters(flat.nodes, centers, routes)
}

/** The d3-dag engine (MIT). */
export const dag = syncEngine('dag', layoutDag)
