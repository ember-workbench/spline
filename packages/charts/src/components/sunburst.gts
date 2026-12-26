import Component from '@glimmer/component'
import { cached } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import '../styles/charts.css'
import { formatNumber, type Formatter } from '../format.ts'
import { RovingFocus } from '../roving.ts'
import { sunburstLayout, type HierarchyDatum } from '../layout/hierarchy.ts'

export interface SunburstSignature {
  Element: HTMLElement
  Args: {
    /** The root of the data. A leaf has a value; a branch has children. */
    data: HierarchyDatum
    /** The accessible name of the chart. */
    label: string
    /** The diameter of the SVG. Default 400. */
    size?: number
    /** Writes a value for the accessible names. Default: the number in the browser locale. */
    format?: Formatter
  }
}

/**
 * A sunburst: a ring for each depth, and an arc for each node, with an angle in proportion to
 * its value (d3-hierarchy, partition). Each arc is a mark in one roving tab stop.
 */
export default class Sunburst extends Component<SunburstSignature> {
  roving = new RovingFocus(() => this.arcs.length)

  get size(): number {
    return this.args.size ?? 400
  }

  get center(): string {
    return `translate(${this.size / 2},${this.size / 2})`
  }

  @cached
  get arcs() {
    const format = this.args.format ?? formatNumber
    return sunburstLayout(this.args.data, { radius: this.size / 2 - 1 }).map(arc => ({
      ...arc,
      label: `${arc.path.join(' / ')}: ${format(arc.value)}`,
      // Lighter rings further out, so the depth shows.
      opacity: String(Math.max(0.45, 1 - (arc.depth - 1) * 0.2)),
    }))
  }

  <template>
    <figure
      class='spline-chart spline-sunburst'
      role='img'
      aria-label={{@label}}
      data-test-spline-sunburst
      ...attributes
    >
      <svg
        width={{this.size}}
        height={{this.size}}
        viewBox='0 0 {{this.size}} {{this.size}}'
        {{on 'keydown' this.roving.onKeydown}}
        {{on 'focusin' this.roving.onFocusin}}
      >
        <g transform={{this.center}}>
          {{#each this.arcs as |arc i|}}
            <path
              d={{arc.d}}
              fill={{arc.color}}
              fill-opacity={{arc.opacity}}
              stroke='var(--background, Canvas)'
              role='graphics-symbol'
              aria-label={{arc.label}}
              tabindex={{this.roving.tabIndex i}}
              data-roving
              data-test-spline-mark
              data-kind='arc'
              data-depth={{arc.depth}}
              data-value={{arc.value}}
            />
          {{/each}}
        </g>
      </svg>
    </figure>
  </template>
}
