// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/xyresizer/XYResizer.ts @ 1.0.1.
import { drag } from 'd3-drag'
import { select } from 'd3-selection'

import { getControlDirection, getDimensionsAfterResize, getResizeDirection } from './utils'
import { getPointerPosition, isCoordinateExtent } from '../utils'
import type {
  CoordinateExtent,
  InternalNodeBase,
  NodeBase,
  NodeLookup,
  NodeOrigin,
  Transform,
  XYPosition,
} from '../types'
import type {
  OnResize,
  OnResizeEnd,
  OnResizeStart,
  ResizeDragEvent,
  ShouldResize,
  ControlPosition,
  ResizeControlDirection,
} from './types'

const initPrevValues = { width: 0, height: 0, x: 0, y: 0 }

type PrevValues = typeof initPrevValues

const initStartValues = {
  ...initPrevValues,
  pointerX: 0,
  pointerY: 0,
  aspectRatio: 1,
}

export type XYResizerChange = {
  x?: number
  y?: number
  width?: number
  height?: number
}

export type XYResizerChildChange = {
  id: string
  position: XYPosition
  extent?: NodeBase['extent']
}

type XYResizerParams = {
  domNode: HTMLDivElement
  nodeId: string
  getStoreItems: () => {
    nodeLookup: NodeLookup
    transform: Transform
    snapGrid?: [number, number]
    snapToGrid: boolean
    nodeOrigin: NodeOrigin
    paneDomNode: HTMLDivElement | null
  }
  onChange: (changes: XYResizerChange, childChanges: XYResizerChildChange[]) => void
  onEnd?: (change: Required<XYResizerChange>) => void
}

type XYResizerUpdateParams = {
  controlPosition: ControlPosition
  boundaries: {
    minWidth: number
    minHeight: number
    maxWidth: number
    maxHeight: number
  }
  keepAspectRatio: boolean
  resizeDirection?: ResizeControlDirection
  onResizeStart: OnResizeStart | undefined
  onResize: OnResize | undefined
  onResizeEnd: OnResizeEnd | undefined
  shouldResize: ShouldResize | undefined
}

export type XYResizerInstance = {
  update: (params: XYResizerUpdateParams) => void
  destroy: () => void
}

function nodeToChildExtent(
  child: InternalNodeBase,
  parent: InternalNodeBase,
  parentPosition: XYPosition,
): CoordinateExtent {
  const x =
    parentPosition.x + child.internals.positionAbsolute.x - parent.internals.positionAbsolute.x
  const y =
    parentPosition.y + child.internals.positionAbsolute.y - parent.internals.positionAbsolute.y
  const width = child.measured.width ?? 0
  const height = child.measured.height ?? 0

  return [
    [x, y],
    [x + width, y + height],
  ]
}

/** The position in the parent and the size of a node at the start of a resize. */
function getStartValues(
  node: InternalNodeBase,
  nodeLookup: NodeLookup,
  origin: NodeOrigin,
): PrevValues {
  const width = node.measured.width ?? 0
  const height = node.measured.height ?? 0
  const parentPosition = node.parentId
    ? nodeLookup.get(node.parentId)?.internals.positionAbsolute
    : undefined

  // node.position can lie outside of the node's extent, but the node is drawn at the clamped
  // positionAbsolute. We derive the start position from it, so the resizer works with the
  // position the user actually sees.
  return {
    width,
    height,
    x: node.internals.positionAbsolute.x - (parentPosition?.x ?? 0) + origin[0] * width,
    y: node.internals.positionAbsolute.y - (parentPosition?.y ?? 0) + origin[1] * height,
  }
}

/** The parent of a node that has to stay in it, or that expands it. */
function getLimitingParent(
  node: InternalNodeBase,
  nodeLookup: NodeLookup,
): InternalNodeBase | undefined {
  return node.parentId && (node.extent === 'parent' || node.expandParent)
    ? nodeLookup.get(node.parentId)
    : undefined
}

function getNodeExtent(
  { extent }: InternalNodeBase,
  parentNode: InternalNodeBase | undefined,
): CoordinateExtent | undefined {
  if (parentNode && extent === 'parent') {
    return [
      [0, 0],
      [parentNode.measured.width!, parentNode.measured.height!],
    ]
  }

  return isCoordinateExtent(extent) ? extent : undefined
}

const mergeExtents = (a: CoordinateExtent, b: CoordinateExtent): CoordinateExtent => [
  [Math.min(a[0][0], b[0][0]), Math.min(a[0][1], b[0][1])],
  [Math.max(a[1][0], b[1][0]), Math.max(a[1][1], b[1][1])],
]

