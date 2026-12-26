// The MiniMap of Flow, from MiniMap.tsx and MiniMapNodes.tsx of @xyflow/react (MIT, Copyright (c)
// 2019-2025 webkid GmbH) @ 13.0.3: all the nodes as rects, and the view as a hole in a mask.
import Component from '@glimmer/component'
import { htmlSafe, type SafeString } from '@ember/template'
import { createCache, getValue } from '@glimmer/tracking/primitives/cache'
import { modifier } from 'ember-modifier'
import { getBoundsOfRects, type EdgeBase, type NodeBase, type Rect } from '@spline-ts/core'
import { t } from '../i18n.ts'
import { messages } from '../messages.ts'
import { minimapView, type MinimapView } from '../minimap-view.ts'
import type { FlowInstance } from './flow.gts'
import type { PanelPosition } from './controls.gts'

/** A color for each node: one color, or a function of the node. */
export type MiniMapNodeColor<NodeType extends NodeBase = NodeBase> =
  string | ((node: NodeType) => string | undefined)

export interface MiniMapSignature<NodeType extends NodeBase = NodeBase> {
  Element: HTMLDivElement
  Args: {
    /** The flow. `flow.MiniMap` binds it. */
    flow: FlowInstance<NodeType, EdgeBase>
    /** The corner of the flow. Default `bottom-right`. */
    position?: PanelPosition
    /** A drag on the minimap pans the flow. Default false. */
    pannable?: boolean
    /** The wheel on the minimap zooms the flow. Default false. */
    zoomable?: boolean
    /** A drag moves the view the other way. Default false. */
    inversePan?: boolean
    /** The zoom of one wheel step. Default 10. */
    zoomStep?: number
    /** The fill of the node rects. The default comes from the tokens of the theme. */
    nodeColor?: MiniMapNodeColor<NodeType>
    /** The stroke of the node rects. */
    nodeStrokeColor?: MiniMapNodeColor<NodeType>
    /** The corner radius of the node rects, in flow units. Default 5. */
    nodeBorderRadius?: number
    /** The width of the stroke of the node rects. Default 1. */
    nodeStrokeWidth?: number
    /** The color of the mask outside the view. */
    maskColor?: string
    /** The stroke of the view. */
    maskStrokeColor?: string
    /** The accessible name. Default "Mini map". */
    ariaLabel?: string
    /** The width in CSS pixels. Default 200. */
    width?: number
    /** The height in CSS pixels. Default 150. */
    height?: number
  }
}

interface NodeRect extends Rect {
  style: SafeString | undefined
}

const colorOf = <NodeType extends NodeBase>(
  color: MiniMapNodeColor<NodeType> | undefined,
  node: NodeType,
): string | undefined => (typeof color === 'function' ? color(node) : color)

/** The style with the given colors, or undefined when there is none. */
function colorStyle(fill: string | undefined, stroke: string | undefined): SafeString | undefined {
  const parts = [fill ? `fill: ${fill}` : '', stroke ? `stroke: ${stroke}` : ''].filter(Boolean)
  return parts.length > 0 ? htmlSafe(parts.join('; ')) : undefined
}

/**
 * A minimap of the flow: each node as a rect, also the nodes out of the view, and the view as a
 * hole in a mask. A node rect reads the tags of its node, and the mask reads the viewport tag, so
 * a pan renders only the mask and the `viewBox`. A drag (`@pannable`) pans the flow, and the
 * wheel (`@zoomable`) zooms it. The listeners are on the minimap, not on the nodes.
 */
export default class MiniMap<NodeType extends NodeBase = NodeBase> extends Component<
  MiniMapSignature<NodeType>
