// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exportPng, exportSvg, svgSize } from '@spline-ts/io'

// jsdom has no canvas, loads no image and has no URL.createObjectURL. The tests give fakes for
// these browser parts, and check the steps of exportPng between them.
describe('svgSize', () => {
  it('reads the width and the height of the root element', () => {
    const svg = exportSvg(
      [{ id: 'a', position: { x: 0, y: 0 }, width: 100, height: 40, data: {} }],
      [],
    )
    expect(svgSize(svg)).toEqual({ width: 140, height: 80 })
  })

  it('falls back to the viewBox', () => {
    expect(svgSize('<svg viewBox="0 0 30 20"></svg>')).toEqual({ width: 30, height: 20 })
  })

  it('throws for a text with no size', () => {
    expect(() => svgSize('<svg></svg>')).toThrow(/size/)
    expect(() => svgSize('<svg width="10" viewBox="0 0 30"></svg>')).toThrow(/size/)
    expect(() => svgSize('<svg width="50%" height="9" viewBox="0 0 x 20"></svg>')).toThrow(/size/)
  })
})

describe('exportPng', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('draws the SVG on a canvas of the SVG size times the scale, and encodes a PNG', async () => {
    const drawn: unknown[][] = []
    const context = {
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage: (...args: unknown[]) => drawn.push(args),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    )
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation(callback => callback(new Blob(['png'], { type: 'image/png' })))
    const sources: string[] = []
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(value: string) {
          sources.push(value)
          queueMicrotask(() => this.onload?.())
        }
      },
    )
    const created: Blob[] = []
    const revoked: string[] = []
    vi.stubGlobal('URL', {
      createObjectURL: (blob: Blob) => {
        created.push(blob)
        return 'blob:svg'
      },
      revokeObjectURL: (url: string) => revoked.push(url),
    })

    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="80"></svg>'
    const png = await exportPng(svg, { scale: 2, background: '#fff' })

    expect(png.type).toBe('image/png')
    expect(created[0]?.type).toBe('image/svg+xml;charset=utf-8')
    expect(sources).toEqual(['blob:svg'])
    expect(revoked).toEqual(['blob:svg'])
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 280, 160)
    expect(drawn[0]?.slice(1)).toEqual([0, 0, 280, 160])
    expect(toBlob.mock.calls[0]?.[1]).toBe('image/png')
  })

  it('rejects when the page has no 2D canvas', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const svg = exportSvg([{ id: 'a', position: { x: 0, y: 0 }, data: {} }], [])
    await expect(exportPng(svg, { scale: 2 })).rejects.toThrow(/2D canvas/)
  })

  it('rejects a scale that is not above 0', async () => {
    await expect(exportPng('<svg width="1" height="1"></svg>', { scale: 0 })).rejects.toThrow(
      /scale/,
    )
  })
})
