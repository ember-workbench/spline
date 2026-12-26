import Component from '@glimmer/component'
import { cached } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import '../styles/charts.css'
import { formatNumber, type Formatter } from '../format.ts'
import { RovingFocus } from '../roving.ts'
import { treemapLayout, type HierarchyDatum } from '../layout/hierarchy.ts'

export interface TreemapSignature {
  Element: HTMLElement
  Args: {
    /** The root of the data. A leaf has a value; a branch has children. */
    data: HierarchyDatum
    /** The accessible name of the chart. */
    label: string
    /** The width of the SVG. Default 600. */
    width?: number
    /** The height of the SVG. Default 400. */
    height?: number
    /** The space between two cells. Default 2. */
    padding?: number
    /** Writes a value for the labels. Default: the number in the browser locale. */
    format?: Formatter
  }
}

/** The least size of a cell that shows its name. */
const LABEL_MIN = { width: 48, height: 20 }

/**
 * A treemap: a cell for each leaf, with an area in proportion to its value (d3-hierarchy,
 * squarified). The cells of a top branch have the same color. Each cell is a mark in one
 * roving tab stop.
 */
export default class Treemap extends Component<TreemapSignature> {
  roving = new RovingFocus(() => this.cells.length)

  get width(): number {
    return this.args.width ?? 600
  }

  get height(): number {
    return this.args.height ?? 400
  }

  @cached
  get cells() {
    const format = this.args.format ?? formatNumber
    return treemapLayout(this.args.data, {
      width: this.width,
      height: this.height,
      padding: this.args.padding ?? 2,
    }).map(cell => ({
      ...cell,
      label: `${cell.path.join(' / ') || cell.name}: ${format(cell.value)}`,
      showName: cell.width >= LABEL_MIN.width && cell.height >= LABEL_MIN.height,
      textX: cell.x + 4,
      textY: cell.y + 14,
    }))
  }

  <template>
    <figure
      class='spline-chart spline-treemap'
      role='img'
      aria-label={{@label}}
      data-test-spline-treemap
      ...attributes
    >
      <svg
        width={{this.width}}
        height={{this.height}}
        viewBox='0 0 {{this.width}} {{this.height}}'
        {{on 'keydown' this.roving.onKeydown}}
        {{on 'focusin' this.roving.onFocusin}}
      >
        {{#each this.cells as |cell i|}}
          <rect
            x={{cell.x}}
            y={{cell.y}}
            width={{cell.width}}
            height={{cell.height}}
            fill={{cell.color}}
            role='graphics-symbol'
            aria-label={{cell.label}}
            tabindex={{this.roving.tabIndex i}}
            data-roving
            data-test-spline-mark
            data-kind='cell'
            data-value={{cell.value}}
          />
        {{/each}}
        <g aria-hidden='true'>
          {{#each this.cells as |cell|}}
            {{#if cell.showName}}
              <text
                class='spline-chart-text-halo'
                x={{cell.textX}}
                y={{cell.textY}}
              >{{cell.name}}</text>
            {{/if}}
          {{/each}}
        </g>
      </svg>
    </figure>
  </template>
}
