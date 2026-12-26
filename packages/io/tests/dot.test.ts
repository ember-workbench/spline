import { describe, expect, it } from 'vitest'
import { ImportLimitError, ParseError, importDot } from '@spline-ts/io'

describe('importDot', () => {
  it('reads the nodes and the edges of a digraph', () => {
    const result = importDot(
      'digraph G {\n  a [label="Start"];\n  a -> b;\n  b -> c [label="next"];\n}',
    )
    expect(result.nodes.map(node => node.id)).toEqual(['a', 'b', 'c'])
    expect(result.nodes[0]).toMatchObject({ id: 'a', data: { label: 'Start' }, unplaced: true })
    expect(result.nodes[1]?.data.label).toBe('b')
    expect(result.edges).toEqual([
      { id: 'a-b', source: 'a', target: 'b' },
      { id: 'b-c', source: 'b', target: 'c', data: { label: 'next' } },
    ])
    expect(result.needsLayout).toBe(true)
  })

  it('reads an undirected graph and edge chains', () => {
    const result = importDot('graph { a -- b -- c }')
    expect(result.edges.map(edge => edge.id)).toEqual(['a-b', 'b-c'])
  })

  it('reads a group of targets', () => {
    const result = importDot('digraph { a -> { b c } }')
    expect(result.edges.map(edge => edge.id)).toEqual(['a-b', 'a-c'])
  })

  it('maps the shape to the node type', () => {
    const result = importDot(
      'digraph { a [shape=box]; b [shape=circle]; c [shape=diamond]; d; e [shape=record] }',
    )
    expect(result.nodes.map(node => node.type)).toEqual([
      'rect',
      'circle',
      'diamond',
      'ellipse',
      'record',
    ])
  })

  it('applies the node defaults of the scope', () => {
    const result = importDot('digraph { node [shape=box]; a; b [shape=circle] }')
    expect(result.nodes.map(node => node.type)).toEqual(['rect', 'circle'])
  })

  it('reads pos, width and height (points and inches, y up)', () => {
    const result = importDot('digraph { a [pos="100,50", width=1, height=0.5] }')
    expect(result.nodes[0]).toMatchObject({
      position: { x: 100 - 36, y: -50 - 18 },
      width: 72,
      height: 36,
    })
    expect(result.nodes[0]?.unplaced).toBeUndefined()
    expect(result.needsLayout).toBe(false)
  })

  it('reads rankdir as the direction', () => {
    expect(importDot('digraph { rankdir=LR; a -> b }').direction).toBe('LR')
    expect(importDot('digraph { graph [rankdir=BT]; a -> b }').direction).toBe('BT')
    expect(importDot('digraph { a -> b }').direction).toBe('TB')
  })

  it('keeps the ports as handles', () => {
    const result = importDot('digraph { a:out -> b:in }')
    expect(result.edges[0]).toMatchObject({ sourceHandle: 'out', targetHandle: 'in' })
  })

  it('makes a group node for each cluster', () => {
    const result = importDot(
      [
        'digraph {',
        '  subgraph cluster_outer {',
        '    label="Outer";',
        '    subgraph cluster_inner { a; b }',
        '    c',
        '  }',
        '  subgraph plain { d }',
        '  d -> a',
        '}',
      ].join('\n'),
    )
    const byId = new Map(result.nodes.map(node => [node.id, node]))
    expect(byId.get('cluster_outer')).toMatchObject({ type: 'group', data: { label: 'Outer' } })
    expect(byId.get('cluster_inner')).toMatchObject({ type: 'group', parentId: 'cluster_outer' })
    expect(byId.get('a')?.parentId).toBe('cluster_inner')
    expect(byId.get('c')?.parentId).toBe('cluster_outer')
    expect(byId.get('d')?.parentId).toBeUndefined()
    expect(byId.has('plain')).toBe(false)
    const order = result.nodes.map(node => node.id)
    for (const node of result.nodes) {
      if (node.parentId) expect(order.indexOf(node.parentId)).toBeLessThan(order.indexOf(node.id))
    }
  })

  it('keeps labels as plain text', () => {
    const result = importDot('digraph { a [label="<script>x</script>"] }')
    expect(result.nodes[0]?.data.label).toBe('<script>x</script>')
  })

  it('throws a ParseError with the line and the column of a syntax error', () => {
    let error: unknown
    try {
      importDot('digraph {\n  a -> b;\n  c -> ;\n}')
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(ParseError)
    expect(error).toMatchObject({ line: 3 })
    expect((error as ParseError).column).toBeGreaterThanOrEqual(1)
  })

  it('gives an id to each of many edges between the same nodes in a short time', () => {
    const count = 15_000
    const start = performance.now()
    const { edges } = importDot(`digraph { ${'a -> b;'.repeat(count)} }`)
    expect(performance.now() - start).toBeLessThan(3000)
    expect(edges.slice(0, 3).map(edge => edge.id)).toEqual(['a-b', 'a-b-1', 'a-b-2'])
    expect(edges.at(-1)?.id).toBe(`a-b-${count - 1}`)
    expect(new Set(edges.map(edge => edge.id)).size).toBe(count)
  })

  it('does not use the id of another pair for a second edge', () => {
    const { edges } = importDot('digraph { a -> "b-1"; a -> b; a -> b; a -> b; a -> "b-1" }')
    expect(edges.map(edge => edge.id)).toEqual(['a-b-1', 'a-b', 'a-b-2', 'a-b-3', 'a-b-1-1'])
  })

  it('refuses a text above maxBytes and more nodes than maxNodes', () => {
    expect(() => importDot('digraph { a -> b }', { maxBytes: 5 })).toThrow(ImportLimitError)
    expect(() => importDot('digraph { a -> b -> c }', { maxNodes: 2 })).toThrow(ImportLimitError)
  })

  it('scopes the attributes of the graph and of its subgraphs', () => {
    const { nodes, edges, direction } = importDot(`digraph {
      // A comment of the graph.
      label="the graph"; edge [shape=box]; graph [rankdir=LR, label=x]; rankdir=nowhere
      a
      subgraph { rankdir=TB; node [shape=box]; label="plain"; b }
      subgraph cluster_x { graph [label="X", rankdir=TB]; node [shape=diamond]; c; a [label=A] }
      subgraph other { d }
      e:q:s -> { f:p; g } -> h [label=""]
    }`)
    expect(direction).toBe('LR')
    expect(nodes.map(node => [node.id, node.type, node.data.label, node.parentId])).toEqual([
      ['a', 'ellipse', 'A', undefined],
      ['b', 'rect', 'b', undefined],
      ['cluster_x', 'group', 'X', undefined],
      ['c', 'diamond', 'c', 'cluster_x'],
      ['d', 'ellipse', 'd', undefined],
      ['e', 'ellipse', 'e', undefined],
      ['f', 'ellipse', 'f', undefined],
      ['g', 'ellipse', 'g', undefined],
      ['h', 'ellipse', 'h', undefined],
    ])
    expect(edges).toStrictEqual([
      { id: 'e-f', source: 'e', target: 'f', sourceHandle: 'q', targetHandle: 'p' },
      { id: 'e-g', source: 'e', target: 'g', sourceHandle: 'q' },
      { id: 'f-h', source: 'f', target: 'h', sourceHandle: 'p' },
      { id: 'g-h', source: 'g', target: 'h' },
    ])
  })

  it('reads a compass point as the handle', () => {
    const { edges } = importDot('digraph { a:ne -> b:sw }')
    expect(edges[0]).toMatchObject({ sourceHandle: 'ne', targetHandle: 'sw' })
  })

  it('uses the default size of Graphviz for pos, and skips a value that is not a number', () => {
    const { nodes } = importDot(`digraph {
      a [pos="100,50!"]
      b [pos="100,50", width=1, height=2, label="\\N"]
      c [pos="100,x", width=wide, height=" "]
      d [pos="x,1", width=Infinity]
      e [pos="7"]
    }`)
    expect(nodes).toStrictEqual([
      { id: 'a', type: 'ellipse', position: { x: 73, y: -68 }, data: { label: 'a' } },
      {
        id: 'b',
        type: 'ellipse',
        position: { x: 64, y: -122 },
        data: { label: 'b' },
        width: 72,
        height: 144,
      },
      ...['c', 'd', 'e'].map(id => ({
        id,
        type: 'ellipse',
        position: { x: 0, y: 0 },
        data: { label: id },
        unplaced: true,
      })),
    ])
  })
})
