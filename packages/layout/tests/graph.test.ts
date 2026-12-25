// The parts of the graph that the engines share, and the ELK JSON of a graph.
import { describe, expect, it } from 'vitest'
import { fromElkGraph, toElkGraph } from '../src/engines/elk'
import { layoutDag } from '../src/engines/dag'
import { acyclic, fromCenters, layers, topLevel } from '../src/graph'
import type { LayoutEdge } from '../src/index'
import { randomDag } from './graphs'

const nodesOf = (ids: string) => [...ids].map(id => ({ id }))
/** `ab` is the edge from `a` to `b`, with the id `ab`. */
const edgesOf = (pairs: string): LayoutEdge[] =>
  pairs.split(' ').map(pair => ({ id: pair, source: pair[0]!, target: pair[1]! }))
const idsOf = (edges: LayoutEdge[]) => edges.map(edge => edge.id).join(' ')

describe('acyclic()', () => {
  it('takes away the back edges only, and keeps the order', () => {
    const result = (ids: string, pairs: string) => idsOf(acyclic(nodesOf(ids), edgesOf(pairs)))
    expect(result('abcd', 'ab ac bd cd')).toBe('ab ac bd cd')
    expect(result('abc', 'ca ab bc')).toBe('ab bc')
    expect(result('bac', 'ab bc ca')).toBe('bc ca')
    expect(result('ab', 'aa ab ba')).toBe('ab')
    expect(result('abc', 'ab bc cb')).toBe('ab bc')
    expect(result('ab', 'ab bb')).toBe('ab')
    // Two cycles that share a node, and a part that starts later.
    expect(result('abcde', 'ab ba ac ca de ed')).toBe('ab ac de')
    // An end that is not in the list.
    expect(result('ab', 'ax xa ab')).toBe('ax xa ab')
  })
})

describe('layers()', () => {
  it('gives the length of the longest path to each node', () => {
    const result = (ids: string, pairs: string) =>
      Object.fromEntries(layers(nodesOf(ids), edgesOf(pairs)))
    expect(result('abcd', 'ab bc ac cd')).toEqual({ a: 0, b: 1, c: 2, d: 3 })
    expect(result('dcba', 'ab bc ac cd')).toEqual({ a: 0, b: 1, c: 2, d: 3 })
    expect(result('abx', 'ab ab')).toEqual({ a: 0, b: 1, x: 0 })
    expect(result('abc', 'ab ac cb')).toEqual({ a: 0, b: 2, c: 1 })
    expect(result('abcde', 'ad ab bc cd de')).toEqual({ a: 0, b: 1, c: 2, d: 3, e: 4 })
    // No node of a cycle gets a layer.
    expect(result('abc', 'bc cb')).toEqual({ a: 0 })
    // An edge from a node that is not in the list still counts for its target.
    expect(result('ab', 'xb ab')).toEqual({ a: 0, b: 1 })
  })
})

describe('topLevel()', () => {
  it('connects an edge of a child to its top ancestor, one time for each pair', () => {
    const nodes = [
      { id: 'g' },
      { id: 'c', parentId: 'g' },
      { id: 'd', parentId: 'c' },
      { id: 'a' },
      { id: 'o', parentId: 'gone' },
    ]
    const edges = edgesOf('ad ac da cd aa ao xa ax')
    expect(topLevel(nodes, edges)).toEqual({
      nodes: [{ id: 'g' }, { id: 'a' }, { id: 'o', parentId: 'gone' }],
      edges: [
        { id: 'ad', source: 'a', target: 'g' },
        { id: 'da', source: 'g', target: 'a' },
        { id: 'ao', source: 'a', target: 'o' },
      ],
    })
  })

  it('ends for nodes that are the parent of each other', () => {
    const nodes = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ]
    expect(topLevel(nodes, []).nodes).toEqual(nodes)
  })
})

describe('fromCenters()', () => {
  it('moves the smallest corner to 0, 0, with the points of the edges', () => {
    const nodes = [
      { id: 'a', width: 10, height: 20 },
      { id: 'b', width: 30, height: 40 },
      { id: 'none' },
    ]
    const centers = new Map([
      ['a', { x: 0, y: 0 }],
      ['b', { x: 100, y: 5 }],
    ])
    const result = fromCenters(nodes, centers, new Map([['e', [{ x: 1, y: 2 }]]]))
    expect(Object.fromEntries(result.positions)).toEqual({ a: { x: 0, y: 5 }, b: { x: 90, y: 0 } })
    expect(result.edges.get('e')).toEqual([{ x: 6, y: 17 }])
    expect(fromCenters(nodes, new Map()).positions.size).toBe(0)
  })
})

