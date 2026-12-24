/** The options of `exportPng`. */
export interface PngExportOptions {
  /** The pixels for each SVG unit. Use 2 for a sharp image on a high-density screen. The default is 1. */
  scale?: number
  /** The background color. The default is none (transparent). */
  background?: string
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(tag)
  return match?.[1]
}

function length(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const match = /^\s*([0-9]*\.?[0-9]+)\s*(px)?\s*$/.exec(value)
  return match ? Number(match[1]) : undefined
}

/**
 * The size of an SVG string, from the `width` and the `height` of its root element (in pixels),
 * or else from its `viewBox`.
 *
 * @throws An `Error` when the SVG has no size.
 */
export function svgSize(svg: string): { width: number; height: number } {
  const tag = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? ''
  const width = length(attribute(tag, 'width'))
  const height = length(attribute(tag, 'height'))
  if (width !== undefined && height !== undefined) return { width, height }
  const size = viewBoxSize(attribute(tag, 'viewBox'))
  if (!size)
    throw new Error('exportPng: the SVG has no size (no width and height, and no viewBox).')
  return size
}

/** The size of a `viewBox` (`x y width height`), when it has four numbers. */
function viewBoxSize(value: string | undefined): { width: number; height: number } | undefined {
  const box = value
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  if (box?.length !== 4 || !box.every(Number.isFinite)) return undefined
  return { width: box[2] ?? 0, height: box[3] ?? 0 }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('exportPng: the browser could not load the SVG.'))
    image.src = url
  })
}

/**
 * Draws an SVG string (for example from `exportSvg`) on a canvas, and returns a PNG `Blob`.
 * It uses an `Image` and a `<canvas>`, so it needs a browser. The canvas size is the SVG size
 * times `scale`, rounded up.
 *
 * @example
 * ```ts
 * const png = await exportPng(exportSvg(nodes, edges), { scale: 2 })
 * ```
 * @returns A promise that rejects when `scale` is not above 0, when the SVG has no size, when
 *   the page has no 2D canvas, or when the browser cannot load or encode the image.
 */
export async function exportPng(svg: string, options?: PngExportOptions): Promise<Blob> {
  const scale = options?.scale ?? 1
  if (!(scale > 0) || !Number.isFinite(scale)) {
    throw new Error(`exportPng: the scale must be a finite number above 0, not ${scale}.`)
  }
  const { width, height } = svgSize(svg)
  if (typeof document === 'undefined') throw new Error('exportPng: it needs a browser document.')
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(width * scale))
  canvas.height = Math.max(1, Math.ceil(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('exportPng: the page has no 2D canvas.')

  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = await loadImage(url)
    if (options?.background !== undefined) {
      context.fillStyle = options.background
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
  } finally {
    URL.revokeObjectURL(url)
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('exportPng: the browser could not encode the PNG.'))
    }, 'image/png')
  })
}
