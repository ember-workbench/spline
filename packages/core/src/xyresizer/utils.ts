// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/xyresizer/utils.ts @ 1.0.1.
import { type CoordinateExtent, type NodeOrigin, type XYPosition } from '../types'
import { type getPointerPosition } from '../utils'
import { type ControlPosition } from './types'

type GetResizeDirectionParams = {
  width: number
  prevWidth: number
  height: number
  prevHeight: number
  affectsX: boolean
  affectsY: boolean
}

/** 1 for a positive number, -1 for a negative number, 0 for the others. */
function signOf(delta: number) {
  if (delta > 0) {
    return 1
  }
  return delta < 0 ? -1 : 0
}

/**
 * Get all connecting edges for a given set of nodes
 * @param width - new width of the node
 * @param prevWidth - previous width of the node
 * @param height - new height of the node
 * @param prevHeight - previous height of the node
 * @param affectsX - whether to invert the resize direction for the x axis
 * @param affectsY - whether to invert the resize direction for the y axis
 * @returns array of two numbers representing the direction of the resize for each axis, 0 = no change, 1 = increase, -1 = decrease
 */
export function getResizeDirection({
  width,
  prevWidth,
  height,
  prevHeight,
  affectsX,
  affectsY,
}: GetResizeDirectionParams) {
  const deltaWidth = width - prevWidth
  const deltaHeight = height - prevHeight

  const direction = [signOf(deltaWidth), signOf(deltaHeight)]

  if (deltaWidth && affectsX) {
    direction[0] = direction[0] * -1
  }

  if (deltaHeight && affectsY) {
    direction[1] = direction[1] * -1
  }
  return direction
}

/**
 * Parses the control position that is being dragged to dimensions that are being resized
 * @param controlPosition - position of the control that is being dragged
 * @returns isHorizontal, isVertical, affectsX, affectsY,
 */
export function getControlDirection(controlPosition: ControlPosition) {
  const isHorizontal = controlPosition.includes('right') || controlPosition.includes('left')
  const isVertical = controlPosition.includes('bottom') || controlPosition.includes('top')
  const affectsX = controlPosition.includes('left')
  const affectsY = controlPosition.includes('top')

  return {
    isHorizontal,
    isVertical,
    affectsX,
    affectsY,
  }
}

type PrevValues = {
  width: number
  height: number
  x: number
  y: number
}

type StartValues = PrevValues & {
  pointerX: number
  pointerY: number
  aspectRatio: number
}

function getLowerExtentClamp(lowerExtent: number, lowerBound: number) {
  return Math.max(0, lowerBound - lowerExtent)
}

function getUpperExtentClamp(upperExtent: number, upperBound: number) {
  return Math.max(0, upperExtent - upperBound)
}

function getSizeClamp(size: number, minSize: number, maxSize: number) {
  return Math.max(0, minSize - size, size - maxSize)
}

function xor(a: boolean, b: boolean) {
  return a ? !b : b
}

type ControlDirection = ReturnType<typeof getControlDirection>

type Boundaries = { minWidth: number; maxWidth: number; minHeight: number; maxHeight: number }

/** The resize on one axis, before the restrictions. */
type AxisResize = {
  start: number
  newSize: number
  dist: number
  affects: boolean
  originOffset: number
  minSize: number
  maxSize: number
}

/** How much the extent of the node restricts the resize on the axis `i` (0 for x, 1 for y). */
function getExtentClamp(axis: AxisResize, extent: CoordinateExtent | undefined, i: 0 | 1) {
  if (!extent) {
    return 0
  }
  const { start, newSize, dist, affects, originOffset } = axis
  if (affects && dist < 0) {
    return getLowerExtentClamp(start + dist + originOffset, extent[0][i])
  }
  return !affects && dist > 0
    ? getUpperExtentClamp(start + newSize + originOffset, extent[1][i])
    : 0
}

/** How much the extent of the child nodes restricts the resize on the axis `i`. */
function getChildExtentClamp(axis: AxisResize, extent: CoordinateExtent | undefined, i: 0 | 1) {
  if (!extent) {
    return 0
  }
  const { start, newSize, dist, affects } = axis
  if (affects && dist > 0) {
    return getUpperExtentClamp(start + dist, extent[0][i])
  }
  return !affects && dist < 0 ? getLowerExtentClamp(start + newSize, extent[1][i]) : 0
}

/** The resize of the other axis that `keepAspectRatio` causes. */
type AspectResize = {
  /** The new size of the other axis. */
  size: number
  /** The distance of the lower side of the other axis. */
  dist: number
  minSize: number
  maxSize: number
  /** True when the upper side moves, false when the lower side moves. */
  movesUpperSide: boolean
  /** The other axis: 0 for x, 1 for y. */
  i: 0 | 1
  /** The position of a side, with the origin of the node. */
  withOrigin: (value: number) => number
  start: number
}

