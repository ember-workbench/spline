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

  it('draws a short elbow to a later bar, and goes around between the rows to an earlier one', () => {
    // 10 pixels a day. Row 0 is y 5 to 25, row 1 is y 35 to 55, row 2 is y 65 to 85.
    const paths = (starts: [number, number][], from: number, to: number) => {
      const tasks = starts.map(([start, end], i) => ({
        id: `t${i}`,
        name: `T${i}`,
        start: day(start),
        end: day(end),
        ...(i === to && { dependencies: [`t${from}`] }),
      }))
      return ganttLayout(tasks, { width: 200, rowHeight: 30, barHeight: 20 }).dependencies.map(
        dep => dep.path,
      )
    }
    // 20 pixels between the bars: more than two elbows of 8.
    expect(
      paths(
        [
          [1, 5],
          [7, 21],
        ],
        0,
        1,
      ),
    ).toEqual(['M40,15 L48,15 L48,45 L60,45'])
    // 10 pixels: around, below the row of the first task.
    expect(
      paths(
        [
          [1, 5],
          [6, 21],
        ],
        0,
        1,
      ),
    ).toEqual(['M40,15 L48,15 L48,30 L42,30 L42,45 L50,45'])
    // Up to a row above: between the bar of the next task and the bar of this one.
    expect(
      paths(
        [
          [6, 21],
          [1, 11],
          [2, 3],
        ],
        1,
        0,
      ),
    ).toEqual(['M100,45 L108,45 L108,30 L42,30 L42,15 L50,15'])
  })

  it('goes straight when the space is exactly two elbows', () => {
    // 8 pixels a day: 2 days are 16 pixels.
    const { dependencies } = ganttLayout(
      [
        { id: 'a', name: 'A', start: day(1), end: day(3) },
        { id: 'b', name: 'B', start: day(5), end: day(11), dependencies: ['a'] },
      ],
      { width: 80, rowHeight: 30, barHeight: 20 },
    )
    expect(dependencies[0]!.path).toBe('M16,15 L24,15 L24,45 L32,45')
  })

  it('uses the default sizes, and keeps a bar in its row', () => {
    const task = { id: 'a', name: 'A', start: day(1), end: day(2) }
    const [bar] = ganttLayout([task], { width: 100 }).bars
    expect(bar).toEqual({ ...task, row: 0, x: 0, y: 5, width: 100, height: 18 })
    const [tall] = ganttLayout([task], { width: 100, rowHeight: 10, barHeight: 40 }).bars
    expect([tall!.y, tall!.height]).toEqual([0, 10])
  })

  it('draws a task that starts and ends at the same time, and names the tasks in order', () => {
    const at = { id: 'a', name: 'A', start: day(1), end: day(1) }
    expect(ganttLayout([at], { width: 100 }).bars[0]).toMatchObject({ x: 0, width: 0 })
    expect(() =>
      ganttLayout(
        [
          { ...at, dependencies: ['x'] },
          { ...at, id: 'b', start: day(3) },
        ],
        { width: 100 },
      ),
    ).toThrow('gantt: the task a depends on x')
  })

  it('has about a tick for each 90 pixels', () => {
    const tasks = [{ id: 'a', name: 'A', start: day(1), end: day(11) }]
    expect(ganttLayout(tasks, { width: 900 }).ticks.length).toBeGreaterThanOrEqual(10)
    expect(ganttLayout(tasks, { width: 40 }).ticks.length).toBeLessThanOrEqual(2)
  })
})
