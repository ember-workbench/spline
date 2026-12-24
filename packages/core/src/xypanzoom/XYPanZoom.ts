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

export function XYPanZoom({
  domNode,
  minZoom,
  maxZoom,
  translateExtent,
  viewport,
  onPanZoom,
  onPanZoomStart,
  onPanZoomEnd,
  onDraggingChange,
}: PanZoomParams): PanZoomInstance {
  const zoomPanValues: ZoomPanValues = {
    isZoomingOrPanning: false,
    prevViewport: { x: 0, y: 0, zoom: 0 },
    mouseButton: 0,
    timerId: undefined,
    panScrollTimeout: undefined,
    isPanScrolling: false,
    pointerDrag: null,
  }
  const bbox = domNode.getBoundingClientRect()

  const extentCache = createExtentCache(domNode, bbox)

  const d3ZoomInstance = zoom()
    .extent(() => extentCache.extent)
    .scaleExtent([minZoom, maxZoom])
    .translateExtent(translateExtent)
    // Spline (ADR-0001): listen for touch on each device. The default of d3-zoom listens only
    // when the browser has touch points, so a browser with a touch screen that it does not
    // report, and a test that sends touch events, got no pan and no pinch.
    .touchable(() => true)
  const d3Selection = select(domNode).call(d3ZoomInstance)

  void setViewportConstrained(
    {
      x: viewport.x,
      y: viewport.y,
      zoom: clamp(viewport.zoom, minZoom, maxZoom),
    },
    [
      [0, 0],
      [bbox.width, bbox.height],
    ],
    translateExtent,
  )

  const d3ZoomHandler = d3Selection.on('wheel.zoom')!
  const d3DblClickZoomHandler = d3Selection.on('dblclick.zoom')!
  d3ZoomInstance.wheelDelta(wheelDelta)

  async function setTransform(transform: ZoomTransform, options?: PanZoomTransformOptions) {
    if (d3Selection) {
      return new Promise<boolean>(resolve => {
        d3ZoomInstance
          ?.interpolate(options?.interpolate === 'linear' ? interpolate : interpolateZoom)
          .transform(
            getD3Transition(d3Selection, options?.duration, options?.ease, resolve),
            transform,
          )
      })
    }

    return false
  }

  /** The handler of the wheel: a pan with `panOnScroll`, or a zoom. */
  function getWheelHandler(options: PanZoomUpdateOptions) {
    const isPanOnScroll =
      options.panOnScroll && !options.zoomActivationKeyPressed && !options.userSelectionActive

    return isPanOnScroll
      ? createPanOnScrollHandler({
          ...options,
          zoomPanValues,
          d3Selection,
          d3Zoom: d3ZoomInstance,
          onPanZoomStart,
          onPanZoom,
          onPanZoomEnd,
        })
      : createZoomOnScrollHandler({ ...options, d3ZoomHandler })
  }

  /** Sets the handlers of the start, the moves and the end of a pan or a zoom. */
  function setGestureHandlers(options: PanZoomUpdateOptions, paneDragThreshold: number) {
    const shared = { zoomPanValues, paneDragThreshold, onDraggingChange, onPanZoomStart }

    d3ZoomInstance.on('start', createPanZoomStartHandler(shared))
    d3ZoomInstance.on(
      'zoom',
      createPanZoomHandler({
        ...shared,
        d3Selection,
        onPanZoom,
        onTransformChange: options.onTransformChange,
      }),
    )
    d3ZoomInstance.on(
      'end',
      createPanZoomEndHandler({
        zoomPanValues,
        panOnDrag: options.panOnDrag,
        panOnScroll: options.panOnScroll,
        onPaneContextMenu: options.onPaneContextMenu,
        onPanZoomEnd,
        onDraggingChange,
      }),
    )
  }

  // public functions
  function update(options: PanZoomUpdateOptions) {
    const { userSelectionActive, paneDragThreshold, zoomOnDoubleClick } = options
    if (userSelectionActive && !zoomPanValues.isZoomingOrPanning) {
      // pause zooming during a user selection
      d3ZoomInstance.on('zoom', null)
    }

    const dragThreshold =
      isNumeric(paneDragThreshold) && paneDragThreshold > 0 ? paneDragThreshold : 0
    d3ZoomInstance.clickDistance(dragThreshold)

    d3Selection.on('wheel.zoom', getWheelHandler(options), { passive: false })
    setGestureHandlers(options, dragThreshold)

    const { panActivationKeyPressed = false } = options
    d3ZoomInstance.filter(createFilter({ ...options, panActivationKeyPressed }))

    /*
     * We cannot add zoomOnDoubleClick to the filter above because
     * double tapping on touch screens circumvents the filter and
     * dblclick.zoom is fired on the selection directly
     */
    if (zoomOnDoubleClick) {
      d3Selection.on('dblclick.zoom', d3DblClickZoomHandler)
    } else {
      d3Selection.on('dblclick.zoom', null)
    }
  }

  function destroy() {
    d3ZoomInstance.on('zoom', null)
    extentCache.disconnect()
  }

  async function setViewportConstrained(
    viewport: Viewport,
    extent: CoordinateExtent,
    translateExtent: CoordinateExtent,
  ): Promise<ZoomTransform | undefined> {
    const nextTransform = viewportToTransform(viewport)
    const contrainedTransform = d3ZoomInstance?.constrain()(nextTransform, extent, translateExtent)

    if (contrainedTransform) {
      await setTransform(contrainedTransform)
    }

    return contrainedTransform
  }

  async function setViewport(viewport: Viewport, options?: PanZoomTransformOptions) {
    const nextTransform = viewportToTransform(viewport)

    return setTransform(nextTransform, options)
  }

  function syncViewport(viewport: Viewport) {
    if (d3Selection) {
      const nextTransform = viewportToTransform(viewport)
      const currentTransform = d3Selection.property('__zoom') as ZoomTransform

      if (
        currentTransform.k !== viewport.zoom ||
        currentTransform.x !== viewport.x ||
        currentTransform.y !== viewport.y
      ) {
        d3ZoomInstance?.transform(d3Selection, nextTransform, null, { sync: true })
      }
    }
  }

  function getViewport(): Viewport {
    const transform = d3Selection
      ? zoomTransform(d3Selection.node() as Element)
      : { x: 0, y: 0, k: 1 }
    return { x: transform.x, y: transform.y, zoom: transform.k }
  }

  async function scaleTo(zoom: number, options?: PanZoomTransformOptions) {
    if (d3Selection) {
      return new Promise<boolean>(resolve => {
        d3ZoomInstance
          ?.interpolate(options?.interpolate === 'linear' ? interpolate : interpolateZoom)
          .scaleTo(getD3Transition(d3Selection, options?.duration, options?.ease, resolve), zoom)
      })
    }

    return false
  }

  async function scaleBy(factor: number, options?: PanZoomTransformOptions) {
    if (d3Selection) {
      return new Promise<boolean>(resolve => {
        d3ZoomInstance
          ?.interpolate(options?.interpolate === 'linear' ? interpolate : interpolateZoom)
          .scaleBy(getD3Transition(d3Selection, options?.duration, options?.ease, resolve), factor)
      })
    }

    return false
  }

  function setScaleExtent(scaleExtent: [number, number]) {
    d3ZoomInstance?.scaleExtent(scaleExtent)
  }

  function setTranslateExtent(translateExtent: CoordinateExtent) {
    d3ZoomInstance?.translateExtent(translateExtent)
  }

  return {
    update,
    destroy,
    setViewport,
    setViewportConstrained,
    getViewport,
    scaleTo,
    scaleBy,
    setScaleExtent,
    setTranslateExtent,
    syncViewport,
  }
}
