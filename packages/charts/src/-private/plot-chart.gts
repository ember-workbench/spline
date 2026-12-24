import Component from '@glimmer/component'
import { cached, tracked } from '@glimmer/tracking'
import { htmlSafe, type SafeString } from '@ember/template'
import { buildWaiter } from '@ember/test-waiters'
import { modifier } from 'ember-modifier'
import { scaleLinear } from 'd3-scale'
import type * as WebGL from '@spline-ts/webgl'
import type { PointIndex, Renderer } from '@spline-ts/webgl'
import '../styles/charts.css'
import { formatNumber, type Formatter } from '../format.ts'
import {
  baseScales,
  extentOf,
  panBy,
  pinchTo,
  projectPoints,
  visibleDomain,
  zoomAround,
  type PlotViewport,
  type Values,
  type XY,
} from '../layout/plot.ts'

/** The module of the WebGL layer, after the dynamic import. */
type WebGLModule = typeof WebGL

/** The test waiter of the first load: `settled()` waits for the WebGL layer and the first draw. */
const waiter = buildWaiter('@spline-ts/charts:plot')

/** The space around the plot for the axes. `charts.css` uses the same numbers. */
const MARGIN = { top: 8, right: 16, bottom: 28, left: 56 } as const

/** The tooltip shows the nearest point within this distance of the pointer, in CSS pixels. */
const HOVER_RADIUS = 24

export interface PlotChartArgs {
  /** The x value of each point: a typed array (or any array) of numbers. */
  x: Values
  /** The y value of each point, in the order of `x`. */
  y: Values
  /** The accessible name of the chart. The chart adds the number of points. */
  label: string
  /** The height of the chart, in CSS pixels. Default 320. The width follows the container. */
  height?: number
  /** The x domain at zoom 1. Default: the extent of `x`. */
  xDomain?: readonly [number, number]
  /** The y domain at zoom 1. Default: the extent of `y`. */
  yDomain?: readonly [number, number]
  /** A CSS color for the points or the line. Default `var(--chart-1)`. */
  color?: string
  /** The name of x in the tooltip. Default `x`. */
  xLabel?: string
  /** The name of y in the tooltip. Default `y`. */
  yLabel?: string
  /** Writes a value for the tooltip and the accessible name. Default: the browser locale. */
  format?: Formatter
}

export interface PlotChartSignature {
  Element: HTMLDivElement
  Args: PlotChartArgs & {
    /** `scatter` draws a point for each value; `line` joins the points in order. */
    mode: 'scatter' | 'line'
    /** The diameter of a point (scatter), in CSS pixels. Default 3. */
    pointSize?: number
    /** The width of the line (line), in CSS pixels. Default 1.5. */
    lineWidth?: number
  }
}

interface Hover {
  index: number
  /** The point on the plot, in CSS pixels. */
  left: number
  top: number
}

/** True when the tooltip of `a` and of `b` is the same, so the chart does not render again. */
function sameHover(a: Hover | null, b: Hover | null): boolean {
  if (!a || !b) return a === b
  return a.index === b.index && a.left === b.left && a.top === b.top
}

interface Tick {
  value: number
  position: number
  label: string
  transform: string
}

/**
 * The large-data chart: the axes and the tooltip as SVG and HTML over a canvas, and the points
 * on the canvas with @spline-ts/webgl (a dynamic import, so an app that shows no large chart
 * loads no WebGL code). The plot pans with a drag, zooms with the wheel, and pans and zooms with
 * one and two fingers. The tooltip shows the nearest point (a `PointIndex`) in the next frame.
 */
export default class PlotChart extends Component<PlotChartSignature> {
  /** The size of the plot, in CSS pixels. 0 until the WebGL layer loads. */
  @tracked size = { width: 0, height: 0 }
  @tracked viewport: PlotViewport = { x: 0, y: 0, zoom: 1 }
  @tracked hover: Hover | null = null
  @tracked rendererKind: Renderer['kind'] | null = null

