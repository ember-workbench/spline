import { describe, expect, it } from 'vitest'
import { createCanvas2DRenderer } from '../src/index.ts'
import type { Renderer, RendererOptions } from '../src/index.ts'

/** A 2D context that writes each call and each new style to `log`. */
function fakeCanvas(width = 100, height = 50) {
  const log: string[] = []
  const number = (value: unknown) =>
    typeof value === 'number' ? Math.round(value * 1000) / 1000 : value
  const methods = [
    'setTransform',
    'clearRect',
    'fillRect',
    'beginPath',
    'moveTo',
    'lineTo',
    'arc',
    'stroke',
    'fill',
  ]
  const context = Object.fromEntries(
    methods.map(name => [
      name,
      (...args: unknown[]) => void log.push(`${name}(${args.map(number).join(',')})`),
    ]),
  )
  for (const name of ['fillStyle', 'strokeStyle', 'lineWidth']) {
    Object.defineProperty(context, name, { set: value => void log.push(`${name}=${value}`) })
  }
  const canvas = {
    width,
    height,
    getContext: () => context as unknown as CanvasRenderingContext2D,
  }
  return { canvas, log }
}

/** The calls of one `draw`, without the transform and the clear that each draw starts with. */
function drawn(set: (renderer: Renderer) => void, options?: RendererOptions): string[] {
  const { canvas, log } = fakeCanvas()
  const renderer = createCanvas2DRenderer(canvas, options)!
  set(renderer)
  log.length = 0
  renderer.draw()
  expect(log.slice(0, 2)).toEqual(['setTransform(1,0,0,1,0,0)', 'clearRect(0,0,100,50)'])
  return log.slice(2)
}

/** What a draw of nothing does after the clear. */
const NOTHING = [
  'setTransform(1,0,0,1,0,0)',
  'lineWidth=1',
  'beginPath()',
  'fillStyle=rgba(140, 140, 140, 1)',
  'beginPath()',
]
const POINTS_START = ['fillStyle=rgba(140, 140, 140, 1)', 'beginPath()']
const LINES_START = ['setTransform(1,0,0,1,0,0)', 'lineWidth=1', 'beginPath()']

