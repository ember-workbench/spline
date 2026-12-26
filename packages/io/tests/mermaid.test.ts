import { describe, expect, it } from 'vitest'
import { ImportLimitError, ParseError, importMermaid } from '@spline-ts/io'

describe('importMermaid: flowcharts', () => {
  it('reads the example of the plan', () => {
    const result = importMermaid('flowchart LR\n  A[Start] --> B{OK?}')
    expect(result.nodes).toMatchObject([
      { id: 'A', type: 'rect', data: { label: 'Start' } },
      { id: 'B', type: 'diamond', data: { label: 'OK?' } },
    ])
    expect(result.edges).toEqual([{ id: 'A-B', source: 'A', target: 'B' }])
    expect(result.direction).toBe('LR')
  })

  it('gives each node the position 0,0 and the unplaced flag', () => {
    const result = importMermaid('flowchart LR\n  A --> B')
    for (const node of result.nodes) {
      expect(node.position).toEqual({ x: 0, y: 0 })
      expect(node.unplaced).toBe(true)
    }
    expect(result.needsLayout).toBe(true)
  })

  it('reads statements on one line with semicolons (FR-9)', () => {
    const result = importMermaid('flowchart LR; A-->B; B-->C')
    expect(result.nodes).toHaveLength(3)
    expect(result.edges).toHaveLength(2)
  })

  it('reads chains and the & operator', () => {
    const result = importMermaid('graph TD\n  A --> B --> C\n  A & B --> D')
    expect(result.edges.map(edge => edge.id)).toEqual(['A-B', 'B-C', 'A-D', 'B-D'])
    expect(result.direction).toBe('TB')
  })

  it.each([
    ['TD', 'TB'],
    ['TB', 'TB'],
    ['BT', 'BT'],
    ['LR', 'LR'],
    ['RL', 'RL'],
  ])('reads the direction %s as %s', (source, direction) => {
    expect(importMermaid(`flowchart ${source}\n  A --> B`).direction).toBe(direction)
  })

  it('maps the node shapes to node types', () => {
    const result = importMermaid(
      [
        'flowchart TD',
        '  a[rect]',
        '  b(round)',
        '  c{diamond}',
        '  d((circle))',
        '  e([stadium])',
        '  f[(cylinder)]',
        '  g{{hexagon}}',
        '  h',
      ].join('\n'),
    )
    expect(result.nodes.map(node => [node.id, node.type])).toEqual([
      ['a', 'rect'],
      ['b', 'round'],
      ['c', 'diamond'],
      ['d', 'circle'],
      ['e', 'stadium'],
      ['f', 'cylinder'],
      ['g', 'hexagon'],
      ['h', 'rect'],
    ])
    expect(result.nodes.find(node => node.id === 'h')?.data.label).toBe('h')
  })

  it('keeps the edge labels in data.label', () => {
    const result = importMermaid('flowchart LR\n  A -- yes --> B\n  A -->|no| C')
    expect(result.edges).toEqual([
      { id: 'A-B', source: 'A', target: 'B', data: { label: 'yes' } },
      { id: 'A-C', source: 'A', target: 'C', data: { label: 'no' } },
    ])
  })

  it('gives a second edge between the same nodes its own id', () => {
    const result = importMermaid('flowchart LR\n  A --> B\n  A --> B')
    expect(result.edges.map(edge => edge.id)).toEqual(['A-B', 'A-B-1'])
  })

  it('makes a group node for each subgraph, before its children', () => {
    const result = importMermaid(
      [
        'flowchart TB',
        '  subgraph outer [Outer]',
        '    subgraph inner [Inner]',
        '      A --> B',
        '    end',
        '    C',
        '  end',
        '  D --> A',
      ].join('\n'),
    )
    const byId = new Map(result.nodes.map(node => [node.id, node]))
    expect(byId.get('outer')).toMatchObject({ type: 'group', data: { label: 'Outer' } })
    expect(byId.get('inner')).toMatchObject({ type: 'group', parentId: 'outer' })
    expect(byId.get('A')?.parentId).toBe('inner')
    expect(byId.get('B')?.parentId).toBe('inner')
    expect(byId.get('C')?.parentId).toBe('outer')
    expect(byId.get('D')?.parentId).toBeUndefined()
    const order = result.nodes.map(node => node.id)
    for (const node of result.nodes) {
      if (node.parentId) expect(order.indexOf(node.parentId)).toBeLessThan(order.indexOf(node.id))
    }
  })

  it('uses an edge to a subgraph as an edge to its group, in the first subgraph of a node', () => {
    const { nodes, edges } = importMermaid(
      [
        'flowchart BT',
        '  subgraph one',
        '    a --> b',
        '  end',
        '  subgraph two[Two]',
        '    a',
        '    c',
        '  end',
        '  c --> one',
      ].join('\n'),
    )
    expect(nodes.map(node => [node.id, node.type, node.data.label, node.parentId])).toEqual([
      ['one', 'group', 'one', undefined],
      ['two', 'group', 'Two', undefined],
      ['a', 'rect', 'a', 'one'],
      ['b', 'rect', 'b', 'one'],
      ['c', 'rect', 'c', 'two'],
    ])
    expect(edges.map(edge => edge.id)).toEqual(['a-b', 'c-one'])
  })

  it('keeps labels as plain text', () => {
    const result = importMermaid('flowchart LR\n  A["<script>alert(1)</script>"] --> B')
    expect(result.nodes[0]?.data.label).toBe('<script>alert(1)</script>')
  })
})

