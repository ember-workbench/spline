import { describe, expect, it } from 'vitest'
import { ancestorIn, outermost } from '../src/ancestry.ts'

const parents: Record<string, string> = { b: 'a', c: 'b', d: 'c', x: 'y', y: 'x', self: 'self' }
const parentOf = (id: string) => parents[id]

describe('ancestorIn', () => {
  it('gives the nearest parent in the set, at any depth', () => {
    expect(ancestorIn('d', new Set(['a', 'b']), parentOf)).toBe('b')
    expect(ancestorIn('d', new Set(['a']), parentOf)).toBe('a')
    expect(ancestorIn('a', new Set(['a']), parentOf)).toBeUndefined()
  })

  it('ends for a cycle of parents', () => {
    expect(ancestorIn('x', new Set(['a']), parentOf)).toBeUndefined()
    expect(ancestorIn('self', new Set(['self']), parentOf)).toBeUndefined()
  })
})

describe('outermost', () => {
  it('leaves out each id with a parent in the list', () => {
    expect(outermost(['d', 'b', 'z'], parentOf)).toEqual(['b', 'z'])
    expect(outermost(['c', 'd', 'a'], parentOf)).toEqual(['a'])
    expect(outermost(['self'], parentOf)).toEqual(['self'])
  })
})
