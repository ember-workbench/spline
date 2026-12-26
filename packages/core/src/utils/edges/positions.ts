// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/utils/edges/positions.ts @ 1.0.1.
import { type EdgePosition } from '../../types/edges'
import { ConnectionMode, type OnError } from '../../types/general'
import { type HandleBounds, type InternalNodeBase } from '../../types'
import { Position, type Rect, type XYPosition } from '../../types/utils'
import { errorMessages } from '../constants'
import { getNodeDimensions } from '../general'

export type GetEdgePositionParams = {
  id: string
  sourceNode: InternalNodeBase
  sourceHandle: string | null
  targetNode: InternalNodeBase
  targetHandle: string | null
  connectionMode: ConnectionMode
  onError?: OnError
}

function isNodeInitialized(node: InternalNodeBase): boolean {
  return (
    node &&
    !!(node.internals.handleBounds || node.handles?.length) &&
    !!(node.measured.width || node.width || node.initialWidth)
  )
}

/** The handles of a node, by type. */
function getHandles({ internals }: InternalNodeBase): {
  source: HandleBounds[]
  target: HandleBounds[]
} {
  return {
    source: internals.handleBounds?.source ?? [],
    target: internals.handleBounds?.target ?? [],
  }
}

/** The two handles of an edge, or null (with an error) when one is not there. */
function getEdgeHandles(params: GetEdgePositionParams) {
  const { id, sourceNode, targetNode, connectionMode, onError } = params
  const { source: sourceHandles } = getHandles(sourceNode)
  const { source: looseHandles, target: targetHandles } = getHandles(targetNode)

  const sourceHandle = getHandle(sourceHandles, params.sourceHandle)
  const targetHandle = getHandle(
    // when connection type is loose we can define all handles as sources and connect source -> source
    connectionMode === ConnectionMode.Strict ? targetHandles : targetHandles.concat(looseHandles),
    params.targetHandle,
  )

  if (sourceHandle && targetHandle) {
    return { sourceHandle, targetHandle }
  }

  onError?.(
    '008',
    errorMessages['error008'](!sourceHandle ? 'source' : 'target', {
      id,
      sourceHandle: params.sourceHandle,
      targetHandle: params.targetHandle,
    }),
  )
  return null
}

export function getEdgePosition(params: GetEdgePositionParams): EdgePosition | null {
  const { sourceNode, targetNode } = params

  if (!isNodeInitialized(sourceNode) || !isNodeInitialized(targetNode)) {
    return null
  }

  const handles = getEdgeHandles(params)

  if (!handles) {
    return null
  }

  const { sourceHandle, targetHandle } = handles
  const sourcePosition = sourceHandle.position || Position.Bottom
  const targetPosition = targetHandle.position || Position.Top
  const source = getHandlePosition(sourceNode, sourceHandle, sourcePosition)
  const target = getHandlePosition(targetNode, targetHandle, targetPosition)

  return {
    sourceX: source.x,
    sourceY: source.y,
    targetX: target.x,
    targetY: target.y,
    sourcePosition,
    targetPosition,
  }
}

export function getHandlePosition(
  node: InternalNodeBase,
  handle: HandleBounds | null,
  fallbackPosition: Position = Position.Left,
  center = false,
): XYPosition {
  const x = (handle?.x ?? 0) + node.internals.positionAbsolute.x
  const y = (handle?.y ?? 0) + node.internals.positionAbsolute.y
  const { width, height } = handle ?? getNodeDimensions(node)

  if (center) {
    return { x: x + width / 2, y: y + height / 2 }
  }

  return getSidePoint({ x, y, width, height }, handle?.position ?? fallbackPosition)
}

/** The middle of a side of a rect. */
function getSidePoint({ x, y, width, height }: Rect, side: Position): XYPosition {
  switch (side) {
    case Position.Top:
      return { x: x + width / 2, y }
    case Position.Right:
      return { x: x + width, y: y + height / 2 }
    case Position.Bottom:
      return { x: x + width / 2, y: y + height }
    case Position.Left:
      return { x, y: y + height / 2 }
  }
}

function getHandle(bounds: HandleBounds[], handleId?: string | null): HandleBounds | null {
  if (!bounds) {
    return null
  }

  // if no handleId is given, we use the first handle, otherwise we check for the id
  return (!handleId ? bounds[0] : bounds.find(d => d.id === handleId)) || null
}