/** How much the restrictions of the other axis restrict the resize, in units of the other axis. */
function getAspectClamps(
  aspect: AspectResize,
  extent: CoordinateExtent | undefined,
  childExtent: CoordinateExtent | undefined,
): number[] {
  const { size, dist, movesUpperSide, i, withOrigin, start } = aspect
  const clamps = [getSizeClamp(size, aspect.minSize, aspect.maxSize)]
  if (extent) {
    clamps.push(
      movesUpperSide
        ? getUpperExtentClamp(withOrigin(size), extent[1][i])
        : getLowerExtentClamp(withOrigin(dist), extent[0][i]),
    )
  }
  if (childExtent) {
    clamps.push(
      movesUpperSide
        ? getLowerExtentClamp(start + size, childExtent[1][i])
        : getUpperExtentClamp(start + dist, childExtent[0][i]),
    )
  }
  return clamps
}

/** The sides that a resize with the aspect ratio moves: one axis follows the other. */
function getAffectedSides(direction: ControlDirection) {
  const { isHorizontal, isVertical, affectsX, affectsY } = direction
  if (isHorizontal && isVertical) {
    return direction
  }
  const affects = isHorizontal ? affectsX : affectsY
  return { affectsX: affects, affectsY: affects }
}

/** The vertical resize that a horizontal resize causes. */
function getVerticalAspect(
  horizontal: AxisResize,
  vertical: AxisResize,
  { isVertical, affectsX, affectsY }: ControlDirection,
  aspectRatio: number,
): AspectResize {
  return {
    ...vertical,
    size: horizontal.newSize / aspectRatio,
    dist: (affectsX ? horizontal.dist : -horizontal.dist) / aspectRatio,
    movesUpperSide: !affectsY && (!affectsX || isVertical),
    i: 1,
    withOrigin: value => vertical.start + vertical.originOffset + value,
  }
}

/** The horizontal resize that a vertical resize causes. */
function getHorizontalAspect(
  horizontal: AxisResize,
  vertical: AxisResize,
  { isHorizontal, affectsX, affectsY }: ControlDirection,
  aspectRatio: number,
): AspectResize {
  return {
    ...horizontal,
    size: vertical.newSize * aspectRatio,
    dist: (affectsY ? vertical.dist : -vertical.dist) * aspectRatio,
    movesUpperSide: !affectsX && (!affectsY || isHorizontal),
    i: 0,
    withOrigin: value => horizontal.start + value + horizontal.originOffset,
  }
}

/** The resizes of the other axis that a horizontal (`x`) and a vertical (`y`) resize cause. */
function getAspects(
  horizontal: AxisResize,
  vertical: AxisResize,
  direction: ControlDirection,
  aspectRatio: number,
): { x: AspectResize[]; y: AspectResize[] } {
  const args = [horizontal, vertical, direction, aspectRatio] as const
  return {
    x: direction.isHorizontal ? [getVerticalAspect(...args)] : [],
    y: direction.isVertical ? [getHorizontalAspect(...args)] : [],
  }
}

/** The distances with the aspect ratio: one axis follows the other. */
function keepRatio(
  dist: XYPosition,
  isWider: boolean,
  { isHorizontal, isVertical, affectsX, affectsY }: ControlDirection,
  aspectRatio: number,
): XYPosition {
  const isDiagonal = isHorizontal && isVertical
  const followsX = isDiagonal ? isWider : isHorizontal
  const isInverted = isDiagonal && xor(affectsX, affectsY)
  return followsX
    ? { x: dist.x, y: (isInverted ? -dist.x : dist.x) / aspectRatio }
    : { x: (isInverted ? -dist.y : dist.y) * aspectRatio, y: dist.y }
}

/** The position and the size of a node after a resize by `dist`. */
function applyResize(
  { x: startX, y: startY, width, height }: StartValues,
  dist: XYPosition,
  { affectsX, affectsY }: Pick<ControlDirection, 'affectsX' | 'affectsY'>,
  nodeOrigin: NodeOrigin,
) {
  const x = affectsX ? startX + dist.x : startX
  const y = affectsY ? startY + dist.y : startY

  return {
    width: width + (affectsX ? -dist.x : dist.x),
    height: height + (affectsY ? -dist.y : dist.y),
    x: nodeOrigin[0] * dist.x * (!affectsX ? 1 : -1) + x,
    y: nodeOrigin[1] * dist.y * (!affectsY ? 1 : -1) + y,
  }
}

