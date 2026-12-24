import Component from '@glimmer/component'
import { cached } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import '../styles/charts.css'
import { formatNumber, type Formatter } from '../format.ts'
import { RovingFocus } from '../roving.ts'
import {
  sankeyLayout,
  type SankeyLinkInput,
  type SankeyNodeInput,
  type SankeyNodeLayout,
} from '../layout/sankey.ts'

export interface SankeySignature {
  Element: HTMLElement
  Args: {
    nodes: readonly SankeyNodeInput[]
    links: readonly SankeyLinkInput[]
    /** The accessible name of the chart. */
    label: string
    /** The width of the SVG. Default 600. */
    width?: number
    /** The height of the SVG. Default 400. */
    height?: number
    /** The width of a node. Default 15. */
    nodeWidth?: number
    /** The space between two nodes of a column. Default 12. */
    nodePadding?: number
    /** Writes a value for the accessible names. Default: the number in the browser locale. */
    format?: Formatter
  }
}

/**
 * A sankey diagram: columns of nodes and links with a width in proportion to their value
 * (d3-sankey). The figure is one image for a screen reader, and each node and link is a mark in
 * one roving tab stop, with an accessible name that has its value.
 */
export default class Sankey extends Component<SankeySignature> {
  roving = new RovingFocus(() => this.layout.nodes.length + this.layout.links.length)

  get width(): number {
    return this.args.width ?? 600
  }

  get height(): number {
    return this.args.height ?? 400
  }

  get format(): Formatter {
    return this.args.format ?? formatNumber
  }

  @cached
  get layout() {
    const options = {
      width: this.width,
      height: this.height,
      ...(this.args.nodeWidth !== undefined && { nodeWidth: this.args.nodeWidth }),
      ...(this.args.nodePadding !== undefined && { nodePadding: this.args.nodePadding }),
    }
    const { nodes, links } = sankeyLayout(this.args.nodes, this.args.links, options)
    const names = new Map(nodes.map(node => [node.id, node.name]))
    return {
      nodes: nodes.map(node => ({
        ...node,
        label: `${node.name}: ${this.format(node.value)}`,
        ...this.textOf(node),
      })),
      links: links.map(link => ({
        ...link,
        label: `${names.get(link.source)} to ${names.get(link.target)}: ${this.format(link.value)}`,
      })),
    }
  }

  /** The label of a node goes on the inner side: right of the left half, left of the right half. */
  textOf(node: SankeyNodeLayout) {
    const left = node.x0 < this.width / 2
    return {
      textX: left ? node.x1 + 6 : node.x0 - 6,
      textY: (node.y0 + node.y1) / 2,
      anchor: left ? 'start' : 'end',
      nodeHeight: Math.max(1, node.y1 - node.y0),
      nodeWidth: node.x1 - node.x0,
    }
  }

  /** The roving index of the link `i`: the nodes come first. */
  linkTabIndex = (i: number): string => this.roving.tabIndex(this.layout.nodes.length + i)

  <template>
    <figure
      class='spline-chart spline-sankey'
      role='img'
      aria-label={{@label}}
      data-test-spline-sankey
      ...attributes
    >
      <svg
        width={{this.width}}
        height={{this.height}}
        viewBox='0 0 {{this.width}} {{this.height}}'
        {{on 'keydown' this.roving.onKeydown}}
        {{on 'focusin' this.roving.onFocusin}}
      >
        {{#each this.layout.nodes as |node i|}}
          <rect
            x={{node.x0}}
            y={{node.y0}}
            width={{node.nodeWidth}}
            height={{node.nodeHeight}}
            fill={{node.color}}
            role='graphics-symbol'
            aria-label={{node.label}}
            tabindex={{this.roving.tabIndex i}}
            data-roving
            data-test-spline-mark
            data-kind='node'
            data-id={{node.id}}
            data-value={{node.value}}
          />
        {{/each}}
        <g fill='none'>
          {{#each this.layout.links as |link i|}}
            <path
              class='spline-chart-link'
              d={{link.path}}
              stroke={{link.color}}
              stroke-opacity='0.45'
              stroke-width={{link.width}}
              role='graphics-symbol'
              aria-label={{link.label}}
              tabindex={{this.linkTabIndex i}}
              data-roving
              data-test-spline-mark
              data-kind='link'
              data-source={{link.source}}
              data-target={{link.target}}
              data-value={{link.value}}
            />
          {{/each}}
        </g>
        <g aria-hidden='true'>
          {{#each this.layout.nodes as |node|}}
            <text
              class='spline-chart-text'
              x={{node.textX}}
              y={{node.textY}}
              dy='0.35em'
              text-anchor={{node.anchor}}
            >{{node.name}}</text>
          {{/each}}
        </g>
      </svg>
    </figure>
  </template>
}
