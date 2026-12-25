import {
  countOf,
  defaultColors,
  resolveColors,
  resolveLines,
  resolveSizes,
  type ColorInput,
  type ResolvedColors,
  type ResolvedSizes,
} from './buffers'
import type { RGBA } from './color'
import { projectionMatrix, type Viewport } from './viewport'

/** What the renderer needs of a canvas. An `HTMLCanvasElement` or an `OffscreenCanvas`. */
export interface CanvasLike {
  width: number
  height: number
  getContext(kind: 'webgl2', options?: WebGLContextAttributes): WebGL2RenderingContext | null
}

/** The options of `createRenderer`. */
export interface RendererOptions {
  /** The color that `draw` clears to. Default: transparent. */
  background?: RGBA
  /** The color of the boxes with no color. Default: a mid grey. */
  boxColor?: RGBA
  /** The color of the lines with no color. Default: a mid grey. */
  lineColor?: RGBA
  /** The color of the points with no color. Default: a mid grey. */
  pointColor?: RGBA
  /**
   * Keep the drawing after the browser shows it, so a test (or an export) can read the pixels.
   * Default false: it is slower.
   */
  preserveDrawingBuffer?: boolean
}

/** The options of `setBoxes`. */
export interface BoxOptions {
  /** One color for all the boxes, or 4 floats (r, g, b, a) for each box. */
  colors?: ColorInput
}

/** The options of `setLines`. */
export interface LineOptions {
  /** One color for all the lines, or 4 floats (r, g, b, a) for each line. */
  colors?: ColorInput
  /** The width of the lines, in CSS pixels at any zoom. Default 1. */
  width?: number
  /**
   * Draw each line as a horizontal bezier curve (as a left-to-right edge) of `segments`
   * segments. Default false: straight lines.
   */
  curve?: boolean
  /** The number of segments of a curve. Default 16. */
  segments?: number
}

/** The options of `setPoints`. */
export interface PointOptions {
  /** The diameter of the points in CSS pixels at any zoom: one for all, or one for each point. Default 4. */
  sizes?: number | Float32Array
  /** One color for all the points, or 4 floats (r, g, b, a) for each point. */
  colors?: ColorInput
}

/** The number of items that `draw` draws. */
export interface RendererCounts {
  boxes: number
  /** The straight segments: a curve has `segments` of them. */
  lines: number
  points: number
}

/**
 * A renderer of boxes, lines and points on a canvas. Positions are in flow units, and
 * `setViewport` maps them to the screen as the Spline DOM layer does:
 * `screen = flow * zoom + (x, y)`. Call `draw()` after a change; the renderer does not draw by
 * itself.
 */
export interface Renderer {
  /** `webgl2`, or `canvas2d` for the fallback of `createCanvas2DRenderer`. */
  readonly kind: 'webgl2' | 'canvas2d'
  /** The number of items of the last `set…` calls. */
  readonly counts: RendererCounts
  /** The boxes: `x, y, w, h` for each box, in flow units. */
  setBoxes(boxes: Float32Array, options?: BoxOptions): void
  /** The lines: `x1, y1, x2, y2` for each line, in flow units. */
  setLines(lines: Float32Array, options?: LineOptions): void
  /** The points: `x, y` for each point, in flow units. */
  setPoints(points: Float32Array, options?: PointOptions): void
  /** The viewport: the same `{ x, y, zoom }` as the DOM layer. */
  setViewport(viewport: Viewport): void
  /** The size of the canvas in CSS pixels, and the device pixel ratio (default 1). */
  resize(width: number, height: number, devicePixelRatio?: number): void
  /** Draws the lines, then the boxes, then the points. */
  draw(): void
  /** Frees the GPU buffers and the programs. The renderer draws nothing after it. */
  destroy(): void
}

let supported: boolean | null = null

/** True when the browser can make a WebGL2 context. False in Node and in a worker with no DOM. */
export function isWebGL2Supported(): boolean {
  if (supported !== null) return supported
  if (typeof document === 'undefined') return false
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2')
  supported = gl !== null
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return supported
}

// The shaders. Every program maps flow units to clip space with `u_matrix` (projectionMatrix),
// and adds the sizes in CSS pixels with `u_size`, the size of the canvas in CSS pixels.

const BOX_VERTEX = `#version 300 es
in vec2 a_corner;
in vec4 a_rect;
in vec4 a_color;
uniform mat3 u_matrix;
out vec4 v_color;
void main() {
  vec3 p = u_matrix * vec3(a_rect.xy + a_corner * a_rect.zw, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
  v_color = a_color;
}`