/** The children of a node, and the extent of the children that have to stay in it. */
function getChildNodes(
  node: InternalNodeBase,
  nodeId: string,
  nodeLookup: NodeLookup,
  position: XYPosition,
) {
  const childNodes: XYResizerChildChange[] = []
  let childExtent: CoordinateExtent | undefined = undefined

  for (const [childId, child] of nodeLookup) {
    if (child.parentId !== nodeId) {
      continue
    }

    childNodes.push({
      id: childId,
      position: { ...child.position },
      extent: child.extent,
    })

    if (child.extent === 'parent' || child.expandParent) {
      const extent = nodeToChildExtent(child, node, position)
      childExtent = childExtent ? mergeExtents(extent, childExtent) : extent
    }
  }

  return { childNodes, childExtent }
}

/** The new size of a node, on the axis that `resizeDirection` allows. */
function getSizeChange(
  next: PrevValues,
  prev: PrevValues,
  resizeDirection: ResizeControlDirection | undefined,
) {
  return {
    width: resizeDirection === 'vertical' ? prev.width : next.width,
    height: resizeDirection === 'horizontal' ? prev.height : next.height,
  }
}

/** The new position of a node, or null when the resize does not move it. */
function getPositionChange(next: PrevValues, last: PrevValues, nodeOrigin: NodeOrigin) {
  // A position changes only with its size.
  const isXChange = next.x !== last.x && next.width !== last.width
  const isYChange = next.y !== last.y && next.height !== last.height
  if (!isXChange && !isYChange && !nodeOrigin.includes(1)) {
    return null
  }

  return { x: isXChange ? next.x : last.x, y: isYChange ? next.y : last.y }
}

/** The resize of one node: its state between the start and the end of a drag. */
class ResizeDrag {
  readonly #params: Omit<XYResizerParams, 'domNode'>
  readonly #options: XYResizerUpdateParams
  readonly #controlDirection: ReturnType<typeof getControlDirection>
  #prevValues = { ...initPrevValues }
  #startValues = { ...initStartValues }
  #node: InternalNodeBase | undefined = undefined
  #containerBounds: DOMRect | null = null
  #childNodes: XYResizerChildChange[] = []
  #parentNode: InternalNodeBase | undefined = undefined // Needed to fix expandParent
  #nodeExtent: CoordinateExtent | undefined = undefined
  #childExtent: CoordinateExtent | undefined = undefined

  constructor(params: Omit<XYResizerParams, 'domNode'>, options: XYResizerUpdateParams) {
    this.#params = params
    this.#options = options
    this.#controlDirection = getControlDirection(options.controlPosition)
  }

  onStart = (event: ResizeDragEvent) => {
    const { nodeId, getStoreItems } = this.#params
    const items = getStoreItems()
    const { nodeLookup, paneDomNode } = items
    const node = nodeLookup.get(nodeId)
    this.#node = node

    if (!node) {
      return
    }

    this.#containerBounds = paneDomNode?.getBoundingClientRect() ?? null
    const { xSnapped, ySnapped } = this.#getPointer(event, items)

    this.#prevValues = getStartValues(node, nodeLookup, node.origin ?? items.nodeOrigin)
    this.#startValues = {
      ...this.#prevValues,
      pointerX: xSnapped,
      pointerY: ySnapped,
      aspectRatio: this.#prevValues.width / this.#prevValues.height,
    }

    this.#parentNode = getLimitingParent(node, nodeLookup)
    this.#nodeExtent = getNodeExtent(node, this.#parentNode)

