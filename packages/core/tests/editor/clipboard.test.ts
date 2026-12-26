import { describe, expect, it } from 'vitest'
import { copyElements, pasteElements, type EdgeBase, type NodeBase } from '@spline-ts/core'

const node = (id: string, x: number, y: number, selected = false): NodeBase => ({
  id,
  position: { x, y },
  data: { label: id },
  selected,
})

describe('copy and paste (FR-6)', () => {
  const nodes = [node('a', 0, 0, true), node('b', 200, 100, true), node('c', 400, 0)]
  const edges: EdgeBase[] = [
    { id: 'ab', source: 'a', target: 'b' },
    { id: 'bc', source: 'b', target: 'c' },
  ]

  it('copies the selected nodes and only the edges between them', () => {
    const data = copyElements(nodes, edges)
    expect(data.nodes.map(n => n.id)).toEqual(['a', 'b'])
    expect(data.edges.map(e => e.id)).toEqual(['ab'])
  })

  it('pastes at a point with new ids that are unique, and selects the new nodes', () => {
    const data = copyElements(nodes, edges)
    const pasted = pasteElements(data, { x: 1000, y: 500 }, new Set(['a', 'b', 'c', 'a-1']))
    expect(pasted.nodes.map(n => n.position)).toEqual([
      { x: 1000, y: 500 },
      { x: 1200, y: 600 },
    ])
    const ids = pasted.nodes.map(n => n.id)
    expect(new Set(ids).size).toBe(2)
    for (const id of ids) expect(['a', 'b', 'c', 'a-1']).not.toContain(id)
    expect(pasted.nodes.every(n => n.selected)).toBe(true)
    expect(pasted.edges).toHaveLength(1)
    expect(pasted.edges[0]!.source).toBe(ids[0])
    expect(pasted.edges[0]!.target).toBe(ids[1])
  })

  it('keeps a child with its copied parent, and moves only the top nodes', () => {
    const tree = [node('g', 100, 100, true), { ...node('k', 10, 10, true), parentId: 'g' }]
    const pasted = pasteElements(copyElements(tree, []), { x: 0, y: 0 }, new Set(['g', 'k']))
    expect(pasted.nodes[0]!.position).toEqual({ x: 0, y: 0 })
    expect(pasted.nodes[1]!.position).toEqual({ x: 10, y: 10 })
    expect(pasted.nodes[1]!.parentId).toBe(pasted.nodes[0]!.id)
  })

  it('gives new ids to the edges of each paste', () => {
    const node = (id: string) => ({ id, data: {}, position: { x: 0, y: 0 } })
    const data = { nodes: [node('a'), node('b')], edges: [{ id: 'e', source: 'a', target: 'b' }] }
    const taken = new Set(['a', 'b', 'e'])
    for (let i = 0; i < 3; i++) {
      const pasted = pasteElements(data, { x: 0, y: 0 }, taken)
      for (const { id } of [...pasted.nodes, ...pasted.edges]) {
        expect(taken.has(id)).toBe(false)
        taken.add(id)
      }
    }
    expect(taken.size).toBe(12)
  })
})