> {
  /** The box of all nodes in flow units, or null. It reads the node tags, not the viewport. */
  #bounds = createCache((): Rect | null => {
    const state = this.args.flow.state
    let bounds: Rect | null = null
    for (const id of state.allNodeIds()) {
      const box = this.#boxOf(id)
      if (box) bounds = bounds ? getBoundsOfRects(bounds, box) : box
    }
    return bounds
  })

  get position(): PanelPosition {
    return this.args.position ?? 'bottom-right'
  }

  get width(): number {
    return this.args.width ?? 200
  }

  get height(): number {
    return this.args.height ?? 150
  }

  get nodeIds(): readonly string[] {
    return this.args.flow.state.allNodeIds()
  }

  /** The box of a node that shows, reading its tags. */
  #boxOf(id: string): Rect | null {
    const state = this.args.flow.state
    const node = state.node(id)
    if (!node || node.hidden) return null
    state.nodeSize(id)
    return state.nodeBox(id)
  }

  /** The view of the minimap. It reads the viewport tag, the pane tag and the box of the nodes. */
  #view = createCache((): MinimapView | null => {
    const state = this.args.flow.state
    const pane = state.paneSize
    if (!pane) return null
    return minimapView(getValue(this.#bounds) ?? null, state.viewport, pane, {
      width: this.width,
      height: this.height,
    })
  })

  get view(): MinimapView | null {
    return getValue(this.#view) ?? null
  }

  get viewBox(): string | undefined {
    const box = this.view?.viewBox
    return box ? `${box.x} ${box.y} ${box.width} ${box.height}` : undefined
  }

  get maskStyle(): SafeString | undefined {
    return colorStyle(this.args.maskColor, this.args.maskStrokeColor)
  }

  get maskStrokeWidth(): number {
    return this.view?.viewScale ?? 1
  }

  /** The rect of the node `id`, or null for a hidden node. */
  rectOf = (id: string): NodeRect | null => {
    const box = this.#boxOf(id)
    if (!box) return null
    const node = this.args.flow.state.store.nodeLookup.get(id)?.internals.userNode
    const fill = node ? colorOf(this.args.nodeColor, node) : undefined
    const stroke = node ? colorOf(this.args.nodeStrokeColor, node) : undefined
    return { ...box, style: colorStyle(fill, stroke) }
  }

  get radius(): number {
    return this.args.nodeBorderRadius ?? 5
  }

  get strokeWidth(): number {
    return this.args.nodeStrokeWidth ?? 1
  }

  /** Pans the flow by a move of the pointer on the minimap, in page pixels. */
  #panBy(svg: SVGSVGElement, dx: number, dy: number): void {
    const view = this.view
    if (!view) return
    const flow = this.args.flow
    const { x, y, zoom } = flow.state.peekViewport()
    // The page pixels of one CSS pixel of the minimap (a CSS transform around the flow).
    const pageScale = svg.getBoundingClientRect().width / this.width || 1
    const move = (view.viewScale * zoom * (this.args.inversePan ? -1 : 1)) / pageScale
    void flow.setViewport({ x: x - dx * move, y: y - dy * move, zoom })
  }

  /** The drag and the wheel, on the minimap element. */
  interact = modifier((svg: SVGSVGElement) => {
    /** Ends the drag in progress: the listeners of a drag are on the window. */
    let endDrag: (() => void) | null = null
    const onPointerDown = (down: PointerEvent) => {
      if (!this.args.pannable || down.button !== 0) return
      down.preventDefault()
      endDrag?.()
      let last = { x: down.clientX, y: down.clientY }
      const onMove = (event: PointerEvent) => {
        if (event.pointerId !== down.pointerId) return
        this.#panBy(svg, event.clientX - last.x, event.clientY - last.y)
        last = { x: event.clientX, y: event.clientY }
      }
      const onEnd = (event: PointerEvent) => {
        if (event.pointerId === down.pointerId) endDrag?.()
      }
      endDrag = () => {
        endDrag = null
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onEnd)
        window.removeEventListener('pointercancel', onEnd)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onEnd)
      window.addEventListener('pointercancel', onEnd)
    }
    const onWheel = (event: WheelEvent) => {
      if (!this.args.zoomable) return
      event.preventDefault()
      const flow = this.args.flow
      const step = this.args.zoomStep ?? 10
      const delta = -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002)
      void flow.zoomTo(flow.state.peekViewport().zoom * Math.pow(2, delta * step))
    }
    svg.addEventListener('pointerdown', onPointerDown)
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      endDrag?.()
      svg.removeEventListener('pointerdown', onPointerDown)
      svg.removeEventListener('wheel', onWheel)
    }
  })

  <template>
    <div
      class='spline-panel spline-panel-{{this.position}} spline-minimap spline-nopan nowheel'
      data-position={{this.position}}
      data-test-spline-minimap
      ...attributes
    >
      <svg
        width={{this.width}}
        height={{this.height}}
        viewBox={{this.viewBox}}
        class='spline-minimap-svg{{if @pannable " pannable"}}'
        role='img'
        aria-label={{if @ariaLabel @ariaLabel (t messages.minimapLabel)}}
        data-test-spline-minimap-svg
        {{this.interact}}
      >
        {{#if this.view}}
          {{#each this.nodeIds key='@identity' as |id|}}
            {{#let (this.rectOf id) as |box|}}
              {{#if box}}
                <rect
                  class='spline-minimap-node'
                  x={{box.x}}
                  y={{box.y}}
                  width={{box.width}}
                  height={{box.height}}
                  rx={{this.radius}}
                  ry={{this.radius}}
                  stroke-width={{this.strokeWidth}}
                  style={{box.style}}
                  data-id={{id}}
                  data-test-spline-minimap-node
                />
              {{/if}}
            {{/let}}
          {{/each}}
          <path
            class='spline-minimap-mask'
            d={{this.view.maskPath}}
            fill-rule='evenodd'
            stroke-width={{this.maskStrokeWidth}}
            style={{this.maskStyle}}
            data-test-spline-minimap-mask
          />
        {{/if}}
      </svg>
    </div>
  </template>
}