describe('importMermaid: state diagrams', () => {
  const text = [
    'stateDiagram-v2',
    '  [*] --> Still',
    '  Still --> Moving : push',
    '  state Crash {',
    '    [*] --> Broken',
    '    Broken --> [*]',
    '  }',
    '  Moving --> Crash',
    '  Moving --> [*]',
  ].join('\n')

  it('reads the states, the start and the end', () => {
    const result = importMermaid(text)
    const byId = new Map(result.nodes.map(node => [node.id, node]))
    expect(byId.get('Still')).toMatchObject({ type: 'state', data: { label: 'Still' } })
    expect(result.nodes.filter(node => node.type === 'start' && !node.parentId)).toHaveLength(1)
    expect(result.nodes.filter(node => node.type === 'end' && !node.parentId)).toHaveLength(1)
    expect(result.edges.find(edge => edge.source === 'Still')).toMatchObject({
      target: 'Moving',
      data: { label: 'push' },
    })
    expect(result.direction).toBe('TB')
  })

  it('makes a group node for a composite state, before its children', () => {
    const result = importMermaid(text)
    const byId = new Map(result.nodes.map(node => [node.id, node]))
    expect(byId.get('Crash')).toMatchObject({ type: 'group', data: { label: 'Crash' } })
    expect(byId.get('Broken')?.parentId).toBe('Crash')
    const inner = result.nodes.filter(node => node.parentId === 'Crash')
    expect(inner.map(node => node.type).sort()).toEqual(['end', 'start', 'state'])
    const order = result.nodes.map(node => node.id)
    expect(order.indexOf('Crash')).toBeLessThan(order.indexOf('Broken'))
    expect(result.edges.some(edge => edge.source === 'Moving' && edge.target === 'Crash')).toBe(
      true,
    )
  })

  it('gives a state its type when the text declares it after its first transition', () => {
    const { nodes } = importMermaid(
      'stateDiagram-v2\n  a --> f\n  f --> c\n  state f <<fork>>\n  state c <<choice>>\n  state f',
    )
    expect(nodes.map(node => [node.id, node.type])).toEqual([
      ['a', 'state'],
      ['f', 'fork'],
      ['c', 'choice'],
    ])
  })

  it('reads the direction statement', () => {
    expect(importMermaid('stateDiagram-v2\n  direction LR\n  A --> B').direction).toBe('LR')
  })

  it('reads the direction of the diagram only, and the last label of a state', () => {
    const { nodes, edges, direction } = importMermaid(
      [
        'stateDiagram-v2',
        '  a --> b: go',
        '  direction RL',
        '  a: First',
        '  state g {',
        '    direction BT',
        '    [*] --> c',
        '    c --> [*]',
        '  }',
        '  b --> g',
        '  state "Last" as a',
      ].join('\n'),
    )
    expect(direction).toBe('RL')
    expect(nodes.map(node => [node.id, node.type, node.data.label, node.parentId])).toEqual([
      ['a', 'state', 'Last', undefined],
      ['b', 'state', 'b', undefined],
      ['g', 'group', 'g', undefined],
      ['g_start', 'start', '', 'g'],
      ['c', 'state', 'c', 'g'],
      ['g_end', 'end', '', 'g'],
    ])
    expect(edges.map(edge => [edge.id, edge.data?.label])).toEqual([
      ['a-b', 'go'],
      ['g_start-c', undefined],
      ['c-g_end', undefined],
      ['b-g', undefined],
    ])
  })

  it('uses a state description as the label', () => {
    const result = importMermaid('stateDiagram-v2\n  s1 : The first state\n  s1 --> s2')
    expect(result.nodes.find(node => node.id === 's1')?.data.label).toBe('The first state')
  })
})