    /*
     * Collect all child nodes to correct their relative positions when top/left changes
     * Determine largest minimal extent the parent node is allowed to resize to
     */
    const children = getChildNodes(node, nodeId, nodeLookup, this.#prevValues)
    this.#childNodes = children.childNodes
    this.#childExtent = children.childExtent

    const { onResizeStart } = this.#options
    onResizeStart?.(event, { ...this.#prevValues })
  }

  onDrag = (event: ResizeDragEvent) => {
    const { getStoreItems, onChange } = this.#params
    const items = getStoreItems()
    const pointerPosition = this.#getPointer(event, items)

    if (!this.#node) {
      return
    }

    const lastValues = { ...this.#prevValues }
    const nodeOrigin = this.#node.origin ?? items.nodeOrigin
    const nextValues = this.#getNextValues(pointerPosition, nodeOrigin)

    if (nextValues.width === lastValues.width && nextValues.height === lastValues.height) {
      return
    }

    const undo = this.#getUndo(lastValues)
    const { change, childChanges } = this.#applyChange(nextValues, lastValues, nodeOrigin)

    const { shouldResize, onResize } = this.#options
    const resizeValues = { ...this.#prevValues, direction: this.#getDirection(lastValues) }

    if (shouldResize?.(event, resizeValues) === false) {
      undo()
      return
    }

    onResize?.(event, resizeValues)
    onChange(change, childChanges)
  }

  onEnd = (event: ResizeDragEvent) => {
    const { onEnd } = this.#params
    const { onResizeEnd } = this.#options
    onResizeEnd?.(event, { ...this.#prevValues })
    onEnd?.({ ...this.#prevValues })
  }

  #getNextValues(pointer: ReturnType<typeof getPointerPosition>, nodeOrigin: NodeOrigin) {
    return getDimensionsAfterResize(
      this.#startValues,
      this.#controlDirection,
      pointer,
      this.#options.boundaries,
      this.#options.keepAspectRatio,
      nodeOrigin,
      this.#nodeExtent,
      this.#childExtent,
    )
  }

  #getPointer(event: ResizeDragEvent, items: ReturnType<XYResizerParams['getStoreItems']>) {
    const { transform, snapGrid, snapToGrid } = items
    return getPointerPosition(event.sourceEvent, {
      transform,
      snapGrid,
      snapToGrid,
      containerBounds: this.#containerBounds,
    })
  }

  /** Keeps the values of now. The function puts them back, when the app refuses a resize. */
  #getUndo(lastValues: PrevValues) {
    const { x, y } = this.#startValues
    const positions = this.#childNodes.map(child => ({ ...child.position }))

    return () => {
      this.#prevValues = lastValues
      this.#startValues.x = x
      this.#startValues.y = y
      this.#childNodes.forEach((child, i) => {
        child.position = positions[i]
      })
    }
  }

  /** Writes the new position and size, and gives them as changes of the node and its children. */
  #applyChange(next: PrevValues, last: PrevValues, nodeOrigin: NodeOrigin) {
    const position = getPositionChange(next, last, nodeOrigin)
    const change: XYResizerChange = {
      ...position,
      ...getSizeChange(next, last, this.#options.resizeDirection),
    }
    Object.assign(this.#prevValues, change)

    if (position) {
      this.#moveChildNodes(next, last, nodeOrigin)
    }

    // Fix expandParent when resizing from top/left
    if (this.#parentNode && this.#node?.expandParent) {
      this.#keepInParent(change, nodeOrigin)
    }

    return { change, childChanges: position ? [...this.#childNodes] : [] }
  }

  /*
   * when top/left changes, correct the relative positions of child nodes
   * so that they stay in the same position
   */
  #moveChildNodes(next: PrevValues, last: PrevValues, nodeOrigin: NodeOrigin) {
    const xChange = next.x - last.x
    const yChange = next.y - last.y

    for (const childNode of this.#childNodes) {
      childNode.position = {
        x: childNode.position.x - xChange + nodeOrigin[0] * (next.width - last.width),
        y: childNode.position.y - yChange + nodeOrigin[1] * (next.height - last.height),
      }
    }
  }

  /** Keeps the node at the top left limit of a parent that expands. */
  #keepInParent({ x, y, width = 0, height = 0 }: XYResizerChange, nodeOrigin: NodeOrigin) {
    const xLimit = nodeOrigin[0] * width
    if (x && x < xLimit) {
      this.#prevValues.x = xLimit
      this.#startValues.x = this.#startValues.x - (x - xLimit)
    }

    const yLimit = nodeOrigin[1] * height
    if (y && y < yLimit) {
      this.#prevValues.y = yLimit
      this.#startValues.y = this.#startValues.y - (y - yLimit)
    }
  }

  #getDirection(lastValues: PrevValues) {
    const { affectsX, affectsY } = this.#controlDirection
    return getResizeDirection({
      width: this.#prevValues.width,
      prevWidth: lastValues.width,
      height: this.#prevValues.height,
      prevHeight: lastValues.height,
      affectsX,
      affectsY,
    })
  }
}

export function XYResizer({ domNode, ...params }: XYResizerParams): XYResizerInstance {
  const selection = select(domNode)

  function update(options: XYResizerUpdateParams) {
    const resize = new ResizeDrag(params, { ...options })

    selection.call(
      drag<HTMLDivElement, unknown>()
        .on('start', resize.onStart)
        .on('drag', resize.onDrag)
        .on('end', resize.onEnd),
    )
  }

  function destroy() {
    selection.on('.drag', null)
  }

  return {
    update,
    destroy,
  }
}