/** The resize on the two axes that the pointer asks for. */
function getAxisResizes(
  startValues: StartValues,
  { isHorizontal, isVertical, affectsX, affectsY }: ControlDirection,
  { xSnapped, ySnapped }: ReturnType<typeof getPointerPosition>,
  { minWidth, maxWidth, minHeight, maxHeight }: Boundaries,
) {
  const distX = Math.floor(isHorizontal ? xSnapped - startValues.pointerX : 0)
  const distY = Math.floor(isVertical ? ySnapped - startValues.pointerY : 0)

  return {
    horizontal: {
      start: startValues.x,
      newSize: startValues.width + (affectsX ? -distX : distX),
      dist: distX,
      affects: affectsX,
      minSize: minWidth,
      maxSize: maxWidth,
    },
    vertical: {
      start: startValues.y,
      newSize: startValues.height + (affectsY ? -distY : distY),
      dist: distY,
      affects: affectsY,
      minSize: minHeight,
      maxSize: maxHeight,
    },
  }
}

/** The biggest restriction on one axis, without the aspect ratio. */
function getAxisClamp(
  axis: AxisResize,
  extent: CoordinateExtent | undefined,
  childExtent: CoordinateExtent | undefined,
  i: 0 | 1,
) {
  return Math.max(
    getSizeClamp(axis.newSize, axis.minSize, axis.maxSize),
    getExtentClamp(axis, extent, i),
    getChildExtentClamp(axis, childExtent, i),
  )
}

/**
 * Calculates new width & height and x & y of node after resize based on pointer position
 * @description - Buckle up, this is a chunky one... If you want to determine the new dimensions of a node after a resize,
 * you have to account for all possible restrictions: min/max width/height of the node, the maximum extent the node is allowed
 * to move in (in this case: resize into) determined by the parent node, the minimal extent determined by child nodes
 * with expandParent or extent: 'parent' set and oh yeah, these things also have to work with keepAspectRatio!
 * The way this is done is by determining how much each of these restricting actually restricts the resize and then applying the
 * strongest restriction. Because the resize affects x, y and width, height and width, height of a opposing side with keepAspectRatio,
 * the resize amount is always kept in distX & distY amount (the distance in mouse movement)
 * Instead of clamping each value, we first calculate the biggest 'clamp' (for the lack of a better name) and then apply it to all values.
 * To complicate things nodeOrigin has to be taken into account as well. This is done by offsetting the nodes as if their origin is [0, 0],
 * then calculating the restrictions as usual
 * @param startValues - starting values of resize
 * @param controlDirection - dimensions affected by the resize
 * @param pointerPosition - the current pointer position corrected for snapping
 * @param boundaries - minimum and maximum dimensions of the node
 * @param keepAspectRatio - prevent changes of asprect ratio
 * @returns x, y, width and height of the node after resize
 */
// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function getDimensionsAfterResize(
  startValues: StartValues,
  controlDirection: ReturnType<typeof getControlDirection>,
  pointerPosition: ReturnType<typeof getPointerPosition>,
  boundaries: Boundaries,
  keepAspectRatio: boolean,
  nodeOrigin: NodeOrigin,
  extent?: CoordinateExtent,
  childExtent?: CoordinateExtent,
) {
  const { aspectRatio } = startValues
  const axes = getAxisResizes(startValues, controlDirection, pointerPosition, boundaries)
  const horizontal = { ...axes.horizontal, originOffset: -nodeOrigin[0] * startValues.width }
  const vertical = { ...axes.vertical, originOffset: -nodeOrigin[1] * startValues.height }

  // Check if the size limits and the extents are restricting the resize
  let clampX = getAxisClamp(horizontal, extent, childExtent, 0)
  let clampY = getAxisClamp(vertical, extent, childExtent, 1)

  // Check if the aspect ratio resizing of the other side is restricting the resize
  if (keepAspectRatio) {
    const sides = getAspects(horizontal, vertical, controlDirection, aspectRatio)
    const clampsOf = (aspects: AspectResize[]) =>
      aspects.flatMap(aspect => getAspectClamps(aspect, extent, childExtent))
    clampX = Math.max(clampX, ...clampsOf(sides.x).map(clamp => clamp * aspectRatio))
    clampY = Math.max(clampY, ...clampsOf(sides.y).map(clamp => clamp / aspectRatio))
  }

  const dist = {
    x: horizontal.dist + (horizontal.dist < 0 ? clampX : -clampX),
    y: vertical.dist + (vertical.dist < 0 ? clampY : -clampY),
  }

  if (!keepAspectRatio) {
    return applyResize(startValues, dist, controlDirection, nodeOrigin)
  }

  const isWider = horizontal.newSize > vertical.newSize * aspectRatio
  return applyResize(
    startValues,
    keepRatio(dist, isWider, controlDirection, aspectRatio),
    getAffectedSides(controlDirection),
    nodeOrigin,
  )
}
