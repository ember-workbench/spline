// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/utils/edges/smoothstep-edge.ts @ 1.0.1.
import { getEdgeCenter } from './general'
import { Position, type XYPosition } from '../../types'

export interface GetSmoothStepPathParams {
  /** The `x` position of the source handle. */
  sourceX: number
  /** The `y` position of the source handle. */
  sourceY: number
  /**
   * The position of the source handle.
   * @default Position.Bottom
   */
  sourcePosition?: Position
  /** The `x` position of the target handle. */
  targetX: number
  /** The `y` position of the target handle. */
  targetY: number
  /**
   * The position of the target handle.
   * @default Position.Top
   */
  targetPosition?: Position
  /** @default 5 */
  borderRadius?: number
  centerX?: number
  centerY?: number
  /** @default 20 */
  offset?: number
  /**
   * Controls where the bend occurs along the path.
   * 0 = at source, 1 = at target, 0.5 = midpoint
   * @default 0.5
   */
  stepPosition?: number
}

const handleDirections = {
  [Position.Left]: { x: -1, y: 0 },
  [Position.Right]: { x: 1, y: 0 },
  [Position.Top]: { x: 0, y: -1 },
  [Position.Bottom]: { x: 0, y: 1 },
}

const getDirection = ({
  source,
  sourcePosition = Position.Bottom,
  target,
}: {
  source: XYPosition
  sourcePosition: Position
  target: XYPosition
}): XYPosition => {
  if (sourcePosition === Position.Left || sourcePosition === Position.Right) {
    return source.x < target.x ? { x: 1, y: 0 } : { x: -1, y: 0 }
  }
  return source.y < target.y ? { x: 0, y: 1 } : { x: 0, y: -1 }
}

const distance = (a: XYPosition, b: XYPosition) =>
  Math.sqrt(Math.pow(b.x - a.x, 2) + Math.pow(b.y - a.y, 2))

// checks if b lies on the straight segment from a to c, including b === c
const isBetween = (a: XYPosition, b: XYPosition, c: XYPosition) =>
  (a.x === b.x && b.x === c.x && (b.y - a.y) * (c.y - b.y) >= 0) ||
  (a.y === b.y && b.y === c.y && (b.x - a.x) * (c.x - b.x) >= 0)

type Axis = 'x' | 'y'

/** The two ends of an edge, for the search of its corners. */
type EdgeEnds = {
  source: XYPosition
  target: XYPosition
  sourceDir: XYPosition
  targetDir: XYPosition
  /** The ends, `offset` out of the nodes. */
  sourceGapped: XYPosition
  targetGapped: XYPosition
  /** The main axis of the edge, and its direction on this axis. */
  axis: Axis
  currDir: number
}

/** The corners of an edge between its gapped ends, and the center for the label. */
type EdgeRoute = {
  points: XYPosition[]
  center: XYPosition
  sourceGapped: XYPosition
  targetGapped: XYPosition
}

const add = (a: XYPosition, b: XYPosition): XYPosition => ({ x: a.x + b.x, y: a.y + b.y })

/** The route between opposite handle positions, the default case. */
function getOppositeRoute(
  { sourceDir, sourceGapped, targetGapped, axis, currDir }: EdgeEnds,
  center: Partial<XYPosition>,
  stepPosition: number,
): EdgeRoute {
  // stepPosition affects the coordinate of the primary direction
  const centerOf = (each: Axis) =>
    center[each] ??
    (each === axis
      ? sourceGapped[each] + (targetGapped[each] - sourceGapped[each]) * stepPosition
      : (sourceGapped[each] + targetGapped[each]) / 2)
  const x = centerOf('x')
  const y = centerOf('y')
  const isVerticalSplit = (sourceDir[axis] === currDir) === (axis === 'x')

  /*
   *  vertical split:    --->      horizontal split:    |
   *                     |                            ---
   *                  >---                            |
   */
  const points = isVerticalSplit
    ? [
        { x, y: sourceGapped.y },
        { x, y: targetGapped.y },
      ]
    : [
        { x: sourceGapped.x, y },
        { x: targetGapped.x, y },
      ]

  return { points, center: { x, y }, sourceGapped, targetGapped }
}

/**
 * If an edge goes from right to right for example (sourcePosition === targetPosition) and the
 * distance between source.x and target.x is less than the offset, the added point and the gapped
 * source/target will overlap. This leads to a weird edge path. To avoid this we move the gapped
 * source/target.
 */
