import { describe, expect, it } from 'vitest'
import { getHelperLines } from '@spline-ts/core'

const box = (x: number, y: number, width = 100, height = 40) => ({ x, y, width, height })

describe('getHelperLines (WI-8)', () => {
  it('finds no line when no other box is near', () => {
    expect(getHelperLines(box(0, 0), [box(500, 500)], 5)).toEqual({})
  })

  it('aligns the left sides, and snaps the moving box to the line', () => {
    const lines = getHelperLines(box(103, 200), [box(100, 0)], 5)
    expect(lines).toEqual({ vertical: 100, x: 100 })
  })

  it('aligns the centers', () => {
    // The center of the other box is 150. The moving box (width 60) has its center at 152.
    const lines = getHelperLines(box(122, 300, 60), [box(100, 0)], 5)
    expect(lines).toEqual({ vertical: 150, x: 120 })
  })

  it('aligns the right side of the moving box with the right side of the other box', () => {
    const lines = getHelperLines(box(2, 300, 100), [box(0, 0, 100)], 5)
    expect(lines.vertical).toBe(0)
    expect(lines.x).toBe(0)
  })

  it('aligns the tops, and a bottom with a top', () => {
    expect(getHelperLines(box(400, 52), [box(0, 50), box(0, 54)], 5)).toEqual({
      horizontal: 50,
      y: 50,
    })
    // The bottom of the moving box (42) is near the top of the other box (40).
    const bottoms = getHelperLines(box(400, 22, 100, 20), [box(0, 40, 100, 40)], 5)
    expect(bottoms).toEqual({ horizontal: 40, y: 20 })
  })

  it('finds no line for a coordinate that is not a number, and still finds the other one', () => {
    expect(getHelperLines(box(NaN, 3), [box(100, 0)], 5)).toEqual({ horizontal: 0, y: 0 })
    expect(getHelperLines(box(103, 200), [box(NaN, 0), box(100, 0)], 5)).toEqual({
      vertical: 100,
      x: 100,
    })
  })

  it('uses the nearest line when two lines are in the threshold', () => {
    const lines = getHelperLines(box(104, 0), [box(100, 300), box(103, 600)], 5)
    expect(lines).toEqual({ vertical: 103, x: 103 })
  })
})
