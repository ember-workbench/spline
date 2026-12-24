import { describe, expect, it } from 'vitest'
import { PointIndex } from '../src/index.ts'

/** A small seeded random generator, so each run uses the same points. */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

/** The nearest point by a full scan: the reference for the index. */
function scan(points: Float32Array, x: number, y: number) {
  let best = -1
  let bestDistance = Infinity
  for (let i = 0; i < points.length / 2; i++) {
    const d = Math.hypot(points[i * 2]! - x, points[i * 2 + 1]! - y)
    if (d < bestDistance) {
      bestDistance = d
      best = i
    }
  }
  return { best, bestDistance }
}

describe('PointIndex', () => {
  it('finds the nearest point', () => {
    const index = new PointIndex(new Float32Array([0, 0, 10, 0, 10, 10, 0, 10]))
    expect(index.size).toBe(4)
    expect(index.nearest(1, 1)).toBe(0)
    expect(index.nearest(9, 1)).toBe(1)
    expect(index.nearest(9, 9)).toBe(2)
    expect(index.nearest(-50, 60)).toBe(3)
  })

  it('gives -1 when no point is in the distance', () => {
    const index = new PointIndex(new Float32Array([0, 0, 10, 10]))
    expect(index.nearest(5, 0, 2)).toBe(-1)
    expect(index.nearest(1, 0, 2)).toBe(0)
  })

  it('gives -1 for an empty index, and skips the points that are not finite', () => {
    expect(new PointIndex(new Float32Array(0)).nearest(0, 0)).toBe(-1)
    const index = new PointIndex(new Float32Array([Number.NaN, 0, 5, 5, Infinity, 1]))
    expect(index.size).toBe(1)
    expect(index.nearest(0, 0)).toBe(1)
  })

  it('takes the points as two arrays of x and y', () => {
    const index = PointIndex.fromXY(new Float64Array([0, 100]), new Float64Array([0, 100]))
    expect(index.nearest(90, 80)).toBe(1)
  })

  it('gives the same answer as a full scan, for clusters and for points out of the bounds', () => {
    const rand = random(7)
    const points = new Float32Array(20_000 * 2)
    for (let i = 0; i < 20_000; i++) {
      // Two clusters and a sparse field, so the cells have very different counts.
      const cluster = i % 3
      const cx = cluster === 0 ? 100 : cluster === 1 ? 900 : 500
      const spread = cluster === 2 ? 500 : 20
      points[i * 2] = cx + (rand() - 0.5) * spread
      points[i * 2 + 1] = cx / 2 + (rand() - 0.5) * spread
    }
    const index = new PointIndex(points)
    for (let q = 0; q < 500; q++) {
      const x = rand() * 1400 - 200
      const y = rand() * 1000 - 200
      const found = index.nearest(x, y)
      const { bestDistance } = scan(points, x, y)
      expect(Math.hypot(points[found * 2]! - x, points[found * 2 + 1]! - y)).toBeCloseTo(
        bestDistance,
        5,
      )
    }
  })

  it('has the point on the limit of the distance, and the first one of two equal points', () => {
    const index = new PointIndex(new Float32Array([5, 0, 5, 0, 20, 0]))
    expect(index.nearest(0, 0, 5)).toBe(0)
    expect(index.nearest(0, 0, 4.999)).toBe(-1)
    expect(index.nearest(5, 0, 0)).toBe(0)
  })

  it('finds points on one line, and skips a last value with no y', () => {
    const column = new PointIndex(new Float32Array([1, 0, 1, 10, 1, 20, 1, 30, 7]))
    expect(column.size).toBe(4)
    expect([0, 9, 21, 500].map(y => column.nearest(1, y))).toEqual([0, 1, 2, 3])
    const row = new PointIndex(new Float32Array([0, 1, 10, 1, 20, 1, 30, 1]))
    expect([0, 9, 21, 500].map(x => row.nearest(x, 1))).toEqual([0, 1, 2, 3])
  })

  it('gives -1 for a query that is not a number', () => {
    const index = new PointIndex(new Float32Array([0, 0, 10, 10]))
    expect(index.nearest(Number.NaN, 0)).toBe(-1)
  })

  it('builds an index of 200,000 points and answers a query in much less than a frame', () => {
    const rand = random(42)
    const points = new Float32Array(200_000 * 2)
    for (let i = 0; i < points.length; i++) points[i] = rand() * 1000
    const start = performance.now()
    const index = new PointIndex(points)
    const built = performance.now() - start
    expect(built).toBeLessThan(500)
    const queries = 1_000
    const queryStart = performance.now()
    for (let q = 0; q < queries; q++) index.nearest(rand() * 1000, rand() * 1000)
    const perQuery = (performance.now() - queryStart) / queries
    expect(perQuery).toBeLessThan(1)
  })
})