const LINE_VERTEX = `#version 300 es
in vec2 a_corner;
in vec4 a_segment;
in vec4 a_color;
uniform mat3 u_matrix;
uniform vec2 u_size;
uniform float u_width;
out vec4 v_color;
void main() {
  vec2 half_size = u_size * 0.5;
  vec2 p1 = (u_matrix * vec3(a_segment.xy, 1.0)).xy * half_size;
  vec2 p2 = (u_matrix * vec3(a_segment.zw, 1.0)).xy * half_size;
  vec2 d = p2 - p1;
  float len = length(d);
  vec2 normal = len > 0.0 ? vec2(-d.y, d.x) / len : vec2(0.0);
  vec2 p = mix(p1, p2, a_corner.x) + normal * a_corner.y * u_width * 0.5;
  gl_Position = vec4(p / half_size, 0.0, 1.0);
  v_color = a_color;
}`

const POINT_VERTEX = `#version 300 es
in vec2 a_corner;
in vec2 a_point;
in float a_diameter;
in vec4 a_color;
uniform mat3 u_matrix;
uniform vec2 u_size;
uniform float u_ratio;
out vec4 v_color;
out vec2 v_corner;
out float v_diameter;
void main() {
  vec3 p = u_matrix * vec3(a_point, 1.0);
  float d = a_diameter * u_ratio;
  // One more pixel than the diameter, for the soft edge.
  vec2 offset = a_corner * (d + 1.0) / u_size;
  gl_Position = vec4(p.xy + offset, 0.0, 1.0);
  v_color = a_color;
  v_corner = a_corner;
  v_diameter = d;
}`

