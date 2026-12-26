// WI-19: the layout of a statechart (room for the labels and the headers), and the paths of its
// transitions.
import { describe, expect, it } from 'vitest'
import { Position } from '@spline-ts/core'
import type { LayoutEngine } from '@spline-ts/layout'
import { machineGraph, withSpans } from '../src/switchyard/convert.ts'
import { transitionGeometry } from '../src/switchyard/geometry.ts'
import { HEADER_HEIGHT, LABEL_MARGIN, layoutStatechart } from '../src/switchyard/layout.ts'

const CONFIG = {
  initial: 'a',
  states: {
    a: { on: { go: { target: 'g' } } },
    g: { initial: 'x', states: { x: { on: { back: { target: 'a' } } } } },
  },
}

interface Seen {
  widths: Map<string, number>
  heights: Map<string, number>
}

const seenSizes = (): Seen => ({ widths: new Map(), heights: new Map() })

/** An engine that puts each node at (10, 20), and makes the group 300 by 100. */
function fakeEngine(seen: Seen): LayoutEngine {
  return {
    name: 'fake',
    layout: nodes => {
      for (const node of nodes) {
        seen.widths.set(node.id, node.width ?? 0)
        seen.heights.set(node.id, node.height ?? 0)
      }
      return Promise.resolve({
        positions: new Map(nodes.map(node => [node.id, { x: 10, y: 20 }])),
        edges: new Map(),
        sizes: new Map([['g', { width: 300, height: 100 }]]),
      })
    },
  }
}

describe('layoutStatechart', () => {
  it('gives each state a margin for the labels, sizes the groups, and makes room for the headers', async () => {
    const seen = seenSizes()
    const graph = machineGraph(CONFIG)
    const { nodes, edges } = await layoutStatechart(graph, { engine: fakeEngine(seen) })
    const a = nodes.find(node => node.id === 'a')!
    // The engine gets a state that is wider by a margin on each side along the layout.
    expect(seen.widths.get('a')).toBe(a.width! + 2 * LABEL_MARGIN)
    expect(seen.widths.get('g')).toBe(graph.nodes.find(node => node.id === 'g')!.width)
    // The state is in the middle of its slot.
    expect(a.position).toEqual({ x: 10 + LABEL_MARGIN, y: 20 })
    const g = nodes.find(node => node.id === 'g')!
    expect([g.width, g.height]).toEqual([300, 100 + HEADER_HEIGHT + 16])
    expect(nodes.find(node => node.id === 'g.x')?.position).toEqual({
      x: 10 + LABEL_MARGIN,
      y: 20 + HEADER_HEIGHT,
    })
    expect(edges.find(edge => edge.source === 'g.x')?.data).toMatchObject({
      sourceSpan: 18,
      targetSpan: 18,
    })
  })

  it('puts the margin on the top and the bottom for a layout down', async () => {
    const seen = seenSizes()
    const graph = machineGraph(CONFIG, { direction: 'DOWN' })
    const { nodes } = await layoutStatechart(graph, {
      engine: fakeEngine(seen),
      direction: 'DOWN',
    })
    const a = nodes.find(node => node.id === 'a')!
    expect(seen.widths.get('a')).toBe(a.width)
    expect(seen.heights.get('a')).toBe(a.height! + 2 * LABEL_MARGIN)
    expect(nodes.find(node => node.id === 'g.x')?.position).toEqual({
      x: 10,
      y: 20 + LABEL_MARGIN + HEADER_HEIGHT,
    })
  })
})

describe('withSpans', () => {
  it('gives half the size of each end across the layout', () => {
    const graph = machineGraph(CONFIG)
    const sized = graph.nodes.map(node =>
      node.id === 'g' ? { ...node, width: 300, height: 120 } : node,
    )
    const right = withSpans(graph.edges, sized, 'RIGHT').find(edge => edge.target === 'g')
    expect([right?.data?.sourceSpan, right?.data?.targetSpan]).toEqual([18, 60])
    const down = withSpans(graph.edges, sized, 'DOWN').find(edge => edge.target === 'g')
    expect(down?.data?.targetSpan).toBe(150)
  })
})

describe('transitionGeometry', () => {
  it('draws a forward transition as a curve that ends at the base of the arrowhead', () => {
    const g = transitionGeometry(0, 0, Position.Right, 100, 0, Position.Left, false)
    expect(g.path.startsWith('M0,0 C')).toBe(true)
    expect(g.path.endsWith(' 92,0')).toBe(true)
    expect(g.arrow).toBe('100,0 92,-4 92,4')
    expect([g.labelX, g.labelY]).toEqual([46, 0])
  })

  it('draws a transition back against the layout under both nodes, at right angles', () => {
    const g = transitionGeometry(200, 0, Position.Right, 0, 10, Position.Left, false, {
      source: 18,
      target: 30,
    })
    // Out of the source, down past the larger node, back, and up into the target.
    expect(g.path).toBe('M200,0 L222,0 L222,62 L-30,62 L-30,10 L-8,10')
    expect([g.labelX, g.labelY]).toEqual([96, 62])
  })

  it('draws a transition back in a layout down beside both nodes', () => {
    const g = transitionGeometry(0, 100, Position.Bottom, 0, 0, Position.Top, false, {
      source: 40,
      target: 40,
    })
    expect(g.path).toBe('M0,100 L0,122 L62,122 L62,-30 L0,-30 L0,-8')
  })

  it('draws a transition to its own state as a loop over the node', () => {
    const g = transitionGeometry(100, 0, Position.Right, 0, 0, Position.Left, true)
    expect(g.path).toBe('M100,0 C146,-46 -54,-46 -8,0')
    expect(g.labelY).toBeLessThan(0)
  })

  it('draws the loop, its label and its arrowhead on the sides of a layout down and up', () => {
    const right = transitionGeometry(100, 20, Position.Right, 0, 20, Position.Left, true)
    expect(right).toEqual({
      path: 'M100,20 C146,-26 -54,-26 -8,20',
      labelX: 46,
      labelY: -24.5,
      arrow: '0,20 -8,16 -8,24',
    })
    const down = transitionGeometry(50, 40, Position.Bottom, 50, 0, Position.Top, true)
    expect(down).toEqual({
      path: 'M50,40 C96,86 96,-54 50,-8',
      labelX: 94.5,
      labelY: 16,
      arrow: '50,0 46,-8 54,-8',
    })
    const up = transitionGeometry(50, 0, Position.Top, 50, 40, Position.Bottom, true)
    expect(up).toEqual({
      path: 'M50,0 C96,-46 96,94 50,48',
      labelX: 94.5,
      labelY: 24,
      arrow: '50,40 54,48 46,48',
    })
  })

  it('gives a transition back 18 on each side when the sizes are not known', () => {
    const g = transitionGeometry(200, 50, Position.Right, 0, 10, Position.Left, false)
    expect(g.path).toBe('M200,50 L222,50 L222,90 L-30,90 L-30,10 L-8,10')
    const up = transitionGeometry(0, 0, Position.Top, 5, 100, Position.Bottom, false, {
      source: 90,
    })
    expect(up.path).toBe('M0,0 L0,-22 L112,-22 L112,130 L5,130 L5,108')
  })

  it('draws a curve when the target is beside the source', () => {
    const g = transitionGeometry(0, 0, Position.Right, 0, 50, Position.Left, false)
    expect(g.path).toContain(' C')
  })
})