function avoidOverlap(
  ends: EdgeEnds,
  offset: number,
): Pick<EdgeEnds, 'sourceGapped' | 'targetGapped'> {
  const { source, target, sourceDir, sourceGapped, targetGapped, axis, currDir } = ends
  const diff = Math.abs(source[axis] - target[axis])
  if (diff > offset) {
    return { sourceGapped, targetGapped }
  }

  const gapOffset = Math.min(offset - 1, offset - diff)
  const moveBack = (gapped: XYPosition, end: XYPosition) =>
    add(gapped, { x: 0, y: 0, [axis]: (gapped[axis] > end[axis] ? -1 : 1) * gapOffset })

  return sourceDir[axis] === currDir
    ? { sourceGapped: moveBack(sourceGapped, source), targetGapped }
    : { sourceGapped, targetGapped: moveBack(targetGapped, target) }
}

/** True when mixed handle positions, like Right -> Bottom, need the corner on the other side. */
function isFlipped({ sourceDir, targetDir, sourceGapped, targetGapped, axis }: EdgeEnds): boolean {
  const opposite = axis === 'x' ? 'y' : 'x'
  const isSameDir = sourceDir[axis] === targetDir[opposite]
  const isForward = sourceDir[axis] === 1
  return isForward === isSameDir
    ? sourceGapped[opposite] < targetGapped[opposite]
    : sourceGapped[opposite] > targetGapped[opposite]
}

/** The route with one corner, between the same or mixed handle positions. */
function getCornerRoute(ends: EdgeEnds, isSamePosition: boolean, offset: number): EdgeRoute {
  const { sourceDir, axis, currDir } = ends
  // sourceTarget means we take x from source and y from target, targetSource is the opposite
  const sourceTarget = { x: ends.sourceGapped.x, y: ends.targetGapped.y }
  const targetSource = { x: ends.targetGapped.x, y: ends.sourceGapped.y }
  const isTargetSource = (sourceDir[axis] === currDir) === (axis === 'x')
  let corner = isTargetSource ? targetSource : sourceTarget
  if (!isSamePosition && isFlipped(ends)) {
    corner = axis === 'x' ? sourceTarget : targetSource
  }

  const { sourceGapped, targetGapped } = isSamePosition ? avoidOverlap(ends, offset) : ends
  const maxDistance = (each: Axis) =>
    Math.max(
      Math.abs(sourceGapped[each] - corner[each]),
      Math.abs(targetGapped[each] - corner[each]),
    )

  // we want to place the label on the longest segment of the edge
  const center =
    maxDistance('x') >= maxDistance('y')
      ? { x: (sourceGapped.x + targetGapped.x) / 2, y: corner.y }
      : { x: corner.x, y: (sourceGapped.y + targetGapped.y) / 2 }

  return { points: [corner], center, sourceGapped, targetGapped }
}

type GetPointsParams = {
  source: XYPosition
  sourcePosition: Position
  target: XYPosition
  targetPosition: Position
  center: Partial<XYPosition>
  offset: number
  stepPosition: number
}

type EdgeLabel = [labelX: number, labelY: number, offsetX: number, offsetY: number]

function getEnds({
  source,
  sourcePosition,
  target,
  targetPosition,
  offset,
}: GetPointsParams): EdgeEnds {
  const sourceDir = handleDirections[sourcePosition]
  const targetDir = handleDirections[targetPosition]
  const sourceGapped = add(source, { x: sourceDir.x * offset, y: sourceDir.y * offset })
  const targetGapped = add(target, { x: targetDir.x * offset, y: targetDir.y * offset })
  const dir = getDirection({ source: sourceGapped, sourcePosition, target: targetGapped })
  const axis = dir.x !== 0 ? 'x' : 'y'
  const currDir = dir[axis]

  return { source, target, sourceDir, targetDir, sourceGapped, targetGapped, axis, currDir }
}

/** The path through the points, with a round bend at each corner. */
function toSmoothPath(points: XYPosition[], borderRadius: number): string {
  const [first] = points
  const last = points[points.length - 1]
  let path = `M${first.x} ${first.y}`

  for (let i = 1; i < points.length - 1; i++) {
    path += getBend(points[i - 1], points[i], points[i + 1], borderRadius)
  }

  return `${path}L${last.x} ${last.y}`
}

/*
 * With this function we try to mimic an orthogonal edge routing behaviour
 * It's not as good as a real orthogonal edge routing, but it's faster and good enough as a default for step and smooth step edges
 */