const FLAT_FRAGMENT = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 color;
void main() {
  color = vec4(v_color.rgb * v_color.a, v_color.a);
}`

const POINT_FRAGMENT = `#version 300 es
precision mediump float;
in vec4 v_color;
in vec2 v_corner;
in float v_diameter;
out vec4 color;
void main() {
  // The distance from the center, in pixels, and an edge of one pixel.
  float r = length(v_corner) * (v_diameter + 1.0) * 0.5;
  float alpha = v_color.a * clamp(v_diameter * 0.5 - r + 0.5, 0.0, 1.0);
  if (alpha <= 0.0) discard;
  color = vec4(v_color.rgb * alpha, alpha);
}`

interface Program {
  program: WebGLProgram
  attribute(name: string): number
  uniform(name: string): WebGLUniformLocation | null
}

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const shader = (type: number, source: string) => {
    const s = gl.createShader(type)
    if (!s) throw new Error('@spline-ts/webgl: no shader')
    gl.shaderSource(s, source)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(`@spline-ts/webgl: shader: ${gl.getShaderInfoLog(s) ?? ''}`)
    }
    return s
  }
  const program = gl.createProgram()
  if (!program) throw new Error('@spline-ts/webgl: no program')
  const vs = shader(gl.VERTEX_SHADER, vertex)
  const fs = shader(gl.FRAGMENT_SHADER, fragment)
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`@spline-ts/webgl: program: ${gl.getProgramInfoLog(program) ?? ''}`)
  }
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  return {
    program,
    attribute: name => gl.getAttribLocation(program, name),
    uniform: name => gl.getUniformLocation(program, name),
  }
}

/** One instanced layer: a vertex array, a geometry buffer and a color buffer. */
interface Layer {
  vao: WebGLVertexArrayObject
  geometry: WebGLBuffer
  colors: WebGLBuffer
  sizes: WebGLBuffer | null
  count: number
}

function createBuffer(gl: WebGL2RenderingContext): WebGLBuffer {
  const b = gl.createBuffer()
  if (!b) throw new Error('@spline-ts/webgl: no buffer')
  return b
}

/** A buffer with the corners of two triangles. */
function createQuad(gl: WebGL2RenderingContext, corners: number[]): WebGLBuffer {
  const b = createBuffer(gl)
  gl.bindBuffer(gl.ARRAY_BUFFER, b)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW)
  return b
}

function createLayer(
  gl: WebGL2RenderingContext,
  program: Program,
  corners: WebGLBuffer,
  { name, size, withSizes }: { name: string; size: number; withSizes: boolean },
): Layer {
  const vao = gl.createVertexArray()
  if (!vao) throw new Error('@spline-ts/webgl: no vertex array')
  gl.bindVertexArray(vao)
  const corner = program.attribute('a_corner')
  gl.bindBuffer(gl.ARRAY_BUFFER, corners)
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
  const geometry = createBuffer(gl)
  const location = program.attribute(name)
  gl.bindBuffer(gl.ARRAY_BUFFER, geometry)
  gl.enableVertexAttribArray(location)
  gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0)
  gl.vertexAttribDivisor(location, 1)
  const colors = createBuffer(gl)
  const color = program.attribute('a_color')
  gl.bindBuffer(gl.ARRAY_BUFFER, colors)
  gl.vertexAttribPointer(color, 4, gl.FLOAT, false, 0, 0)
  gl.vertexAttribDivisor(color, 1)
  let sizes: WebGLBuffer | null = null
  if (withSizes) {
    sizes = createBuffer(gl)
    const diameter = program.attribute('a_diameter')
    gl.bindBuffer(gl.ARRAY_BUFFER, sizes)
    gl.vertexAttribPointer(diameter, 1, gl.FLOAT, false, 0, 0)
    gl.vertexAttribDivisor(diameter, 1)
  }
  gl.bindVertexArray(null)
  return { vao, geometry, colors, sizes, count: 0 }
}

/** One kind of item: its program, the corners of its quad and its layer. */
interface Part {
  program: Program
  corners: WebGLBuffer
  layer: Layer
}

/** The three kinds of items of a renderer. */
function createParts(gl: WebGL2RenderingContext): { box: Part; line: Part; point: Part } {
  const boxProgram = compile(gl, BOX_VERTEX, FLAT_FRAGMENT)
  const lineProgram = compile(gl, LINE_VERTEX, FLAT_FRAGMENT)
  const pointProgram = compile(gl, POINT_VERTEX, POINT_FRAGMENT)

  // The corners of the quads: a unit square for a box, a strip from (0, -1) to (1, 1) for a
  // line, and a square from (-1, -1) to (1, 1) for a point. Two triangles each.
  const boxCorners = createQuad(gl, [0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1])
  const lineCorners = createQuad(gl, [0, -1, 1, -1, 0, 1, 0, 1, 1, -1, 1, 1])
  const pointCorners = createQuad(gl, [-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1])

  const boxes = createLayer(gl, boxProgram, boxCorners, {
    name: 'a_rect',
    size: 4,
    withSizes: false,
  })
  const lines = createLayer(gl, lineProgram, lineCorners, {
    name: 'a_segment',
    size: 4,
    withSizes: false,
  })
  const points = createLayer(gl, pointProgram, pointCorners, {
    name: 'a_point',
    size: 2,
    withSizes: true,
  })
  return {
    box: { program: boxProgram, corners: boxCorners, layer: boxes },
    line: { program: lineProgram, corners: lineCorners, layer: lines },
    point: { program: pointProgram, corners: pointCorners, layer: points },
  }
}

function upload(gl: WebGL2RenderingContext, target: WebGLBuffer, data: Float32Array): void {
  gl.bindBuffer(gl.ARRAY_BUFFER, target)
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
}

function uploadColors(gl: WebGL2RenderingContext, part: Part, colors: ResolvedColors): void {
  gl.bindVertexArray(part.layer.vao)
  const location = part.program.attribute('a_color')
  if ('perItem' in colors) {
    upload(gl, part.layer.colors, colors.perItem)
    gl.enableVertexAttribArray(location)
  } else {
    gl.disableVertexAttribArray(location)
  }
  gl.bindVertexArray(null)
}

/** A constant color goes in the generic value of the attribute, at each draw. */
function constantColor(gl: WebGL2RenderingContext, program: Program, colors: ResolvedColors): void {
  if ('constant' in colors) gl.vertexAttrib4f(program.attribute('a_color'), ...colors.constant)
}

function useProgram(gl: WebGL2RenderingContext, program: Program, matrix: Float32Array): void {
  gl.useProgram(program.program)
  gl.uniformMatrix3fv(program.uniform('u_matrix'), false, matrix)
}

/**
 * A WebGL2 renderer on `canvas`, or null when the browser has no WebGL2 (then use the DOM
 * layer, or `createCanvas2DRenderer`). It draws instanced quads: one draw call for all the
 * boxes, one for all the lines and one for all the points.
 */
export function createRenderer(canvas: CanvasLike, options: RendererOptions = {}): Renderer | null {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
  })
  if (!gl) return null

  const { box, line, point } = createParts(gl)
  const boxes = box.layer
  const lines = line.layer
  const points = point.layer

  let boxColors: ResolvedColors = { constant: defaultColors(options).box }
  let lineColors: ResolvedColors = { constant: defaultColors(options).line }
  let pointColors: ResolvedColors = { constant: defaultColors(options).point }
  let pointSizes: ResolvedSizes = { constant: 4 }
  let lineWidth = 1
  let viewport: Viewport = { x: 0, y: 0, zoom: 1 }
  let cssWidth = canvas.width || 1
  let cssHeight = canvas.height || 1
  let destroyed = false

  const drawLines = (matrix: Float32Array, ratio: number) => {
    useProgram(gl, line.program, matrix)
    gl.uniform2f(line.program.uniform('u_size'), canvas.width, canvas.height)
    gl.uniform1f(line.program.uniform('u_width'), lineWidth * ratio)
    gl.bindVertexArray(lines.vao)
    constantColor(gl, line.program, lineColors)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, lines.count)
  }

  const drawBoxes = (matrix: Float32Array) => {
    useProgram(gl, box.program, matrix)
    gl.bindVertexArray(boxes.vao)
    constantColor(gl, box.program, boxColors)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, boxes.count)
  }

  const drawPoints = (matrix: Float32Array, ratio: number) => {
    useProgram(gl, point.program, matrix)
    gl.uniform2f(point.program.uniform('u_size'), canvas.width, canvas.height)
    gl.uniform1f(point.program.uniform('u_ratio'), ratio)
    gl.bindVertexArray(points.vao)
    constantColor(gl, point.program, pointColors)
    if ('constant' in pointSizes) {
      gl.vertexAttrib1f(point.program.attribute('a_diameter'), pointSizes.constant)
    }
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, points.count)
  }

  const renderer: Renderer = {
    kind: 'webgl2',
    get counts() {
      return { boxes: boxes.count, lines: lines.count, points: points.count }
    },

    setBoxes(data, boxOptions = {}) {
      boxes.count = countOf(data, 4, 'boxes')
      upload(gl, boxes.geometry, data)
      boxColors = resolveColors(boxOptions.colors, boxes.count, defaultColors(options).box)
      uploadColors(gl, box, boxColors)
    },

    setLines(data, lineOptions = {}) {
      const resolved = resolveLines(data, lineOptions, defaultColors(options).line)
      lines.count = resolved.segments.length / 4
      lineWidth = resolved.width
      upload(gl, lines.geometry, resolved.segments)
      lineColors = resolved.colors
      uploadColors(gl, line, lineColors)
    },

    setPoints(data, pointOptions = {}) {
      points.count = countOf(data, 2, 'points')
      upload(gl, points.geometry, data)
      pointColors = resolveColors(pointOptions.colors, points.count, defaultColors(options).point)
      uploadColors(gl, point, pointColors)
      pointSizes = resolveSizes(pointOptions.sizes, points.count, 4)
      gl.bindVertexArray(points.vao)
      const diameter = point.program.attribute('a_diameter')
      if ('perItem' in pointSizes) {
        upload(gl, points.sizes!, pointSizes.perItem)
        gl.enableVertexAttribArray(diameter)
      } else {
        gl.disableVertexAttribArray(diameter)
      }
      gl.bindVertexArray(null)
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
      if (destroyed || gl.isContextLost()) return
      gl.viewport(0, 0, canvas.width, canvas.height)
      const [r, g, b, a] = options.background ?? [0, 0, 0, 0]
      gl.clearColor(r * a, g * a, b * a, a)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      const matrix = projectionMatrix(viewport, cssWidth, cssHeight)
      // The scale from CSS pixels to device pixels: the widths and the sizes are in CSS pixels.
      const ratio = canvas.width / cssWidth

      if (lines.count > 0) drawLines(matrix, ratio)
      if (boxes.count > 0) drawBoxes(matrix)
      if (points.count > 0) drawPoints(matrix, ratio)
      gl.bindVertexArray(null)
    },

    destroy() {
      if (destroyed) return
      destroyed = true
      for (const l of [boxes, lines, points]) {
        gl.deleteVertexArray(l.vao)
        gl.deleteBuffer(l.geometry)
        gl.deleteBuffer(l.colors)
        if (l.sizes) gl.deleteBuffer(l.sizes)
      }
      for (const part of [box, line, point]) gl.deleteBuffer(part.corners)
      for (const part of [box, line, point]) gl.deleteProgram(part.program.program)
    },
  }
  return renderer
}