  get format(): Formatter {
    return this.args.format ?? formatNumber
  }

  get count(): number {
    return Math.min(this.args.x.length, this.args.y.length)
  }

  get ariaLabel(): string {
    return `${this.args.label}: ${formatNumber(this.count)} points`
  }

  get state(): string {
    return this.rendererKind ? 'ready' : 'loading'
  }

  get rootStyle(): SafeString {
    return htmlSafe(`height: ${this.args.height ?? 320}px`)
  }

  get colorStyle(): SafeString {
    return htmlSafe(`color: ${this.args.color ?? 'var(--spline-chart-1)'}`)
  }

  @cached
  get domains(): { x: readonly [number, number]; y: readonly [number, number] } {
    return {
      x: this.args.xDomain ?? extentOf(this.args.x),
      y: this.args.yDomain ?? extentOf(this.args.y),
    }
  }

  @cached
  get scales() {
    return baseScales(
      this.domains.x,
      this.domains.y,
      Math.max(1, this.size.width),
      Math.max(1, this.size.height),
    )
  }

  get visibleX(): [number, number] {
    return visibleDomain(this.scales.x, this.viewport, 'x', this.size.width)
  }

  get visibleY(): [number, number] {
    return visibleDomain(this.scales.y, this.viewport, 'y', this.size.height)
  }

  get xDomainText(): string {
    return this.visibleX.join(',')
  }

  get yDomainText(): string {
    return this.visibleY.join(',')
  }

  get viewportText(): string {
    return `${this.viewport.x},${this.viewport.y},${this.viewport.zoom}`
  }

  get xTicks(): Tick[] {
    if (this.size.width === 0) return []
    const scale = scaleLinear().domain(this.visibleX).range([0, this.size.width])
    const count = Math.max(2, Math.floor(this.size.width / 80))
    const format = scale.tickFormat(count)
    return scale.ticks(count).map(value => {
      const position = scale(value)
      return {
        value,
        position,
        label: format(value),
        transform: `translate(${MARGIN.left + position},${MARGIN.top + this.size.height})`,
      }
    })
  }

  get yTicks(): Tick[] {
    if (this.size.height === 0) return []
    const scale = scaleLinear().domain(this.visibleY).range([this.size.height, 0])
    const count = Math.max(2, Math.floor(this.size.height / 50))
    const format = scale.tickFormat(count)
    return scale.ticks(count).map(value => {
      const position = scale(value)
      return {
        value,
        position,
        label: format(value),
        transform: `translate(${MARGIN.left},${MARGIN.top + position})`,
      }
    })
  }

  get plotWidth(): number {
    return this.size.width
  }

  get plotHeight(): number {
    return this.size.height
  }

  get gridX(): string {
    return `translate(${MARGIN.left},${MARGIN.top})`
  }

  /** The hover, or null when new data no longer has its point (until the next draw clears it). */
  get hovered(): Hover | null {
    return this.hover && this.hover.index < this.count ? this.hover : null
  }

  get highlight(): { cx: number; cy: number } | null {
    const hover = this.hovered
    if (!hover) return null
    return { cx: MARGIN.left + hover.left, cy: MARGIN.top + hover.top }
  }

  get tooltip(): { style: SafeString; text: string } | null {
    const hover = this.hovered
    if (!hover) return null
    const x = this.args.x[hover.index]!
    const y = this.args.y[hover.index]!
    return {
      style: htmlSafe(`left: ${MARGIN.left + hover.left}px; top: ${MARGIN.top + hover.top}px`),
      text: `${this.args.xLabel ?? 'x'}: ${this.format(x)}, ${this.args.yLabel ?? 'y'}: ${this.format(y)}`,
    }
  }

