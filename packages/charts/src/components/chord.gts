import Component from '@glimmer/component'
import { cached } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import '../styles/charts.css'
import { formatNumber, type Formatter } from '../format.ts'
import { RovingFocus } from '../roving.ts'
import { chordLayout } from '../layout/chord.ts'

export interface ChordSignature {
  Element: HTMLElement
  Args: {
    /** The flows: `matrix[i][j]` goes from the group `i` to the group `j`. A square matrix. */
    matrix: readonly (readonly number[])[]
    /** The name of each group, in the order of the rows. */
    names: readonly string[]
    /** The accessible name of the chart. */
    label: string
    /** The width and the height of the SVG. Default 400. */
    size?: number
    /** Writes a value for the accessible names. Default: the number in the browser locale. */
    format?: Formatter
  }
}

/** The space around the circle for the names of the groups. */
const MARGIN = 40

/**
 * A chord diagram: an arc for each group and a ribbon for each pair of groups with a flow
 * (d3-chord). The groups and then the ribbons are marks in one roving tab stop.
 */
export default class Chord extends Component<ChordSignature> {
  roving = new RovingFocus(() => this.layout.groups.length + this.layout.ribbons.length)

  get size(): number {
    return this.args.size ?? 400
  }

  get center(): string {
    return `translate(${this.size / 2},${this.size / 2})`
  }

  @cached
  get layout() {
    const format = this.args.format ?? formatNumber
    const outerRadius = this.size / 2 - MARGIN
    const { groups, ribbons } = chordLayout(this.args.matrix, this.args.names, { outerRadius })
    return {
      groups: groups.map(group => {
        const angle = (group.startAngle + group.endAngle) / 2
        const right = angle < Math.PI
        return {
          ...group,
          label: `${group.name}: ${format(group.total)}`,
          // The name outside the arc, turned to the side of the circle.
          textTransform: `rotate(${(angle * 180) / Math.PI - 90}) translate(${outerRadius + 6})${right ? '' : ' rotate(180)'}`,
          anchor: right ? 'start' : 'end',
        }
      }),
      ribbons: ribbons.map(ribbon => ({
        ...ribbon,
        label: `${ribbon.source} to ${ribbon.target}: ${format(ribbon.sourceValue)}, ${ribbon.target} to ${ribbon.source}: ${format(ribbon.targetValue)}`,
      })),
    }
  }

  ribbonTabIndex = (i: number): string => this.roving.tabIndex(this.layout.groups.length + i)

  <template>
    <figure
      class='spline-chart spline-chord'
      role='img'
      aria-label={{@label}}
      data-test-spline-chord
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
          {{#each this.layout.groups as |group i|}}
            <path
              d={{group.d}}
              fill={{group.color}}
              role='graphics-symbol'
              aria-label={{group.label}}
              tabindex={{this.roving.tabIndex i}}
              data-roving
              data-test-spline-mark
              data-kind='group'
              data-value={{group.total}}
            />
          {{/each}}
          <g fill-opacity='0.6'>
            {{#each this.layout.ribbons as |ribbon i|}}
              <path
                class='spline-chart-link'
                d={{ribbon.d}}
                fill={{ribbon.color}}
                role='graphics-symbol'
                aria-label={{ribbon.label}}
                tabindex={{this.ribbonTabIndex i}}
                data-roving
                data-test-spline-mark
                data-kind='ribbon'
                data-source={{ribbon.source}}
                data-target={{ribbon.target}}
                data-value={{ribbon.sourceValue}}
              />
            {{/each}}
          </g>
          <g aria-hidden='true'>
            {{#each this.layout.groups as |group|}}
              <text
                class='spline-chart-text'
                transform={{group.textTransform}}
                dy='0.35em'
                text-anchor={{group.anchor}}
              >{{group.name}}</text>
            {{/each}}
          </g>
        </g>
      </svg>
    </figure>
  </template>
}
