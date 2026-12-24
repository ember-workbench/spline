import { describe, expect, it } from 'vitest'
import { sankeyLayout } from '../src/layout/sankey.ts'

// The FR-11 data: 6 nodes and 8 links.
const NODES = [
  { id: 'solar', name: 'Solar' },
  { id: 'wind', name: 'Wind' },
  { id: 'grid', name: 'Grid' },
  { id: 'battery', name: 'Battery' },
  { id: 'homes', name: 'Homes' },
  { id: 'industry', name: 'Industry' },
]
const LINKS = [
  { source: 'solar', target: 'grid', value: 30 },
  { source: 'solar', target: 'battery', value: 10 },
  { source: 'wind', target: 'grid', value: 50 },
  { source: 'wind', target: 'battery', value: 5 },
  { source: 'grid', target: 'homes', value: 45 },
  { source: 'grid', target: 'industry', value: 35 },
  { source: 'battery', target: 'homes', value: 12 },
  { source: 'battery', target: 'industry', value: 3 },
]

describe('sankeyLayout', () => {
  const layout = sankeyLayout(NODES, LINKS, { width: 600, height: 400 })

  it('gives each link a width in proportion to its value', () => {
    expect(layout.links).toHaveLength(8)
    const ratios = layout.links.map(link => link.width / link.value)
    for (const ratio of ratios) expect(ratio).toBeCloseTo(ratios[0]!, 6)
    expect(ratios[0]).toBeGreaterThan(0)
  })

  it('gives each node its total: the larger of what comes in and what goes out', () => {
    const totals = Object.fromEntries(layout.nodes.map(node => [node.id, node.value]))
    expect(totals).toEqual({
      solar: 40,
      wind: 55,
      grid: 80,
      battery: 15,
      homes: 57,
      industry: 38,
    })
    expect(layout.nodes.map(node => node.name)).toEqual([
      'Solar',
      'Wind',
      'Grid',
      'Battery',
      'Homes',
      'Industry',
    ])
  })

  it('keeps the nodes in the box, in columns from the sources to the sinks', () => {
    for (const node of layout.nodes) {
      expect(node.x0).toBeGreaterThanOrEqual(-1e-6)
      expect(node.x1).toBeLessThanOrEqual(600 + 1e-6)
      expect(node.y0).toBeGreaterThanOrEqual(-1e-6)
      expect(node.y1).toBeLessThanOrEqual(400 + 1e-6)
    }
    const x = Object.fromEntries(layout.nodes.map(node => [node.id, node.x0]))
    expect(x['solar']).toBe(0)
    expect(x['grid']!).toBeGreaterThan(x['solar']!)
    expect(x['homes']!).toBeGreaterThan(x['grid']!)
  })

  it('draws each link from its source node to its target node', () => {
    const byId = new Map(layout.nodes.map(node => [node.id, node]))
    for (const link of layout.links) {
      const numbers = (link.path.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number)
      expect(numbers[0]).toBeCloseTo(byId.get(link.source)!.x1, 6)
      expect(numbers[numbers.length - 2]).toBeCloseTo(byId.get(link.target)!.x0, 6)
    }
  })

  it('gives the nodes the chart colors in turn, or their own color', () => {
    const colored = sankeyLayout(
      [{ id: 'a', color: 'red' }, { id: 'b' }],
      [{ source: 'a', target: 'b', value: 1 }],
      { width: 100, height: 100 },
    )
    expect(colored.nodes.map(node => node.color)).toEqual(['red', 'var(--spline-chart-2)'])
    expect(colored.nodes.map(node => node.name)).toEqual(['a', 'b'])
  })

  it('stops a link to a node that does not exist', () => {
    expect(() =>
      sankeyLayout([{ id: 'a' }], [{ source: 'a', target: 'nope', value: 1 }], {
        width: 100,
        height: 100,
      }),
    ).toThrow('sankey: the link a -> nope has no node nope')
  })

  it('gives an empty layout for no node', () => {
    expect(sankeyLayout([], [], { width: 100, height: 100 })).toEqual({ nodes: [], links: [] })
  })

  it('gives finite numbers and an empty path when nothing flows', () => {
    const { nodes, links } = sankeyLayout(
      [{ id: 'a' }, { id: 'b' }],
      [{ source: 'a', target: 'b', value: 0 }],
      { width: 100, height: 100 },
    )
    for (const node of nodes)
      for (const value of [node.x0, node.y0, node.x1, node.y1, node.value])
        expect(value).toSatisfy(Number.isFinite)
    expect(links.map(link => [link.width, link.path])).toEqual([[0, '']])
    const alone = sankeyLayout([{ id: 'a' }], [], { width: 100, height: 100 }).nodes[0]!
    for (const value of [alone.x0, alone.y0, alone.x1, alone.y1])
      expect(value).toSatisfy(Number.isFinite)
  })
})