  /** Loads the WebGL layer, draws the points, and handles the pointer on the plot. */
  plot = modifier((element: HTMLElement) => {
    // The modifier runs again (and draws the new data) when one of these values changes. The
    // draw comes after the dynamic import, where Glimmer no longer tracks: it reads the domains
    // and the color again, so read them here too.
    const { x, y, mode } = this.args
    void this.domains
    void this.args.color
    const pointSize = this.args.pointSize ?? 3
    const lineWidth = this.args.lineWidth ?? 1.5
    const canvas = element.querySelector('canvas')
    if (!canvas) return

    let destroyed = false
    let renderer: Renderer | null = null
    let index: PointIndex | null = null
    let points: Float32Array = new Float32Array(0)
    let frame = 0
    let observer: ResizeObserver | null = null
    let pointer: XY | null = null
    const pointers = new Map<number, XY>()

    const draw = () => {
      frame = 0
      if (!renderer) return
      renderer.setViewport(this.viewport)
      renderer.draw()
      this.updateHover(index, points, pointer, pointers.size > 0)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw)
    }

    const rebuild = (webgl: WebGLModule) => {
      if (!renderer) return
      const width = element.clientWidth
      const height = element.clientHeight
      if (width === this.size.width && height === this.size.height && index) return
      this.size = { width, height }
      const scales = this.scales
      points = projectPoints(x, y, scales.x, scales.y)
      index = new webgl.PointIndex(points)
      renderer.resize(width, height, window.devicePixelRatio || 1)
      const color = webgl.parseCssColor(getComputedStyle(canvas).color) ?? [0.5, 0.5, 0.5, 1]
      if (mode === 'line') {
        renderer.setLines(webgl.polylineSegments(points), { width: lineWidth, colors: color })
      } else {
        renderer.setPoints(points, { sizes: pointSize, colors: color })
      }
      draw()
    }

    /** A pointer position in the CSS pixels of the plot, with any CSS scale of the page. */
    const local = (event: PointerEvent | WheelEvent): XY => {
      const rect = element.getBoundingClientRect()
      const sx = rect.width > 0 ? element.clientWidth / rect.width : 1
      const sy = rect.height > 0 ? element.clientHeight / rect.height : 1
      return { x: (event.clientX - rect.left) * sx, y: (event.clientY - rect.top) * sy }
    }

    const setViewport = (next: PlotViewport) => {
      this.viewport = next
      schedule()
    }

    const onPointerDown = (event: PointerEvent) => {
      pointers.set(event.pointerId, local(event))
      try {
        element.setPointerCapture(event.pointerId)
      } catch {
        // A synthetic event has no active pointer to capture.
      }
      pointer = null
      this.hover = null
    }
    const onPointerMove = (event: PointerEvent) => {
      const at = local(event)
      const previous = pointers.get(event.pointerId)
      if (!previous) {
        pointer = at
        schedule()
        return
      }
      if (pointers.size === 1) {
        pointers.set(event.pointerId, at)
        setViewport(panBy(this.viewport, at.x - previous.x, at.y - previous.y))
        return
      }
      const ids = [...pointers.keys()].slice(0, 2)
      const before = ids.map(id => pointers.get(id)!) as [XY, XY]
      pointers.set(event.pointerId, at)
      const after = ids.map(id => pointers.get(id)!) as [XY, XY]
      if (ids.includes(event.pointerId)) setViewport(pinchTo(this.viewport, before, after))
    }
    const onPointerEnd = (event: PointerEvent) => {
      pointers.delete(event.pointerId)
    }
    const onPointerLeave = () => {
      if (pointers.size > 0) return
      pointer = null
      schedule()
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const step = event.deltaMode === 1 ? 0.05 : 0.002
      setViewport(zoomAround(this.viewport, local(event), Math.exp(-event.deltaY * step)))
    }

    const token = waiter.beginAsync()
    import('@spline-ts/webgl')
      .then(webgl => {
        if (destroyed) return
        renderer =
          webgl.createRenderer(canvas, { preserveDrawingBuffer: true }) ??
          webgl.createCanvas2DRenderer(canvas)
        if (!renderer) return
        this.rendererKind = renderer.kind
        rebuild(webgl)
        observer = new ResizeObserver(() => rebuild(webgl))
        observer.observe(element)
      })
      .finally(() => waiter.endAsync(token))

    element.addEventListener('pointerdown', onPointerDown)
    element.addEventListener('pointermove', onPointerMove)
    element.addEventListener('pointerup', onPointerEnd)
    element.addEventListener('pointercancel', onPointerEnd)
    element.addEventListener('pointerleave', onPointerLeave)
    element.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      destroyed = true
      if (frame) cancelAnimationFrame(frame)
      observer?.disconnect()
      renderer?.destroy()
      element.removeEventListener('pointerdown', onPointerDown)
      element.removeEventListener('pointermove', onPointerMove)
      element.removeEventListener('pointerup', onPointerEnd)
      element.removeEventListener('pointercancel', onPointerEnd)
      element.removeEventListener('pointerleave', onPointerLeave)
      element.removeEventListener('wheel', onWheel)
    }
  })

  /** The nearest point to the pointer, from the index, at the current viewport. */
  updateHover(
    index: PointIndex | null,
    points: Float32Array,
    pointer: XY | null,
    dragging: boolean,
  ): void {
    const next = index && pointer && !dragging ? this.hoverAt(index, points, pointer) : null
    if (!sameHover(this.hover, next)) this.hover = next
  }

  private hoverAt(index: PointIndex, points: Float32Array, pointer: XY): Hover | null {
    const { x, y, zoom } = this.viewport
    const found = index.nearest((pointer.x - x) / zoom, (pointer.y - y) / zoom, HOVER_RADIUS / zoom)
    if (found < 0) return null
    return {
      index: found,
      left: points[found * 2]! * zoom + x,
      top: points[found * 2 + 1]! * zoom + y,
    }
  }

  <template>
    <div
      class='spline-chart spline-plot-chart'
      role='img'
      aria-label={{this.ariaLabel}}
      style={{this.rootStyle}}
      data-state={{this.state}}
      data-count={{this.count}}
      ...attributes
    >
      <div
        class='spline-plot'
        data-test-spline-plot
        data-x-domain={{this.xDomainText}}
        data-y-domain={{this.yDomainText}}
        data-viewport={{this.viewportText}}
        {{this.plot}}
      >
        <canvas
          style={{this.colorStyle}}
          data-test-spline-plot-canvas
          data-renderer={{this.rendererKind}}
        ></canvas>
      </div>
      <svg class='spline-plot-axes' aria-hidden='true'>
        <g class='spline-chart-axis' transform={{this.gridX}}>
          <line x1='0' x2='0' y1='0' y2={{this.plotHeight}} />
          <line x1='0' x2={{this.plotWidth}} y1={{this.plotHeight}} y2={{this.plotHeight}} />
        </g>
        <g class='spline-chart-axis' data-axis='x'>
          {{#each this.xTicks as |tick|}}
            <g
              transform={{tick.transform}}
              data-test-spline-tick
              data-axis='x'
              data-value={{tick.value}}
              data-position={{tick.position}}
            >
              <line y2='6' />
              <text y='18' text-anchor='middle'>{{tick.label}}</text>
            </g>
          {{/each}}
        </g>
        <g class='spline-chart-axis' data-axis='y'>
          {{#each this.yTicks as |tick|}}
            <g
              transform={{tick.transform}}
              data-test-spline-tick
              data-axis='y'
              data-value={{tick.value}}
              data-position={{tick.position}}
            >
              <line x2='-6' />
              <text x='-9' dy='0.32em' text-anchor='end'>{{tick.label}}</text>
            </g>
          {{/each}}
        </g>
        {{#if this.highlight}}
          <circle
            cx={{this.highlight.cx}}
            cy={{this.highlight.cy}}
            r='5'
            fill='none'
            stroke='currentColor'
            stroke-width='1.5'
          />
        {{/if}}
      </svg>
      {{#if this.tooltip}}
        <div
          class='spline-chart-tooltip'
          style={{this.tooltip.style}}
          data-test-spline-tooltip
        >{{this.tooltip.text}}</div>
      {{/if}}
    </div>
  </template>
}
