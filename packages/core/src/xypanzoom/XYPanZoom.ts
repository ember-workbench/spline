// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/xypanzoom/XYPanZoom.ts @ 1.0.1.
import { type ZoomTransform, zoom, zoomTransform } from 'd3-zoom'
import { select } from 'd3-selection'
import { interpolateZoom, interpolate } from 'd3-interpolate'

import {
  type CoordinateExtent,
  type Viewport,
  type PanZoomTransformOptions,
  type PanZoomUpdateOptions,
  type PanZoomParams,
  type D3SelectionInstance,
  type D3ZoomHandler,
  type D3ZoomInstance,
  type PanZoomInstance,
} from '../types'
import { clamp, isNumeric } from '../utils'
import { getD3Transition, viewportToTransform, wheelDelta } from './utils'
import {
  createPanOnScrollHandler,
  createPanZoomEndHandler,
  createPanZoomHandler,
  createPanZoomStartHandler,
  createZoomOnScrollHandler,
} from './eventhandler'
import { createFilter } from './filter'
// The d3-zoom calls here pass the source event (see d3-zoom.ts).
import type {} from './d3-zoom'

export type ZoomPanValues = {
  isZoomingOrPanning: boolean
  prevViewport: Viewport
  mouseButton: number
  timerId: ReturnType<typeof setTimeout> | undefined
  panScrollTimeout: ReturnType<typeof setTimeout> | undefined
  isPanScrolling: boolean
  // only set for mouse and touch drags; the drag starts once the pointer moved further than paneDragThreshold
  pointerDrag: {
    isTouch: boolean
    // identifier of the first touch, used to measure the distance of touch drags
    touchId: number | null
    startX: number
    startY: number
    startTransform: ZoomTransform
    thresholdCrossed: boolean
    // d3-zoom reuses the last move event as sourceEvent for programmatic changes during the gesture
    lastMove: Event | null
    // onPanZoomStart was called (can happen before the threshold is crossed, e.g. by a wheel zoom)
    moveStarted: boolean
    dragging: boolean
  } | null
}

/*
 * Cache the pane extent and refresh it from a ResizeObserver. Otherwise d3-zoom falls back to its
 * defaultExtent, which reads clientWidth/clientHeight and forces a synchronous layout while panning
 * and pinching. The observer stays connected while zooming is paused during a user selection, so the
 * cache stays fresh, and is disconnected in destroy().
 */
function createExtentCache(domNode: Element, { width, height }: { width: number; height: number }) {
  const extentOf = (width: number, height: number): CoordinateExtent => [
    [0, 0],
    [width, height],
  ]
  const cache = { extent: extentOf(width, height), disconnect: () => {} }

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(entries => {
      const entry = entries[0]
      // test mocks may call back without contentRect
      if (entry?.contentRect) {
        cache.extent = extentOf(entry.contentRect.width, entry.contentRect.height)
      }
    })
    observer.observe(domNode)
    cache.disconnect = () => observer.disconnect()
  }

  return cache
}

