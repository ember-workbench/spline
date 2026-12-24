import Component from '@glimmer/component'
import { modifier } from 'ember-modifier'
import type { EdgeBase, NodeBase, Rect, Viewport } from '@spline-ts/core'
import type { Renderer } from '@spline-ts/webgl'
import type { FlowState } from '../flow-state.ts'

export interface LodLayerSignature {
  Args: { flow: FlowState<NodeBase, EdgeBase> }
}

type State = 'loading' | 'on'

interface Layer {
  renderer: Promise<Renderer | null>
  /** The version of the data of the last pack: a pan draws again with no new pack. */
  packed: number | null
  /** The edges of the last pack. */
  edges: number
}

/** Reads a color token of the flow, for the renderer. */
function token(element: Element, name: string, fallback: string): string {
  const value = getComputedStyle(element).getPropertyValue(name).trim()
  return value || fallback
}

/** The boxes of the nodes that show, by id. */
function shownBoxes(flow: FlowState<NodeBase, EdgeBase>): Map<string, Rect> {
  const boxes = new Map<string, Rect>()
  for (const node of flow.store.nodeLookup.values()) {
    const box = flow.nodeBox(node.id)
    if (box && !node.hidden && !flow.isCollapsedChild(node.id)) boxes.set(node.id, box)
  }
  return boxes
}

/** Four numbers for each box: x, y, the width and the height. */
function packBoxes(boxes: ReadonlyMap<string, Rect>): Float32Array {
  const data = new Float32Array(boxes.size * 4)
  let i = 0
  for (const { x, y, width, height } of boxes.values()) data.set([x, y, width, height], 4 * i++)
  return data
}

/** Four numbers for each edge: from the right side of its source to the left side of its target. */
function packLines(edges: readonly EdgeBase[], boxes: ReadonlyMap<string, Rect>): Float32Array {
  const data = new Float32Array(edges.length * 4)
  let i = 0
  for (const { source, target } of edges) {
    const a = boxes.get(source)
    const b = boxes.get(target)
    if (a && b) data.set([a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2], 4 * i++)
  }
  return data.subarray(0, i * 4)
}

/**
 * The level of detail layer (WI-7, FR-10): a canvas under the node layer. Below the threshold it
 * draws each node as a box and each edge as a line. It loads `@spline-ts/webgl` with `import()`
 * the first time it shows, so a flow that stays above the threshold loads no WebGL code (NFR-6).
 * With no WebGL2, it uses the 2D canvas renderer of the same package.
 *
 * The data and the viewport are arguments of the modifier: Glimmer runs it again when the nodes
 * change (`version`) or the viewport changes, in the frame that moves the DOM viewport.
 */
export default class LodLayer extends Component<LodLayerSignature> {
  /** The renderer of each canvas. A canvas comes each time that the layer shows. */
  readonly #layers = new WeakMap<HTMLCanvasElement, Layer>()

  draw = modifier(
    (
      canvas: HTMLCanvasElement,
      [flow, viewport, version]: [FlowState<NodeBase, EdgeBase>, Viewport, number],
    ) => {
      const layer = this.#layerOf(canvas)
      void layer.renderer
        .then(renderer => {
          if (!canvas.isConnected) return
          if (!renderer) throw new Error('no renderer: the canvas has no WebGL2 and no 2D context')
          const pane = flow.paneSize
          if (pane) renderer.resize(pane.width, pane.height, window.devicePixelRatio || 1)
          this.#pack(renderer, layer, flow, version)
          renderer.setViewport(viewport)
          renderer.draw()
          canvas.dataset['state'] = 'on' satisfies State
          canvas.dataset['boxes'] = String(renderer.counts.boxes)
          canvas.dataset['edges'] = String(layer.edges)
          canvas.dataset['renderer'] = renderer.kind
        })
        .catch((error: unknown) => {
          canvas.dataset['state'] = 'error'
          canvas.dataset['error'] = String(error)
        })
    },
  )

  #layerOf(canvas: HTMLCanvasElement): Layer {
    const known = this.#layers.get(canvas)
    if (known) return known
    const layer: Layer = { renderer: this.#load(canvas), packed: null, edges: 0 }
    this.#layers.set(canvas, layer)
    return layer
  }

  async #load(canvas: HTMLCanvasElement): Promise<Renderer | null> {
    const webgl = await import('@spline-ts/webgl')
    const color = (name: string, fallback: string) =>
      webgl.parseCssColor(token(canvas, name, fallback)) ??
      webgl.parseCssColor(fallback) ??
      undefined
    const options = {
      background: color('--spline-background', '#ffffff'),
      boxColor: color('--spline-lod-node', '#a1a1aa'),
      lineColor: color('--spline-edge-stroke', '#b1b1b7'),
    }
    // Ask for WebGL2 on a test canvas first: a canvas that gave a WebGL2 context gives no 2D one.
    if (webgl.isWebGL2Supported()) {
      const renderer = webgl.createRenderer(canvas, options)
      if (renderer) return renderer
    }
    return webgl.createCanvas2DRenderer(canvas, options)
  }

  #pack(
    renderer: Renderer,
    layer: Layer,
    flow: FlowState<NodeBase, EdgeBase>,
    version: number,
  ): void {
    if (layer.packed === version) return
    layer.packed = version
    const boxes = shownBoxes(flow)
    renderer.setBoxes(packBoxes(boxes))
    const lines = packLines(flow.visibleEdges(), boxes)
    layer.edges = lines.length / 4
    renderer.setLines(lines, { curve: true })
  }

  <template>
    {{#if @flow.lodActive}}
      <canvas
        class='spline-lod'
        aria-hidden='true'
        data-state='loading'
        data-test-spline-lod
        {{this.draw @flow @flow.viewport @flow.version}}
      ></canvas>
    {{/if}}
  </template>
}