function getPoints(params: GetPointsParams): [XYPosition[], ...EdgeLabel] {
  const { source, sourcePosition, target, targetPosition, center, offset, stepPosition } = params
  const ends = getEnds(params)
  const { sourceDir, targetDir, axis } = ends

  const route =
    sourceDir[axis] * targetDir[axis] === -1
      ? getOppositeRoute(ends, center, stepPosition)
      : getCornerRoute(ends, sourcePosition === targetPosition, offset)

  const [, , defaultOffsetX, defaultOffsetY] = getEdgeCenter({
    sourceX: source.x,
    sourceY: source.y,
    targetX: target.x,
    targetY: target.y,
  })
  const points = [source, route.sourceGapped, ...route.points, route.targetGapped, target]

  return [
    dropStraightPoints(points),
    route.center.x,
    route.center.y,
    defaultOffsetX,
    defaultOffsetY,
  ]
}

/** The points of a path without the points on a straight line. */
function dropStraightPoints(points: XYPosition[]): XYPosition[] {
  const pathPoints: XYPosition[] = []

  for (const point of points) {
    const [a, b] = pathPoints.slice(-2)
    // drop b if the path runs straight through it, otherwise it would shrink the bend of the next corner
    if (b && isBetween(a, b, point)) {
      pathPoints.pop()
    }
    pathPoints.push(point)
  }

  return pathPoints
}

const isOnLine = (a: XYPosition, b: XYPosition, c: XYPosition) =>
  (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)

function getBend(a: XYPosition, b: XYPosition, c: XYPosition, size: number): string {
  const bendSize = Math.min(distance(a, b) / 2, distance(b, c) / 2, size)
  const { x, y } = b

  // no bend
  if (isOnLine(a, b, c)) {
    return `L${x} ${y}`
  }

  const isRight = a.x < c.x
  const isDown = a.y < c.y
  // first segment is horizontal
  if (a.y === y) {
    const startX = x + bendSize * (isRight ? -1 : 1)
    return `L ${startX},${y}Q ${x},${y} ${x},${y + bendSize * (isDown ? 1 : -1)}`
  }

  const startY = y + bendSize * (isDown ? -1 : 1)
  return `L ${x},${startY}Q ${x},${y} ${x + bendSize * (isRight ? 1 : -1)},${y}`
}

/**
 * The `getSmoothStepPath` util returns everything you need to render a stepped path
 * between two nodes. The `borderRadius` property can be used to choose how rounded
 * the corners of those steps are.
 * @public
 * @returns A path string you can use in an SVG, the `labelX` and `labelY` position (center of path)
 * and `offsetX`, `offsetY` between source handle and label.
 *
 * - `path`: the path to use in an SVG `<path>` element.
 * - `labelX`: the `x` position you can use to render a label for this edge.
 * - `labelY`: the `y` position you can use to render a label for this edge.
 * - `offsetX`: the absolute difference between the source `x` position and the `x` position of the
 * middle of this path.
 * - `offsetY`: the absolute difference between the source `y` position and the `y` position of the
 * middle of this path.
 * @example
 * ```js
 *  const source = { x: 0, y: 20 };
 *  const target = { x: 150, y: 100 };
 *
 *  const [path, labelX, labelY, offsetX, offsetY] = getSmoothStepPath({
 *    sourceX: source.x,
 *    sourceY: source.y,
 *    sourcePosition: Position.Right,
 *    targetX: target.x,
 *    targetY: target.y,
 *    targetPosition: Position.Left,
 *  });
 * ```
 * @remarks This function returns a tuple (aka a fixed-size array) to make it easier to work with multiple edge paths at once.
 */
export function getSmoothStepPath({
  sourceX,
  sourceY,
  sourcePosition = Position.Bottom,
  targetX,
  targetY,
  targetPosition = Position.Top,
  borderRadius = 5,
  centerX,
  centerY,
  offset = 20,
  stepPosition = 0.5,
}: GetSmoothStepPathParams): [
  path: string,
  labelX: number,
  labelY: number,
  offsetX: number,
  offsetY: number,
] {
  const [points, labelX, labelY, offsetX, offsetY] = getPoints({
    source: { x: sourceX, y: sourceY },
    sourcePosition,
    target: { x: targetX, y: targetY },
    targetPosition,
    center: { x: centerX, y: centerY },
    offset,
    stepPosition,
  })

  return [toSmoothPath(points, borderRadius), labelX, labelY, offsetX, offsetY]
}
