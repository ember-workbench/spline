import Component from '@glimmer/component'
import { cached } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import { guidFor } from '@ember/object/internals'
import '../styles/charts.css'
import { RovingFocus } from '../roving.ts'
import { ganttLayout, type GanttTask } from '../layout/gantt.ts'

export interface GanttSignature {
  Element: HTMLElement
  Args: {
    /** The tasks, one row each, in this order. */
    tasks: readonly GanttTask[]
    /** The accessible name of the chart. */
    label: string
    /** The width of the SVG. Default 720. */
    width?: number
    /** The width of the column of task names. Default 120. */
    labelWidth?: number
    /** The height of a row. Default 28. */
    rowHeight?: number
    /** Writes a date for the accessible names. Default: the medium date of the browser locale. */
    formatDate?: (date: Date) => string
  }
}

/** The height of the time axis, over the rows. */
const AXIS = 24
const DAY = 24 * 60 * 60 * 1000

const mediumDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

/**
 * A Gantt chart: a bar for each task on a d3-scale time axis, and a path with an arrow for
 * each dependency, from the end of the task before to the start of the task after. Each bar is
 * a mark in one roving tab stop.
 */
export default class Gantt extends Component<GanttSignature> {
  roving = new RovingFocus(() => this.layout.bars.length)
  /** The id of the arrow marker: unique for each chart on the page. */
  marker = `${guidFor(this)}-arrow`

  get width(): number {
    return this.args.width ?? 720
  }

  get labelWidth(): number {
    return this.args.labelWidth ?? 120
  }

  get plot(): string {
    return `translate(${this.labelWidth},${AXIS})`
  }

  get arrow(): string {
    return `url(#${this.marker})`
  }

  @cached
  get layout() {
    const formatDate = this.args.formatDate ?? ((date: Date) => mediumDate.format(date))
    const rowHeight = this.args.rowHeight ?? 28
    const layout = ganttLayout(this.args.tasks, {
      width: this.width - this.labelWidth - 8,
      rowHeight,
      barHeight: Math.round(rowHeight * 0.65),
    })
    return {
      ...layout,
      svgHeight: layout.height + AXIS,
      bars: layout.bars.map(bar => {
        const days = Math.round((bar.end.getTime() - bar.start.getTime()) / DAY)
        return {
          ...bar,
          label: `${bar.name}: ${formatDate(bar.start)} to ${formatDate(bar.end)}, ${days} ${days === 1 ? 'day' : 'days'}`,
          nameY: bar.y + bar.height / 2,
        }
      }),
    }
  }

  <template>
    <figure
      class='spline-chart spline-gantt'
      role='img'
      aria-label={{@label}}
      data-test-spline-gantt
      ...attributes
    >
      <svg
        width={{this.width}}
        height={{this.layout.svgHeight}}
        viewBox='0 0 {{this.width}} {{this.layout.svgHeight}}'
        {{on 'keydown' this.roving.onKeydown}}
        {{on 'focusin' this.roving.onFocusin}}
      >
        <defs>
          <marker
            id={{this.marker}}
            viewBox='0 0 8 8'
            refX='8'
            refY='4'
            markerWidth='6'
            markerHeight='6'
            orient='auto-start-reverse'
          >
            <path d='M0,0 L8,4 L0,8 z' fill='currentColor' />
          </marker>
        </defs>
        <g
          class='spline-chart-axis'
          aria-hidden='true'
          transform='translate({{this.labelWidth}},0)'
        >
          {{#each this.layout.ticks as |tick|}}
            <g transform='translate({{tick.x}},0)'>
              <line y1={{AXIS}} y2={{this.layout.svgHeight}} />
              <text y='14' text-anchor='middle'>{{tick.label}}</text>
            </g>
          {{/each}}
        </g>
        <g aria-hidden='true'>
          {{#each this.layout.bars as |bar|}}
            <text
              class='spline-chart-text'
              x='0'
              y={{bar.nameY}}
              dy='0.35em'
              transform='translate(0,{{AXIS}})'
            >{{bar.name}}</text>
          {{/each}}
        </g>
        <g transform={{this.plot}}>
          <g fill='none' stroke='currentColor' stroke-opacity='0.7' aria-hidden='true'>
            {{#each this.layout.dependencies as |dep|}}
              <path
                d={{dep.path}}
                marker-end={{this.arrow}}
                data-test-spline-dependency
                data-source={{dep.from}}
                data-target={{dep.to}}
              />
            {{/each}}
          </g>
          {{#each this.layout.bars as |bar i|}}
            <rect
              x={{bar.x}}
              y={{bar.y}}
              width={{bar.width}}
              height={{bar.height}}
              rx='3'
              fill='var(--spline-chart-1)'
              role='graphics-symbol'
              aria-label={{bar.label}}
              tabindex={{this.roving.tabIndex i}}
              data-roving
              data-test-spline-mark
              data-kind='task'
              data-id={{bar.id}}
            />
          {{/each}}
        </g>
      </svg>
    </figure>
  </template>
}
