import type { RGBA } from './color'

/** Colors for a set of items: one for all of them, or 4 floats (r, g, b, a) for each item. */
export type ColorInput = RGBA | Float32Array

/** The colors of a set of items, as the renderer uploads them. */
export type ResolvedColors = { constant: RGBA } | { perItem: Float32Array }

/** The sizes of a set of items, as the renderer uploads them. */
export type ResolvedSizes = { constant: number } | { perItem: Float32Array }

/** A rectangle in flow units: its top left corner and its size. */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** A segment in flow units. */
export interface Segment {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** The number of items in `array`, with `stride` floats for each item. */
export function countOf(array: ArrayLike<number>, stride: number, name: string): number {
  if (array.length % stride !== 0) {
    throw new Error(`${name}: the length ${array.length} is not a multiple of ${stride}`)
  }
  return array.length / stride
}

/** Packs rectangles as `x, y, w, h` for `setBoxes`. */
export function toBoxArray(rects: readonly Rect[]): Float32Array {
  const out = new Float32Array(rects.length * 4)
  rects.forEach((rect, i) => out.set([rect.x, rect.y, rect.width, rect.height], i * 4))
  return out
}

/** Packs segments as `x1, y1, x2, y2` for `setLines`. */
export function toLineArray(segments: readonly Segment[]): Float32Array {
  const out = new Float32Array(segments.length * 4)
  segments.forEach((s, i) => out.set([s.x1, s.y1, s.x2, s.y2], i * 4))
  return out
}

/** One color for all `count` items, or the array of 4 floats for each item. */
export function resolveColors(
  colors: ColorInput | undefined,
  count: number,
  fallback: RGBA,
): ResolvedColors {
  if (colors === undefined) return { constant: fallback }
  if (!(colors instanceof Float32Array)) return { constant: colors }
  if (colors.length !== count * 4) {
    throw new Error(
      `colors: ${colors.length} floats for ${count} items; give 4 floats (r, g, b, a) for each item`,
    )
  }
  return { perItem: colors }
}

/** One size for all `count` items, or the array of one size for each item. */
export function resolveSizes(
  sizes: number | Float32Array | undefined,
  count: number,
  fallback: number,
): ResolvedSizes {
  if (sizes === undefined) return { constant: fallback }
  if (typeof sizes === 'number') return { constant: sizes }
  if (sizes.length !== count) throw new Error(`sizes: ${sizes.length} values for ${count} items`)
  return { perItem: sizes }
}

/**
 * Splits each line (`x1, y1, x2, y2`) into `segments` straight segments of a cubic bezier
 * curve. The curve leaves each end horizontally: its control points are at half of the
 * horizontal distance, as a left-to-right edge or a sankey link. A per-line color array gives
 * a color array with the color of each line for each of its segments.
 */
export function tessellateCurves(
  lines: Float32Array,
  segments: number,
  colors?: Float32Array,
): { segments: Float32Array; colors: Float32Array | null } {
  const count = countOf(lines, 4, 'lines')
  const steps = Math.max(1, Math.floor(segments))
  if (colors && colors.length !== count * 4) {
    throw new Error(`colors: ${colors.length} floats for ${count} lines`)
  }
  const out = new Float32Array(count * steps * 4)
  for (let i = 0; i < count; i++) writeCurve(out, lines, i, steps)
  return { segments: out, colors: colors ? repeatColors(colors, count, steps) : null }
}

/** Writes the `steps` segments of the line `i` to its place in `out`. */
function writeCurve(out: Float32Array, lines: Float32Array, i: number, steps: number): void {
  const x1 = lines[i * 4]!
  const y1 = lines[i * 4 + 1]!
  const x2 = lines[i * 4 + 2]!
  const y2 = lines[i * 4 + 3]!
  const offset = Math.abs(x2 - x1) / 2
  // The control points: (x1 + offset, y1) and (x2 - offset, y2).
  const c1x = x1 + offset
  const c2x = x2 - offset
  let o = i * steps * 4
  let px = x1
  let py = y1
  for (let s = 1; s <= steps; s++) {
    const t = s / steps
    const u = 1 - t
    const a = u * u * u
    const b = 3 * u * u * t
    const c = 3 * u * t * t
    const d = t * t * t
    const x = s === steps ? x2 : a * x1 + b * c1x + c * c2x + d * x2
    const y = s === steps ? y2 : a * y1 + b * y1 + c * y2 + d * y2
    out[o++] = px
    out[o++] = py
    out[o++] = x
    out[o++] = y
    px = x
    py = y
  }
}

/** The color of each of `count` lines, `steps` times. */
function repeatColors(colors: Float32Array, count: number, steps: number): Float32Array {
  const out = new Float32Array(count * steps * 4)
  for (let i = 0; i < count; i++) {
    const color = colors.subarray(i * 4, i * 4 + 4)
    for (let s = 0; s < steps; s++) out.set(color, (i * steps + s) * 4)
  }
  return out
}

/** The lines of a `setLines` call, as both renderers draw them. */
export interface ResolvedLines {
  segments: Float32Array
  colors: ResolvedColors
  width: number
}

/** The straight segments, the colors and the width of the lines: a curve gives its segments. */
export function resolveLines(
  data: Float32Array,
  options: { colors?: ColorInput; width?: number; curve?: boolean; segments?: number },
  fallback: RGBA,
): ResolvedLines {
  const colors = resolveColors(options.colors, countOf(data, 4, 'lines'), fallback)
  const width = options.width ?? 1
  if (!options.curve) return { segments: data, colors, width }
  const perLine = 'perItem' in colors ? colors.perItem : undefined
  const curved = tessellateCurves(data, options.segments ?? 16, perLine)
  return {
    segments: curved.segments,
    colors: curved.colors ? { perItem: curved.colors } : colors,
    width,
  }
}

/** The color of the items that have none. */
const GREY: RGBA = [0.55, 0.55, 0.55, 1]

/** The colors of the items with no color, from the options of a renderer. */
export function defaultColors(options: { boxColor?: RGBA; lineColor?: RGBA; pointColor?: RGBA }): {
  box: RGBA
  line: RGBA
  point: RGBA
} {
  return {
    box: options.boxColor ?? GREY,
    line: options.lineColor ?? GREY,
    point: options.pointColor ?? GREY,
  }
}

/**
 * The segments of a polyline (`x, y` for each point): each point joins the next one. A point
 * with a coordinate that is not finite leaves a gap.
 */
export function polylineSegments(points: Float32Array): Float32Array {
  const count = countOf(points, 2, 'points')
  const out = new Float32Array(Math.max(0, count - 1) * 4)
  let o = 0
  for (let i = 0; i + 1 < count; i++) {
    const x1 = points[i * 2]!
    const y1 = points[i * 2 + 1]!
    const x2 = points[i * 2 + 2]!
    const y2 = points[i * 2 + 3]!
    if (!Number.isFinite(x1 + y1 + x2 + y2)) continue
    out[o++] = x1
    out[o++] = y1
    out[o++] = x2
    out[o++] = y2
  }
  return o === out.length ? out : out.slice(0, o)
}