describe('importMermaid: errors and limits', () => {
  it('tells which diagrams it reads, and keeps the error of the parser', () => {
    const errorOf = (text: string, options?: { maxNodes?: number; maxBytes?: number }): unknown => {
      try {
        return importMermaid(text, options)
      } catch (error) {
        return error
      }
    }
    expect(errorOf('nonsense')).toMatchObject({
      name: 'ParseError',
      message: expect.stringContaining('Spline imports only Mermaid flowcharts'),
    })
    const syntax = errorOf('flowchart TD\n  A -->>> D[\n') as ParseError
    expect(syntax.message).not.toContain('Spline imports only')
    expect(syntax.cause).toBeInstanceOf(Error)
    // pele limits the edges to 10 for each node, and to 5,000 or more.
    const many = `flowchart LR\n${'A-->B\n'.repeat(5001)}`
    expect(errorOf(many, { maxNodes: 3 })).toMatchObject({ limit: 'nodes', max: 3, actual: 4 })
    expect(errorOf('stateDiagram-v2\n a --> b\n b --> c', { maxNodes: 2 })).toMatchObject({
      limit: 'nodes',
      max: 2,
      actual: 3,
    })
    expect(errorOf('stateDiagram-v2\n a --> b', { maxBytes: 5 })).toMatchObject({
      limit: 'bytes',
    })
  })

  it('throws a ParseError with the line and the column of a syntax error (FR-9)', () => {
    const text = 'flowchart TD\n  A --> B\n  B --> C\n  C -->>> D[\n'
    let error: unknown
    try {
      importMermaid(text)
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(ParseError)
    const parseError = error as ParseError
    expect(parseError.line).toBe(4)
    expect(parseError.column).toBeGreaterThanOrEqual(1)
    expect(parseError.message.length).toBeGreaterThan(0)
  })

  it('throws a ParseError for a diagram type that it does not read', () => {
    expect(() => importMermaid('sequenceDiagram\n  A->>B: hi')).toThrow(ParseError)
    expect(() => importMermaid('pie\n  "a": 1')).toThrow(ParseError)
  })

  it('refuses a text above maxBytes', () => {
    const text = `flowchart LR\n${'  A --> B\n'.repeat(20)}`
    expect(() => importMermaid(text, { maxBytes: 50 })).toThrow(ImportLimitError)
  })

  it('refuses a text above 1 MB by default', () => {
    const text = `flowchart LR\n%% ${'x'.repeat(1024 * 1024)}\n  A --> B`
    expect(() => importMermaid(text)).toThrow(ImportLimitError)
  })

  it('refuses more nodes than maxNodes', () => {
    const text = 'flowchart LR\n  A --> B --> C --> D'
    let error: unknown
    try {
      importMermaid(text, { maxNodes: 3 })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(ImportLimitError)
    expect(error).toMatchObject({ limit: 'nodes', max: 3 })
  })
})
