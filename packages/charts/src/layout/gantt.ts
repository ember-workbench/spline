import { scaleTime } from 'd3-scale'

/** A task of a Gantt chart. `dependencies` are the ids of the tasks that must end first. */
export interface GanttTask {
  id: string
  name: string
  start: Date
  end: Date
  dependencies?: readonly string[]
}

export interface GanttLayoutOptions {
  /** The width of the time axis, in pixels. */
  width: number
  /** The height of a row. Default 28. */
  rowHeight?: number
  /** The height of a bar. Default 18. */
  barHeight?: number
}

/** A bar: one task, from its start to its end. */
export interface GanttBar {
  id: string
  name: string
  start: Date
  end: Date
  row: number
  x: number
  y: number
  width: number
  height: number
}

/** A dependency: a path from the end of the task `from` to the start of the task `to`. */
export interface GanttDependency {
  id: string
  from: string
  to: string
  start: { x: number; y: number }
  end: { x: number; y: number }
  path: string
}

/** A tick of the time axis. */
export interface GanttTick {
  value: Date
  x: number
  label: string
}

/** The space of the elbow of a dependency, out of the end of a bar and into the start of the next one. */
const ELBOW = 8

/** The layout of a Gantt chart: a row for each task, on a d3-scale time axis. */
export function ganttLayout(
  tasks: readonly GanttTask[],
  options: GanttLayoutOptions,
): { bars: GanttBar[]; dependencies: GanttDependency[]; ticks: GanttTick[]; height: number } {
  const rowHeight = options.rowHeight ?? 28
  const barHeight = Math.min(options.barHeight ?? 18, rowHeight)
  const ids = new Set(tasks.map(task => task.id))
  for (const task of tasks) {
    if (task.end.getTime() < task.start.getTime()) {
      throw new Error(`gantt: the task ${task.id} ends before it starts`)
    }
    for (const dep of task.dependencies ?? []) {
      if (!ids.has(dep)) {
        throw new Error(`gantt: the task ${task.id} depends on ${dep}, and there is no task ${dep}`)
      }
    }
  }
  const times = tasks.flatMap(task => [task.start.getTime(), task.end.getTime()])
  const min = times.length ? Math.min(...times) : 0
  const max = times.length ? Math.max(...times) : 1
  const scale = scaleTime()
    .domain([new Date(min), new Date(max === min ? min + 1 : max)])
    .range([0, options.width])
  const bars: GanttBar[] = tasks.map((task, row) => {
    const x = scale(task.start)
    return {
      id: task.id,
      name: task.name,
      start: task.start,
      end: task.end,
      row,
      x,
      y: row * rowHeight + (rowHeight - barHeight) / 2,
      width: scale(task.end) - x,
      height: barHeight,
    }
  })
  const byId = new Map(bars.map(bar => [bar.id, bar]))
  const dependencies: GanttDependency[] = []
  for (const task of tasks) {
    for (const dep of task.dependencies ?? []) {
      const from = byId.get(dep)!
      const to = byId.get(task.id)!
      const start = { x: from.x + from.width, y: from.y + from.height / 2 }
      const end = { x: to.x, y: to.y + to.height / 2 }
      const points =
        end.x - start.x >= ELBOW * 2
          ? [start, { x: start.x + ELBOW, y: start.y }, { x: start.x + ELBOW, y: end.y }, end]
          : (() => {
              // The next task starts before this one ends: go around, between the two rows.
              const middle = (from.y + from.height + to.y) / 2
              const between = to.row > from.row ? middle : (to.y + to.height + from.y) / 2
              return [
                start,
                { x: start.x + ELBOW, y: start.y },
                { x: start.x + ELBOW, y: between },
                { x: end.x - ELBOW, y: between },
                { x: end.x - ELBOW, y: end.y },
                end,
              ]
            })()
      dependencies.push({
        id: `${dep}->${task.id}`,
        from: dep,
        to: task.id,
        start,
        end,
        path: points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' '),
      })
    }
  }
  // The scale of no task has no time to show.
  if (tasks.length === 0) return { bars, dependencies, ticks: [], height: 0 }
  const format = scale.tickFormat()
  const ticks = scale
    .ticks(Math.max(2, Math.floor(options.width / 90)))
    .map(value => ({ value, x: scale(value), label: format(value) }))
  return { bars, dependencies, ticks, height: tasks.length * rowHeight }
}
