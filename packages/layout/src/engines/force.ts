// The d3-force adapter (ISC): a force layout of the top nodes, with a fixed count of ticks and a
// seeded random source, so the same input gives the same result.
import * as d3 from 'd3-force'
import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force'
import type { XYPosition } from '@spline-ts/core'
import {
  acyclic,
  emptyResult,
  frameSize,
  fromCenters,
  layers,
  orient,
  resolve,
  topLevel,
} from '../graph'
import { syncEngine } from './sync'
import type { LayoutEdge, LayoutNode, LayoutOptions, LayoutResult } from '../types'

/** The count of ticks of the simulation. */
export const FORCE_TICKS = 300

interface Body extends SimulationNodeDatum {
  id: string
  /** The size in the frame of a downward layout. */
  breadth: number
  depth: number
  layer: number
}

/** A linear congruential generator in [0, 1), the one that d3-force uses by default. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (1664525 * state + 1013904223) % 4294967296
    return state / 4294967296
  }
}

/** True when the space between the centers of two bodies is less than their sizes and the gap. */
function overlap(a: Body, b: Body, gap: number): boolean {
  const across = (a.breadth + b.breadth) / 2 + gap
  const along = (a.depth + b.depth) / 2 + gap
  return Math.abs(a.x! - b.x!) < across && Math.abs(a.y! - b.y!) < along
}

/** Moves a body one time past each placed body that it overlaps. True when it moved. */
function moveAway(body: Body, placed: readonly Body[], gap: number): boolean {
  let moved = false
  for (const other of placed) {
    if (!overlap(body, other, gap)) continue
    // The sum can round down. Then the two still seem to overlap after the move, and without
    // this test the body moves to the same place for ever.
    const x = other.x! + ((body.breadth + other.breadth) / 2 + gap)
    if (x <= body.x!) continue
    body.x = x
    moved = true
  }
  return moved
}

/**
 * Moves the bodies across the layers until no two overlap. Each body in order of `x` goes to the
 * first free place at or after its position, so the result has no overlap.
 */
function separate(bodies: Body[], gap: number): void {
  const placed: Body[] = []
  for (const body of [...bodies].sort((a, b) => a.x! - b.x! || a.y! - b.y!)) {
    while (moveAway(body, placed, gap));
    placed.push(body)
  }
}

/** Runs the simulation: it moves the bodies. A force pulls each body to its layer. */
function simulate(
  bodies: Body[],
  edges: readonly LayoutEdge[],
  { node, layer }: { node: number; layer: number },
): void {
  const depth = Math.max(...bodies.map(body => body.depth))
  const radius = (body: Body) => Math.hypot(body.breadth, body.depth) / 2 + node / 2
  const links: SimulationLinkDatum<Body>[] = edges.map(edge => ({
    source: edge.source,
    target: edge.target,
  }))
  d3.forceSimulation(bodies)
    .randomSource(seeded(42))
    .force(
      'link',
      d3
        .forceLink<Body, SimulationLinkDatum<Body>>(links)
        .id(body => body.id)
        .distance(depth + layer),
    )
    .force('charge', d3.forceManyBody<Body>().strength(-200))
    .force('collide', d3.forceCollide<Body>(radius).iterations(2))
    .force('layer', d3.forceY<Body>(body => body.layer * (depth + layer)).strength(0.5))
    .force('center', d3.forceX<Body>(0).strength(0.02))
    .stop()
    .tick(FORCE_TICKS)
}

/** Lays out the top nodes with d3-force. A force pulls each node to its layer. */
export function layoutForce(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  options: LayoutOptions,
): LayoutResult {
  options.signal?.throwIfAborted()
  const flat = topLevel(nodes, edges)
  if (flat.nodes.length === 0) return emptyResult()
  const { direction, node, layer } = resolve(options)

  const layerOf = layers(flat.nodes, acyclic(flat.nodes, flat.edges))
  const bodies: Body[] = flat.nodes.map(each => ({
    id: each.id,
    ...frameSize(each, direction),
    layer: layerOf.get(each.id) ?? 0,
  }))
  simulate(bodies, flat.edges, { node, layer })

  separate(bodies, node / 2)
  const centers = new Map<string, XYPosition>()
  for (const body of bodies) centers.set(body.id, orient(body.x!, body.y!, direction))
  return fromCenters(flat.nodes, centers)
}

/** The d3-force engine (ISC): 300 ticks with a seeded random source. */
export const force = syncEngine('force', layoutForce)
