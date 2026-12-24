// The geometry of the layout animation: the targets of nodes in groups, and the frames.
import { describe, expect, it } from 'vitest'
import type { NodeBase, XYPosition } from '@spline-ts/core'
import { FlowState } from '../src/flow-state.ts'
import { absoluteTargets, movesTo, positionsAt } from '../src/layout-animation.ts'

const node = (id: string, x: number, y: number, parentId?: string): NodeBase => ({
  id,
  data: {},
  position: { x, y },
  ...(parentId ? { parentId } : {}),
})

const lookupOf = (...nodes: NodeBase[]) => {
  const state = new FlowState()
  state.setNodes(nodes)
  return state.store.nodeLookup
}

const at = (x: number, y: number): XYPosition => ({ x, y })

describe('absoluteTargets', () => {
  it('adds the target of the parent, and keeps the place of a node with no new position', () => {
    const lookup = lookupOf(node('g', 10, 10), node('h', 5, 5, 'g'), node('x', 1, 2, 'h'))
    const targets = absoluteTargets(lookup, new Map([['g', at(100, 200)]]))
    expect([...targets]).toEqual([
      ['g', at(100, 200)],
      ['h', at(105, 205)],
      ['x', at(106, 207)],
    ])
  })

  it('ends for a node that is its own parent', () => {
    const lookup = lookupOf(node('a', 1, 1))
    lookup.get('a')!.parentId = 'a'
    expect(absoluteTargets(lookup, new Map()).size).toBe(1)
  })
})

describe('movesTo and positionsAt', () => {
  it('moves only the nodes with another absolute position, from the start to the target', () => {
    const lookup = lookupOf(node('g', 0, 0), node('x', 10, 10, 'g'), node('still', 50, 50))
    const moves = movesTo(lookup, absoluteTargets(lookup, new Map([['g', at(100, 40)]])))
    expect([...moves.keys()]).toEqual(['g', 'x'])
    expect(positionsAt(moves, 0).get('x')).toEqual(at(10, 10))
    expect(positionsAt(moves, 0.25).get('x')).toEqual(at(16.25, 12.5))
    expect(positionsAt(moves, 0.5).get('x')).toEqual(at(60, 30))
    expect(positionsAt(moves, 0.75).get('g')).toEqual(at(93.75, 37.5))
    expect(positionsAt(moves, 1).get('x')).toEqual(at(110, 50))
  })
})