/** The zoom behaviour of a pane, with the values that its handlers share. */
class PaneZoom {
  readonly #params: PanZoomParams
  readonly #zoomPanValues: ZoomPanValues = {
    isZoomingOrPanning: false,
    prevViewport: { x: 0, y: 0, zoom: 0 },
    mouseButton: 0,
    timerId: undefined,
    panScrollTimeout: undefined,
    isPanScrolling: false,
    pointerDrag: null,
  }
  readonly #extentCache: ReturnType<typeof createExtentCache>
  readonly #d3Zoom: D3ZoomInstance
  readonly #d3Selection: D3SelectionInstance
  readonly #wheelHandler: D3ZoomHandler
  readonly #dblClickHandler: (this: Element, event: MouseEvent, d: unknown) => void

  constructor(params: PanZoomParams) {
    const { domNode, minZoom, maxZoom, translateExtent, viewport } = params
    this.#params = params
    const { width, height } = domNode.getBoundingClientRect()
    this.#extentCache = createExtentCache(domNode, { width, height })

    this.#d3Zoom = zoom()
      .extent(() => this.#extentCache.extent)
      .scaleExtent([minZoom, maxZoom])
      .translateExtent(translateExtent)
      // Spline (ADR-0001): listen for touch on each device. The default of d3-zoom listens only
      // when the browser has touch points, so a browser with a touch screen that it does not
      // report, and a test that sends touch events, got no pan and no pinch.
      .touchable(() => true)
    this.#d3Selection = select(domNode as Element).call(this.#d3Zoom)

    const { x, y } = viewport
    const extent: CoordinateExtent = [
      [0, 0],
      [width, height],
    ]
    void this.setViewportConstrained(
      { x, y, zoom: clamp(viewport.zoom, minZoom, maxZoom) },
      extent,
      translateExtent,
    )

    this.#wheelHandler = this.#d3Selection.on('wheel.zoom')!
    this.#dblClickHandler = this.#d3Selection.on('dblclick.zoom')!
    this.#d3Zoom.wheelDelta(wheelDelta)
  }

  /** Runs a change of the zoom behaviour, with the interpolation and the transition of `options`. */
  #run(
    options: PanZoomTransformOptions | undefined,
    change: (d3Zoom: D3ZoomInstance, target: ReturnType<typeof getD3Transition>) => void,
  ) {
    return new Promise<boolean>(resolve => {
      const interpolation = options?.interpolate === 'linear' ? interpolate : interpolateZoom
      const d3Zoom = this.#d3Zoom.interpolate(interpolation)
      const target = getD3Transition(this.#d3Selection, options?.duration, options?.ease, resolve)
      change(d3Zoom, target)
    })
  }

  /** The handler of the wheel: a pan with `panOnScroll`, or a zoom. */
  #getWheelHandler(options: PanZoomUpdateOptions) {
    const { onPanZoomStart, onPanZoom, onPanZoomEnd } = this.#params
    const isPanOnScroll =
      options.panOnScroll && !options.zoomActivationKeyPressed && !options.userSelectionActive

    return isPanOnScroll
      ? createPanOnScrollHandler({
          ...options,
          zoomPanValues: this.#zoomPanValues,
          d3Selection: this.#d3Selection,
          d3Zoom: this.#d3Zoom,
          onPanZoomStart,
          onPanZoom,
          onPanZoomEnd,
        })
      : createZoomOnScrollHandler({ ...options, d3ZoomHandler: this.#wheelHandler })
  }

  /** Sets the handlers of the start, the moves and the end of a pan or a zoom. */
  #setGestureHandlers(options: PanZoomUpdateOptions, paneDragThreshold: number) {
    const { onPanZoomStart, onPanZoom, onPanZoomEnd, onDraggingChange } = this.#params
    const { panOnDrag, panOnScroll, onPaneContextMenu, onTransformChange } = options
    const shared = {
      zoomPanValues: this.#zoomPanValues,
      d3Selection: this.#d3Selection,
      paneDragThreshold,
      onDraggingChange,
      onPanZoomStart,
    }

    this.#d3Zoom.on('start', createPanZoomStartHandler(shared))
    this.#d3Zoom.on('zoom', createPanZoomHandler({ ...shared, onPanZoom, onTransformChange }))
    this.#d3Zoom.on(
      'end',
      createPanZoomEndHandler({
        ...shared,
        panOnDrag,
        panOnScroll,
        onPaneContextMenu,
        onPanZoomEnd,
      }),
    )
  }

  // public functions
  update = (options: PanZoomUpdateOptions) => {
    const { userSelectionActive, paneDragThreshold, zoomOnDoubleClick } = options
    if (userSelectionActive && !this.#zoomPanValues.isZoomingOrPanning) {
      // pause zooming during a user selection
      this.#d3Zoom.on('zoom', null)
    }

    const dragThreshold =
      isNumeric(paneDragThreshold) && paneDragThreshold > 0 ? paneDragThreshold : 0
    this.#d3Zoom.clickDistance(dragThreshold)

    this.#d3Selection.on('wheel.zoom', this.#getWheelHandler(options), { passive: false })
    this.#setGestureHandlers(options, dragThreshold)

    const { panActivationKeyPressed = false } = options
    this.#d3Zoom.filter(createFilter({ ...options, panActivationKeyPressed }))

    /*
     * We cannot add zoomOnDoubleClick to the filter above because
     * double tapping on touch screens circumvents the filter and
     * dblclick.zoom is fired on the selection directly
     */
    if (zoomOnDoubleClick) {
      this.#d3Selection.on('dblclick.zoom', this.#dblClickHandler)
    } else {
      this.#d3Selection.on('dblclick.zoom', null)
    }
  }

  destroy = () => {
    this.#d3Zoom.on('zoom', null)
    this.#extentCache.disconnect()
  }

  setViewport = async (viewport: Viewport, options?: PanZoomTransformOptions) => {
    const transform = viewportToTransform(viewport)
    return this.#run(options, (d3Zoom, target) => d3Zoom.transform(target, transform))
  }

  setViewportConstrained = async (
    viewport: Viewport,
    extent: CoordinateExtent,
    translateExtent: CoordinateExtent,
  ): Promise<ZoomTransform | undefined> => {
    const nextTransform = viewportToTransform(viewport)
    const transform = this.#d3Zoom.constrain()(nextTransform, extent, translateExtent)

    if (transform) {
      await this.#run(undefined, (d3Zoom, target) => d3Zoom.transform(target, transform))
    }

    return transform
  }

  syncViewport = (viewport: Viewport) => {
    const nextTransform = viewportToTransform(viewport)
    const { x, y, k } = this.#d3Selection.property('__zoom') as ZoomTransform

    if (k !== viewport.zoom || x !== viewport.x || y !== viewport.y) {
      this.#d3Zoom.transform(this.#d3Selection, nextTransform, null, { sync: true })
    }
  }

  getViewport = (): Viewport => {
    const { x, y, k } = zoomTransform(this.#d3Selection.node() as Element)
    return { x, y, zoom: k }
  }

  scaleTo = async (zoom: number, options?: PanZoomTransformOptions) =>
    this.#run(options, (d3Zoom, target) => d3Zoom.scaleTo(target, zoom))

  scaleBy = async (factor: number, options?: PanZoomTransformOptions) =>
    this.#run(options, (d3Zoom, target) => d3Zoom.scaleBy(target, factor))

  setScaleExtent = (scaleExtent: [number, number]) => {
    this.#d3Zoom.scaleExtent(scaleExtent)
  }

  setTranslateExtent = (translateExtent: CoordinateExtent) => {
    this.#d3Zoom.translateExtent(translateExtent)
  }
}

export function XYPanZoom(params: PanZoomParams): PanZoomInstance {
  return new PaneZoom({ ...params })
}
