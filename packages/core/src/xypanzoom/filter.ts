// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/xypanzoom/filter.ts @ 1.0.1.
import { isMouseEvent, isTouchEvent, type D3ZoomInputEvent } from '../utils/events'
import { isWrappedWithClass } from './utils'

export type FilterParams = {
  panActivationKeyPressed: boolean
  zoomActivationKeyPressed: boolean
  zoomOnScroll: boolean
  zoomOnPinch: boolean
  panOnDrag: boolean | number[]
  panOnScroll: boolean
  zoomOnDoubleClick: boolean
  userSelectionActive: boolean
  noWheelClassName: string
  noPanClassName: string
  lib: string
  connectionInProgress: boolean
}

const includesButton = (panOnDrag: boolean | number[], button: number) =>
  Array.isArray(panOnDrag) && panOnDrag.includes(button)

/*
 * nodes, edges and selections are marked as nopan, but we still want to allow
 * panning with the middle mouse button on them — as long as panOnDrag allows it
 */
function isMiddleMousePan(event: D3ZoomInputEvent, { panOnDrag, lib }: FilterParams): boolean {
  if (panOnDrag !== true && !includesButton(panOnDrag, 1)) {
    return false
  }
  if (!isMouseEvent(event) || event.button !== 1 || event.type !== 'mousedown') {
    return false
  }
  return ['node', 'edge', 'selection', 'nodesselection'].some(name =>
    isWrappedWithClass(event, `${lib}-flow__${name}`),
  )
}

const hasNoInteraction = (params: FilterParams) =>
  !params.panOnDrag &&
  !params.zoomActivationKeyPressed &&
  !params.zoomOnScroll &&
  !params.panOnScroll &&
  !params.zoomOnDoubleClick &&
  !params.zoomOnPinch

/** True when a class of an element around the target prevents the event. */
function isPreventedByClass(event: D3ZoomInputEvent, params: FilterParams): boolean {
  const isWheelEvent = event.type === 'wheel'
  // if the target element is inside an element with the nowheel class, we prevent zooming
  if (isWheelEvent && isWrappedWithClass(event, params.noWheelClassName)) {
    return true
  }
  // if the target element is inside an element with the nopan class, we prevent panning
  const isPan = !isWheelEvent || (params.panOnScroll && !params.zoomActivationKeyPressed)
  return isPan && isWrappedWithClass(event, params.noPanClassName)
}

/** True for a wheel event when its handling is off. */
function isWheelOff(event: D3ZoomInputEvent, params: FilterParams): boolean {
  if (event.type !== 'wheel') {
    return false
  }
  if (event.ctrlKey) {
    return !params.zoomOnPinch
  }
  // when there is no scroll handling enabled, we prevent all wheel events
  return !params.zoomActivationKeyPressed && !params.zoomOnScroll && !params.panOnScroll
}

const isPinchStart = (event: D3ZoomInputEvent) =>
  isTouchEvent(event) && event.type === 'touchstart' && event.touches.length > 1

/** True for the start of a drag that `panOnDrag` does not allow. */
function isDragOff(event: D3ZoomInputEvent, panOnDrag: boolean | number[]): boolean {
  // if the pane is not movable, we prevent dragging it with mousestart or touchstart
  if (!panOnDrag) {
    return event.type === 'mousedown' || event.type === 'touchstart'
  }

  /*
   * if the pane is only movable using allowed clicks
   * the type check is needed: wheel and dblclick events are MouseEvents too (button 0)
   * and would otherwise be rejected, which breaks zooming
   */
  return (
    Array.isArray(panOnDrag) &&
    isMouseEvent(event) &&
    event.type === 'mousedown' &&
    !panOnDrag.includes(event.button)
  )
}

/** True when the button and the Ctrl key of an event are allowed. */
function hasAllowedButton(
  event: D3ZoomInputEvent,
  { panOnDrag, panActivationKeyPressed }: FilterParams,
): boolean {
  // We only allow right clicks if pan on drag is set to right click
  const button = isMouseEvent(event) ? event.button : 0
  if (button > 1 && !includesButton(panOnDrag, button)) {
    return false
  }

  // d3-zoom rejects Ctrl-modified mouse drags by default because Ctrl+wheel is
  // commonly used for pinch zooming. Allow the drag when Control is the
  // configured pan activation key, while retaining the wheel safeguard.
  return !event.ctrlKey || event.type === 'wheel' || panActivationKeyPressed
}

/** True for an event that a connection, a class or the wheel options prevent. */
function isPrevented(event: D3ZoomInputEvent, params: FilterParams): boolean {
  // we want to disable pinch-zooming while making a connection
  if (params.connectionInProgress && event.type !== 'wheel') {
    return true
  }
  return isPreventedByClass(event, params) || isWheelOff(event, params)
}

export function createFilter(filterParams: FilterParams) {
  const params = { ...filterParams }
  // if all interactions are disabled or during a selection, we prevent all zoom events
  const isOff = hasNoInteraction(params) || params.userSelectionActive

  return (event: D3ZoomInputEvent): boolean => {
    if (isMiddleMousePan(event, params)) {
      return true
    }

    if (isOff || isPrevented(event, params)) {
      return false
    }

    if (!params.zoomOnPinch && isPinchStart(event)) {
      event.preventDefault() // if you manage to start with 2 touches, we prevent native zoom
      return false
    }

    return !isDragOff(event, params.panOnDrag) && hasAllowedButton(event, params)
  }
}