describe('toElkGraph()', () => {
  it('nests the children, and keeps a child of an unknown parent at the top', () => {
    const nodes = [
      { id: 'c', parentId: 'g', width: 1, height: 2 },
      { id: 'g', width: 3, height: 4 },
      { id: 'o', parentId: 'gone', width: 5, height: 6 },
    ]
    const graph = toElkGraph(nodes, edgesOf('gc xc'), {
      engine: 'elk',
      direction: 'UP',
      spacing: { node: 7, layer: 8 },
      elkOptions: { mine: '1' },
    })
    expect(graph.children).toEqual([
      { id: 'g', width: 3, height: 4, children: [{ id: 'c', width: 1, height: 2 }] },
      { id: 'o', width: 5, height: 6 },
    ])
    expect(graph.edges).toEqual([{ id: 'gc', sources: ['g'], targets: ['c'] }])
    expect(graph.layoutOptions).toMatchObject({
      'elk.direction': 'UP',
      'elk.spacing.nodeNode': '7',
      'elk.layered.spacing.nodeNodeBetweenLayers': '8',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      mine: '1',
    })
    const flat = toElkGraph([{ id: 'a' }], [], { engine: 'elk' })
    expect(flat.layoutOptions).not.toHaveProperty(['elk.hierarchyHandling'])
  })
})

describe('fromElkGraph()', () => {
  const nodes = [
    { id: 'g', width: 10, height: 20 },
    { id: 'c', width: 1, height: 1 },
  ]
  const child = { id: 'c', x: 3, y: 4, width: 9, height: 9 }

  it('gives the positions, also of the children, and 0 for a missing one', () => {
    const result = fromElkGraph({ id: 'r', children: [{ id: 'g', children: [child] }] }, nodes)
    expect(Object.fromEntries(result.positions)).toEqual({ g: { x: 0, y: 0 }, c: { x: 3, y: 4 } })
  })

  it('gives the size of a known group with another size, and of no other node', () => {
    const sizes = (group: object) =>
      Object.fromEntries(
        fromElkGraph({ id: 'r', children: [{ id: 'g', children: [child], ...group }] }, nodes)
          .sizes,
      )
    expect(sizes({ width: 10, height: 20 })).toEqual({})
    expect(sizes({ width: 11, height: 20 })).toEqual({ g: { width: 11, height: 20 } })
    expect(sizes({ width: 10, height: 21 })).toEqual({ g: { width: 10, height: 21 } })
    expect(sizes({})).toEqual({ g: { width: 0, height: 0 } })
    expect(sizes({ width: 11, height: 20, children: [] })).toEqual({})
    expect(sizes({ id: 'unknown', width: 11, height: 20 })).toEqual({})
  })

  it('joins the sections of a route, of the root and of a child', () => {
    const at = (x: number) => ({ x, y: 0 })
    const result = fromElkGraph(
      {
        id: 'r',
        edges: [
          {
            id: 'e',
            sources: [],
            targets: [],
            sections: [
              { startPoint: at(1), bendPoints: [at(2), at(3)], endPoint: at(4) },
              { startPoint: at(5), endPoint: at(6) },
            ],
          },
          { id: 'none', sources: [], targets: [] },
        ],
        children: [
          {
            id: 'g',
            edges: [
              {
                id: 'inner',
                sources: [],
                targets: [],
                sections: [{ startPoint: at(7), endPoint: at(8) }],
              },
            ],
          },
        ],
      },
      nodes,
    )
    const route = (id: string) => result.edges.get(id)?.map(point => point.x)
    expect(route('e')).toEqual([1, 2, 3, 4, 5, 6])
    expect(route('none')).toEqual([])
    expect(route('inner')).toEqual([7, 8])
    expect([...result.edges.keys()]).toEqual(['inner', 'e', 'none'])
  })
})

describe('layoutDag()', () => {
  it('gives no route for an edge to a child, for a back edge and for a repeated pair', () => {
    const nodes = [{ id: 'a' }, { id: 'g' }, { id: 'c', parentId: 'g' }, { id: 'b' }]
    const edges = [
      ...edgesOf('ac ab ba'),
      { id: 'again', source: 'a', target: 'b' },
      { id: 'top', source: 'g', target: 'b' },
    ]
    const result = layoutDag(nodes, edges, { engine: 'dag' })
    expect([...result.edges.keys()].sort()).toEqual(['ab', 'top'])
  })

  it('uses the fast operators above 100 nodes', () => {
    const { nodes, edges } = randomDag(101, 5)
    expect(layoutDag(nodes, edges, { engine: 'dag' }).positions.size).toBe(101)
  })
})