describe('createCanvas2DRenderer', () => {
  it('gives null for a canvas with no 2D context', () => {
    expect(createCanvas2DRenderer({ width: 1, height: 1, getContext: () => null })).toBeNull()
  })

  it('draws the background, and nothing for no item', () => {
    expect(drawn(() => {})).toEqual(NOTHING)
    expect(drawn(() => {}, { background: [1, 0, 0, 0.5] })).toEqual([
      'fillStyle=rgba(255, 0, 0, 0.5)',
      'fillRect(0,0,100,50)',
      ...NOTHING,
    ])
  })

  it('draws the lines of one color as one path', () => {
    const lines = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7])
    const calls = drawn(renderer => {
      renderer.setLines(lines, { colors: [0, 0, 1, 1], width: 3 })
      renderer.setViewport({ x: 10, y: 20, zoom: 2 })
    })
    expect(calls).toEqual([
      'setTransform(1,0,0,1,0,0)',
      'lineWidth=3',
      'beginPath()',
      'moveTo(10,22)',
      'lineTo(14,26)',
      'moveTo(18,30)',
      'lineTo(22,34)',
      'strokeStyle=rgba(0, 0, 255, 1)',
      'stroke()',
      ...POINTS_START,
    ])
  })

  it('draws a path for each line when each line has a color', () => {
    const calls = drawn(renderer =>
      renderer.setLines(new Float32Array([0, 1, 2, 3, 4, 5, 6, 7]), {
        colors: new Float32Array([1, 0, 0, 1, 0, 1, 0, 1]),
      }),
    )
    expect(calls).toEqual([
      'setTransform(1,0,0,1,0,0)',
      'lineWidth=1',
      'beginPath()',
      'moveTo(0,1)',
      'lineTo(2,3)',
      'strokeStyle=rgba(255, 0, 0, 1)',
      'stroke()',
      'beginPath()',
      'moveTo(4,5)',
      'lineTo(6,7)',
      'strokeStyle=rgba(0, 255, 0, 1)',
      'stroke()',
      ...POINTS_START,
    ])
  })

  it('draws a curve as its segments, with the color of the line', () => {
    const { canvas, log } = fakeCanvas()
    const renderer = createCanvas2DRenderer(canvas)!
    const line = new Float32Array([0, 0, 10, 10])
    renderer.setLines(line, { curve: true })
    expect(renderer.counts.lines).toBe(16)
    renderer.setLines(line, {
      curve: true,
      segments: 2,
      colors: new Float32Array([1, 0, 0, 1]),
    })
    expect(renderer.counts.lines).toBe(2)
    renderer.draw()
    expect(log.filter(call => call.startsWith('strokeStyle'))).toEqual([
      'strokeStyle=rgba(255, 0, 0, 1)',
      'strokeStyle=rgba(255, 0, 0, 1)',
    ])
    expect(log).toContain('lineTo(5,5)')
  })

  it('draws the boxes, each with its color', () => {
    const calls = drawn(renderer => {
      renderer.setBoxes(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]), {
        colors: new Float32Array([1, 0, 0, 1, 0, 1, 0, 1]),
      })
      renderer.setViewport({ x: 10, y: 20, zoom: 2 })
    })
    expect(calls).toEqual([
      ...LINES_START,
      'fillStyle=rgba(255, 0, 0, 1)',
      'fillRect(12,24,6,8)',
      'fillStyle=rgba(0, 255, 0, 1)',
      'fillRect(20,32,14,16)',
      ...POINTS_START,
    ])
  })

  it('draws the points of one color as one path, and skips the points out of the view', () => {
    const points = [
      [10, 10],
      // With a radius of 2, the view is from -2 to 102 and from -2 to 52.
      [-2, 10],
      [-3, 10],
      [102, 10],
      [103, 10],
      [10, -2],
      [10, -3],
      [10, 52],
      [10, 53],
    ].flat()
    expect(drawn(renderer => renderer.setPoints(new Float32Array(points)))).toEqual([
      ...LINES_START,
      ...POINTS_START,
      ...['10,10', '-2,10', '102,10', '10,-2', '10,52'].flatMap(at => {
        const [x, y] = at.split(',').map(Number) as [number, number]
        return [`moveTo(${x + 2},${y})`, `arc(${x},${y},2,0,6.283)`]
      }),
      'fill()',
    ])
  })

  it('draws a path for each point when each point has a color, with its size', () => {
    const calls = drawn(renderer =>
      renderer.setPoints(new Float32Array([10, 10, 500, 10, 20, 20]), {
        colors: new Float32Array([1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1]),
        sizes: new Float32Array([2, 4, 6]),
      }),
    )
    expect(calls).toEqual([
      ...LINES_START,
      'fillStyle=rgba(255, 0, 0, 1)',
      'beginPath()',
      'moveTo(11,10)',
      'arc(10,10,1,0,6.283)',
      'fill()',
      'fillStyle=rgba(0, 255, 0, 1)',
      'beginPath()',
      'moveTo(23,20)',
      'arc(20,20,3,0,6.283)',
      'fill()',
    ])
  })

  it('scales the drawing by the device pixel ratio, and culls in CSS pixels', () => {
    const { canvas, log } = fakeCanvas()
    const renderer = createCanvas2DRenderer(canvas)!
    renderer.resize(80, 40, 2)
    expect([canvas.width, canvas.height]).toEqual([160, 80])
    renderer.setPoints(new Float32Array([70, 30, 90, 30, 70, 45]))
    renderer.draw()
    expect(log).toContain('setTransform(2,0,0,2,0,0)')
    expect(log.filter(call => call.startsWith('arc'))).toEqual(['arc(70,30,2,0,6.283)'])
    renderer.resize(0, 0)
    expect([canvas.width, canvas.height]).toEqual([1, 1])
  })

  it('uses the default colors of the options for the items with no color', () => {
    const calls = drawn(
      renderer => {
        renderer.setLines(new Float32Array(4))
        renderer.setBoxes(new Float32Array(4))
        renderer.setPoints(new Float32Array(2))
      },
      { lineColor: [1, 0, 0, 1], boxColor: [0, 1, 0, 1], pointColor: [0, 0, 1, 1] },
    )
    expect(calls.filter(call => call.includes('Style'))).toEqual([
      'strokeStyle=rgba(255, 0, 0, 1)',
      'fillStyle=rgba(0, 255, 0, 1)',
      'fillStyle=rgba(0, 0, 255, 1)',
    ])
  })

  it('gives the counts, and draws nothing after destroy', () => {
    const { canvas, log } = fakeCanvas()
    const renderer = createCanvas2DRenderer(canvas)!
    renderer.setBoxes(new Float32Array(8))
    renderer.setPoints(new Float32Array(6))
    expect(renderer.kind).toBe('canvas2d')
    expect(renderer.counts).toEqual({ boxes: 2, lines: 0, points: 3 })
    renderer.destroy()
    renderer.draw()
    expect(log).toEqual([])
  })
})
