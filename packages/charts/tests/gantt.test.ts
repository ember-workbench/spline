import { describe, expect, it } from 'vitest'
import { ganttLayout } from '../src/layout/gantt.ts'

const day = (d: number) => new Date(Date.UTC(2026, 0, d))

const TASKS = [
  { id: 'design', name: 'Design', start: day(1), end: day(5) },
  { id: 'build', name: 'Build', start: day(5), end: day(15), dependencies: ['design'] },
  { id: 'test', name: 'Test', start: day(12), end: day(20), dependencies: ['build'] },
  { id: 'docs', name: 'Docs', start: day(5), end: day(9), dependencies: ['design'] },
]

describe('ganttLayout', () => {
  const layout = ganttLayout(TASKS, { width: 600, rowHeight: 30, barHeight: 20 })

  it('puts each task in its own row, with a bar from its start to its end', () => {
    expect(layout.bars.map(bar => bar.id)).toEqual(['design', 'build', 'test', 'docs'])
    const [design, build] = layout.bars
    expect(design!.x).toBeCloseTo(0, 6)
    // 4 days of 19: the time scale is linear.
    expect(design!.width / build!.width).toBeCloseTo(4 / 10, 6)
    expect(build!.x).toBeCloseTo(design!.x + design!.width, 6)
    expect(layout.bars.map(bar => bar.y)).toEqual([5, 35, 65, 95])
    expect(layout.height).toBe(120)
  })

  it('draws each dependency from the end of the task before to the start of the task after', () => {
    expect(layout.dependencies.map(dep => dep.id)).toEqual([
      'design->build',
      'build->test',
      'design->docs',
    ])
    const bars = new Map(layout.bars.map(bar => [bar.id, bar]))
    for (const dep of layout.dependencies) {
      const from = bars.get(dep.from)!
      const to = bars.get(dep.to)!
      expect(dep.start).toEqual({ x: from.x + from.width, y: from.y + from.height / 2 })
      expect(dep.end).toEqual({ x: to.x, y: to.y + to.height / 2 })
      const numbers = (dep.path.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number)
      expect(numbers.slice(0, 2)).toEqual([dep.start.x, dep.start.y])
      expect(numbers.slice(-2)).toEqual([dep.end.x, dep.end.y])
    }
  })

  it('gives time ticks on the axis', () => {
    expect(layout.ticks.length).toBeGreaterThan(2)
    for (const tick of layout.ticks) {
      expect(tick.x).toBeGreaterThanOrEqual(0)
      expect(tick.x).toBeLessThanOrEqual(600)
      expect(tick.label).not.toBe('')
    }
  })

  it('stops a dependency on a task that does not exist, and a task that ends before it starts', () => {
    expect(() =>
      ganttLayout([{ id: 'a', name: 'A', start: day(1), end: day(2), dependencies: ['x'] }], {
        width: 100,
      }),
    ).toThrow('gantt: the task a depends on x, and there is no task x')
    expect(() =>
      ganttLayout([{ id: 'a', name: 'A', start: day(3), end: day(2) }], { width: 100 }),
    ).toThrow('gantt: the task a ends before it starts')
  })

  it('gives no tick for no task, because there is no time to show', () => {
    expect(ganttLayout([], { width: 100 })).toEqual({
      bars: [],
      dependencies: [],
      ticks: [],
      height: 0,
    })
  })
})
