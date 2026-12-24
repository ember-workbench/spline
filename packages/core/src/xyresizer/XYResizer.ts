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

/** The axes of a resize that changed. A position changes only with its size. */
function getChangedAxes(next: PrevValues, prev: PrevValues) {
  const width = next.width !== prev.width
  const height = next.height !== prev.height

  return { width, height, x: next.x !== prev.x && width, y: next.y !== prev.y && height }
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

export function XYResizer({
  domNode,
  nodeId,
  getStoreItems,
  onChange,
  onEnd,
}: XYResizerParams): XYResizerInstance {
  const selection = select(domNode)

  let params = {
    controlDirection: getControlDirection('bottom-right'),
    boundaries: {
      minWidth: 0,
      minHeight: 0,
      maxWidth: Number.MAX_VALUE,
      maxHeight: Number.MAX_VALUE,
    },
    resizeDirection: undefined as ResizeControlDirection | undefined,
    keepAspectRatio: false,
  }

  function update({
    controlPosition,
    boundaries,
    keepAspectRatio,
    resizeDirection,
    onResizeStart,
    onResize,
    onResizeEnd,
    shouldResize,
  }: XYResizerUpdateParams) {
    let prevValues = { ...initPrevValues }
    let startValues = { ...initStartValues }

    params = {
      boundaries,
      resizeDirection,
      keepAspectRatio,
      controlDirection: getControlDirection(controlPosition),
    }

    let node: InternalNodeBase | undefined = undefined
    let containerBounds: DOMRect | null = null
    let childNodes: XYResizerChildChange[] = []
    let parentNode: InternalNodeBase | undefined = undefined // Needed to fix expandParent
    let nodeExtent: CoordinateExtent | undefined = undefined
    let childExtent: CoordinateExtent | undefined = undefined

    /*
     * when top/left changes, correct the relative positions of child nodes
     * so that they stay in the same position
     */
    function moveChildNodes(next: PrevValues, prev: PrevValues, nodeOrigin: NodeOrigin) {
      const xChange = next.x - prev.x
      const yChange = next.y - prev.y

      for (const childNode of childNodes) {
        childNode.position = {
          x: childNode.position.x - xChange + nodeOrigin[0] * (next.width - prev.width),
          y: childNode.position.y - yChange + nodeOrigin[1] * (next.height - prev.height),
        }
      }
    }

    /** Keeps the node at the top left limit of a parent that expands. */
    function keepInParent({ x, y, width = 0, height = 0 }: XYResizerChange, origin: NodeOrigin) {
      const xLimit = origin[0] * width
      if (x && x < xLimit) {
        prevValues.x = xLimit
        startValues.x = startValues.x - (x - xLimit)
      }

      const yLimit = origin[1] * height
      if (y && y < yLimit) {
        prevValues.y = yLimit
        startValues.y = startValues.y - (y - yLimit)
      }
    }

    const dragHandler = drag<HTMLDivElement, unknown>()
      .on('start', (event: ResizeDragEvent) => {
        const { nodeLookup, transform, snapGrid, snapToGrid, nodeOrigin, paneDomNode } =
          getStoreItems()
        node = nodeLookup.get(nodeId)

        if (!node) {
          return
        }

        containerBounds = paneDomNode?.getBoundingClientRect() ?? null
        const { xSnapped, ySnapped } = getPointerPosition(event.sourceEvent, {
          transform,
          snapGrid,
          snapToGrid,
          containerBounds,
        })

        prevValues = getStartValues(node, nodeLookup, node.origin ?? nodeOrigin)

        startValues = {
          ...prevValues,
          pointerX: xSnapped,
          pointerY: ySnapped,
          aspectRatio: prevValues.width / prevValues.height,
        }

        parentNode = getLimitingParent(node, nodeLookup)
        nodeExtent = getNodeExtent(node, parentNode)

        /*
         * Collect all child nodes to correct their relative positions when top/left changes
         * Determine largest minimal extent the parent node is allowed to resize to
         */
        const children = getChildNodes(node, nodeId, nodeLookup, prevValues)
        childNodes = children.childNodes
        childExtent = children.childExtent

        onResizeStart?.(event, { ...prevValues })
      })
      .on('drag', (event: ResizeDragEvent) => {
        const { transform, snapGrid, snapToGrid, nodeOrigin: storeNodeOrigin } = getStoreItems()
        const pointerPosition = getPointerPosition(event.sourceEvent, {
          transform,
          snapGrid,
          snapToGrid,
          containerBounds,
        })

        const childChanges: XYResizerChildChange[] = []

        if (!node) {
          return
        }

        const lastValues = { ...prevValues }
        const change: XYResizerChange = {}
        const nodeOrigin = node.origin ?? storeNodeOrigin

        const nextValues = getDimensionsAfterResize(
          startValues,
          params.controlDirection,
          pointerPosition,
          params.boundaries,
          params.keepAspectRatio,
          nodeOrigin,
          nodeExtent,
          childExtent,
        )

        const changed = getChangedAxes(nextValues, lastValues)

        if (!changed.width && !changed.height) {
          return
        }

        const lastValid = {
          startX: startValues.x,
          startY: startValues.y,
          positions: childNodes.map(child => ({ ...child.position })),
        }

        if (changed.x || changed.y || nodeOrigin[0] === 1 || nodeOrigin[1] === 1) {
          change.x = changed.x ? nextValues.x : lastValues.x
          change.y = changed.y ? nextValues.y : lastValues.y

          prevValues.x = change.x
          prevValues.y = change.y

          moveChildNodes(nextValues, lastValues, nodeOrigin)
          childChanges.push(...childNodes)
        }

        Object.assign(change, getSizeChange(nextValues, lastValues, params.resizeDirection))
        prevValues.width = change.width!
        prevValues.height = change.height!

        // Fix expandParent when resizing from top/left
        if (parentNode && node.expandParent) {
          keepInParent(change, nodeOrigin)
        }

        const direction = getResizeDirection({
          width: prevValues.width,
          prevWidth: lastValues.width,
          height: prevValues.height,
          prevHeight: lastValues.height,
          affectsX: params.controlDirection.affectsX,
          affectsY: params.controlDirection.affectsY,
        })

        const resizeValues = { ...prevValues, direction }

        const callResize = shouldResize?.(event, resizeValues)

        if (callResize === false) {
          prevValues = lastValues
          startValues.x = lastValid.startX
          startValues.y = lastValid.startY
          childNodes.forEach((child, i) => {
            child.position = lastValid.positions[i]
          })
          return
        }

        onResize?.(event, resizeValues)
        onChange(change, childChanges)
      })
      .on('end', (event: ResizeDragEvent) => {
        onResizeEnd?.(event, { ...prevValues })
        onEnd?.({ ...prevValues })
      })
    selection.call(dragHandler)
  }
  function destroy() {
    selection.on('.drag', null)
  }

  return {
    update,
    destroy,
  }
}
