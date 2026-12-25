// The parts of d3-dag, d3-hierarchy and d3-force that the shared checks do not cover.
import { describe, expect, it } from 'vitest'
import { layout, type LayoutEngine } from '@spline-ts/layout'
import { dag } from '@spline-ts/layout/dag'
import { tree } from '@spline-ts/layout/tree'
import { force } from '@spline-ts/layout/force'
import { center, chain, diamond, overlaps, randomDag } from './graphs'

describe('layout() with dag', () => {
  it('gives the points of each edge, from the source to the target', async () => {
    const { nodes, edges } = diamond()
    const result = await layout(nodes, edges, { engine: dag })
    expect([...result.edges.keys()].sort()).toEqual(['a-b', 'a-c', 'b-d', 'c-d'])
    const route = result.edges.get('a-b')!
    expect(route[0]).toEqual(center(result, nodes[0]!))
    expect(route.at(-1)).toEqual(center(result, nodes[1]!))
  })

  it('lays out a graph with a cycle', async () => {
    const { nodes, edges } = chain()
    const result = await layout(nodes, [...edges, { id: 'c-a', source: 'c', target: 'a' }], {
      engine: dag,
    })
    expect(result.positions.size).toBe(3)
    expect(overlaps(nodes, result)).toEqual([])
  })
})

describe('layout() with tree', () => {
  it('puts several roots side by side, in one layer', async () => {
    const nodes = ['a', 'b', 'a1', 'b1'].map(id => ({ id, width: 100, height: 40 }))
    const edges = [
      { id: 'a-a1', source: 'a', target: 'a1' },
      { id: 'b-b1', source: 'b', target: 'b1' },
    ]
    const result = await layout(nodes, edges, { engine: tree })
    expect(result.positions.get('a')!.y).toBe(result.positions.get('b')!.y)
    expect(result.positions.get('a1')!.y).toBeGreaterThan(result.positions.get('a')!.y)
    expect(overlaps(nodes, result)).toEqual([])
    expect(result.edges.size).toBe(0)
  })

  it('uses the first parent of a node with two parents, and survives a cycle', async () => {
    const { nodes, edges } = diamond()
    const result = await layout(nodes, [...edges, { id: 'd-a', source: 'd', target: 'a' }], {
      engine: tree,
    })
    expect(result.positions.size).toBe(4)
    expect(result.positions.get('d')!.y).toBeGreaterThan(result.positions.get('b')!.y)
    expect(overlaps(nodes, result)).toEqual([])
  })
})

describe('layout() with force', () => {
  it('gives no edge routes', async () => {
    const { nodes, edges } = diamond()
    const result = await layout(nodes, edges, { engine: force })
    expect(result.edges.size).toBe(0)
  })

  // Without the fix, this call never ends: the position of a node rounds down, so the node
  // overlaps the same neighbour again after each move.
  it('ends when a node touches its neighbour after the sum of the position rounds down', async () => {
    const { nodes, edges } = randomDag(30, 71, 3)
    const wide = nodes.map(node => ({
      id: node.id,
      width: node.measured!.width! * 4,
      height: node.measured!.height!,
    }))
    const result = await layout(wide, edges, { engine: force, spacing: { node: 0 } })
    expect(overlaps(wide, result)).toEqual([])
  })
})

describe.each<LayoutEngine>([dag, tree, force])('the sub-flows of $name', engine => {
  it('moves only the top nodes, and an edge to a child counts for its group', async () => {
    const nodes = [
      { id: 'a', width: 100, height: 40 },
      { id: 'group', width: 300, height: 200 },
      { id: 'child', parentId: 'group', width: 100, height: 40 },
      { id: 'grandchild', parentId: 'child', width: 50, height: 20 },
    ]
    const edges = [{ id: 'a-grandchild', source: 'a', target: 'grandchild' }]
    const result = await layout(nodes, edges, { engine })
    expect([...result.positions.keys()].sort()).toEqual(['a', 'group'])
    expect(center(result, nodes[1]!).y).toBeGreaterThan(center(result, nodes[0]!).y)
    expect(overlaps(nodes.slice(0, 2), result)).toEqual([])
  })
})
