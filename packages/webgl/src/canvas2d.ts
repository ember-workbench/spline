import {
  countOf,
  defaultColors,
  resolveColors,
  resolveLines,
  resolveSizes,
  type ResolvedColors,
  type ResolvedSizes,
} from './buffers'
import type { Renderer, RendererOptions } from './renderer'
import type { Viewport } from './viewport'

/** What the fallback renderer needs of a canvas. */
export interface Canvas2DLike {
  width: number
  height: number
  getContext(kind: '2d'): CanvasRenderingContext2D | null
}

const css = (r: number, g: number, b: number, a: number) =>
  `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`

const colorAt = (colors: ResolvedColors, i: number) =>
  'constant' in colors
    ? css(...colors.constant)
    : css(
        colors.perItem[i * 4]!,
        colors.perItem[i * 4 + 1]!,
        colors.perItem[i * 4 + 2]!,
        colors.perItem[i * 4 + 3]!,
      )

/** The viewport, with the size of the canvas in CSS pixels. */
interface View extends Viewport {
  width: number
  height: number
}

const screenX = (view: View, x: number) => x * view.zoom + view.x
const screenY = (view: View, y: number) => y * view.zoom + view.y

/** Adds the segment `i` of `lines` to the path. */
function addLine(ctx: CanvasRenderingContext2D, view: View, lines: Float32Array, i: number): void {
  ctx.moveTo(screenX(view, lines[i * 4]!), screenY(view, lines[i * 4 + 1]!))
  ctx.lineTo(screenX(view, lines[i * 4 + 2]!), screenY(view, lines[i * 4 + 3]!))
}

/** One path for all the lines of one color, or a path for each line with its color. */
function drawLines(
  ctx: CanvasRenderingContext2D,
  view: View,
  lines: Float32Array,
  colors: ResolvedColors,
): void {
  const count = lines.length / 4
  if ('perItem' in colors) {
    for (let i = 0; i < count; i++) {
      ctx.beginPath()
      addLine(ctx, view, lines, i)
      ctx.strokeStyle = colorAt(colors, i)
      ctx.stroke()
    }
    return
  }
  ctx.beginPath()
  for (let i = 0; i < count; i++) addLine(ctx, view, lines, i)
  if (count === 0) return
  ctx.strokeStyle = colorAt(colors, 0)
  ctx.stroke()
}

function drawBoxes(
  ctx: CanvasRenderingContext2D,
  view: View,
  boxes: Float32Array,
  colors: ResolvedColors,
): void {
  for (let i = 0; i < boxes.length / 4; i++) {
    ctx.fillStyle = colorAt(colors, i)
    ctx.fillRect(
      screenX(view, boxes[i * 4]!),
      screenY(view, boxes[i * 4 + 1]!),
      boxes[i * 4 + 2]! * view.zoom,
      boxes[i * 4 + 3]! * view.zoom,
    )
  }
}

interface Points {
  points: Float32Array
  sizes: ResolvedSizes
}

const radiusOf = (sizes: ResolvedSizes, i: number) =>
  ('constant' in sizes ? sizes.constant : sizes.perItem[i]!) / 2

/** True when no part of the point `i` is in the view. */
function isOut(view: View, { points, sizes }: Points, i: number): boolean {
  const x = screenX(view, points[i * 2]!)
  const y = screenY(view, points[i * 2 + 1]!)
  const r = radiusOf(sizes, i)
  return x < -r || y < -r || x > view.width + r || y > view.height + r
}

/** Adds the circle of the point `i` to the path. */
function addPoint(
  ctx: CanvasRenderingContext2D,
  view: View,
  { points, sizes }: Points,
  i: number,
): void {
  const x = screenX(view, points[i * 2]!)
  const y = screenY(view, points[i * 2 + 1]!)
  const r = radiusOf(sizes, i)
  ctx.moveTo(x + r, y)
  ctx.arc(x, y, r, 0, Math.PI * 2)
}

/** One path for all the points of one color, or a path for each point with its color. */
function drawPoints(
  ctx: CanvasRenderingContext2D,
  view: View,
  items: Points,
  colors: ResolvedColors,
): void {
  const count = items.points.length / 2
  if ('perItem' in colors) {
    for (let i = 0; i < count; i++) {
      if (isOut(view, items, i)) continue
      ctx.fillStyle = colorAt(colors, i)
      ctx.beginPath()
      addPoint(ctx, view, items, i)
      ctx.fill()
    }
    return
  }
  ctx.fillStyle = colorAt(colors, 0)
  ctx.beginPath()
  for (let i = 0; i < count; i++) if (!isOut(view, items, i)) addPoint(ctx, view, items, i)
  if (count > 0) ctx.fill()
}

/**
 * The same renderer on a 2D canvas, for a browser with no WebGL2. It is slower: use it for a
 * chart of some 10,000 points, or as a last fallback. It gives null when the canvas has no 2D
 * context (for example, when it already has a WebGL context).
 */
export function createCanvas2DRenderer(
  canvas: Canvas2DLike,
  options: RendererOptions = {},
): Renderer | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  let boxes: Float32Array = new Float32Array(0)
  let boxColors: ResolvedColors = { constant: defaultColors(options).box }
  let lines: Float32Array = new Float32Array(0)
  let lineColors: ResolvedColors = { constant: defaultColors(options).line }
  let lineWidth = 1
  let points: Float32Array = new Float32Array(0)
  let pointColors: ResolvedColors = { constant: defaultColors(options).point }
  let pointSizes: ResolvedSizes = { constant: 4 }
  let viewport: Viewport = { x: 0, y: 0, zoom: 1 }
  let cssWidth = canvas.width || 1
  let cssHeight = canvas.height || 1
  let destroyed = false

  return {
    kind: 'canvas2d',
    get counts() {
      return { boxes: boxes.length / 4, lines: lines.length / 4, points: points.length / 2 }
    },

    setBoxes(data, boxOptions = {}) {
      const count = countOf(data, 4, 'boxes')
      boxes = data
      boxColors = resolveColors(boxOptions.colors, count, defaultColors(options).box)
    },

    setLines(data, lineOptions = {}) {
      const resolved = resolveLines(data, lineOptions, defaultColors(options).line)
      lines = resolved.segments
      lineColors = resolved.colors
      lineWidth = resolved.width
    },

    setPoints(data, pointOptions = {}) {
      const count = countOf(data, 2, 'points')
      points = data
      pointColors = resolveColors(pointOptions.colors, count, defaultColors(options).point)
      pointSizes = resolveSizes(pointOptions.sizes, count, 4)
    },

    setViewport(next) {
      viewport = { x: next.x, y: next.y, zoom: next.zoom }
    },

    resize(width, height, devicePixelRatio = 1) {
      cssWidth = Math.max(1, width)
      cssHeight = Math.max(1, height)
      canvas.width = Math.max(1, Math.round(width * devicePixelRatio))
      canvas.height = Math.max(1, Math.round(height * devicePixelRatio))
    },

    draw() {
      if (destroyed) return
      const ratio = canvas.width / cssWidth
      const view = { ...viewport, width: cssWidth, height: cssHeight }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (options.background) {
        ctx.fillStyle = css(...options.background)
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.lineWidth = lineWidth
      drawLines(ctx, view, lines, lineColors)
      drawBoxes(ctx, view, boxes, boxColors)
      drawPoints(ctx, view, { points, sizes: pointSizes }, pointColors)
    },

    destroy() {
      destroyed = true
    },
  }
}
