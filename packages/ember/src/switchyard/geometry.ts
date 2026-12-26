// The geometry of the edge of a transition: a bezier curve, a loop for a transition to its own
// state, and lines at right angles for a transition back against the layout.
import { getBezierPath, Position } from '@spline-ts/core'

export interface TransitionGeometry {
  path: string
  labelX: number
  labelY: number
  /** The points of the arrowhead, for `<polygon points>`. */
  arrow: string
}

/** The direction from the side of a node into the node. */
const INTO: Record<Position, [number, number]> = {
  [Position.Left]: [1, 0],
  [Position.Right]: [-1, 0],
  [Position.Top]: [0, 1],
  [Position.Bottom]: [0, -1],
}

/** The arrowhead: its tip on the target point, 8 units long and 8 units wide. */
function arrowAt(target: End): string {
  const [dx, dy] = INTO[target.side]
  const { x: baseX, y: baseY } = arrowBase(target)
  return `${target.x},${target.y} ${baseX - dy * 4},${baseY - dx * 4} ${baseX + dy * 4},${baseY + dx * 4}`
}

/** How far a back transition goes past the nodes, and out of their sides. */
const BACK_GAP = 22

/** An end of a transition: its point, and the side of the node. */
interface End {
  x: number
  y: number
  side: Position
}

/** Half the size of the source and the target across the layout. */
interface Spans {
  source?: number | undefined
  target?: number | undefined
}

/** The base of the arrowhead at `target`: the line ends there, so it does not show at the tip. */
function arrowBase({ x, y, side }: End): { x: number; y: number } {
  const [dx, dy] = INTO[side]
  return { x: x - dx * 8, y: y - dy * 8 }
}

/**
 * The path of a transition back against the layout. `spans` are half the size of the source
 * and the target across the layout (half the height for `RIGHT`), so the path passes them.
 */
function backGeometry(source: End, target: End, spans: Spans): TransitionGeometry {
  // `m` points out of the source side, `c` across the layout.
  const [ix, iy] = INTO[source.side]
  const m: [number, number] = [-ix, -iy]
  const c: [number, number] = [Math.abs(iy), Math.abs(ix)]
  const along = (x: number, y: number) => x * m[0] + y * m[1]
  const across = (x: number, y: number) => x * c[0] + y * c[1]
  const at = (a: number, b: number) => `${m[0] * a + c[0] * b},${m[1] * a + c[1] * b}`
  const end = arrowBase(target)
  const sourceA = along(source.x, source.y)
  const sourceC = across(source.x, source.y)
  const targetC = across(target.x, target.y)
  const out = sourceA + BACK_GAP
  const into = along(end.x, end.y) - BACK_GAP
  const far = Math.max(sourceC + (spans.source ?? 18), targetC + (spans.target ?? 18)) + BACK_GAP
  const points = [
    at(sourceA, sourceC),
    at(out, sourceC),
    at(out, far),
    at(into, far),
    at(into, targetC),
    at(along(end.x, end.y), targetC),
  ]
  const [labelX, labelY] = at((out + into) / 2, far)
    .split(',')
    .map(Number) as [number, number]
  return { path: `M${points.join(' L')}`, labelX, labelY, arrow: arrowAt(target) }
}

/** A loop of a transition to its own state: out of the source side, over the node, and back in. */
function loopGeometry(source: End, target: End): TransitionGeometry {
  const end = arrowBase(target)
  const c1 = liftFrom(source, source.side)
  const c2 = liftFrom(end, target.side)
  const [ox, oy] = INTO[source.side]
  return {
    path: `M${source.x},${source.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${end.x},${end.y}`,
    // The middle of the curve, and a little out of it.
    labelX: (source.x + 3 * c1.x + 3 * c2.x + end.x) / 8 + (oy === 0 ? 0 : 10),
    labelY: (source.y + 3 * c1.y + 3 * c2.y + end.y) / 8 - (ox === 0 ? 0 : 10),
    arrow: arrowAt(target),
  }
}

/** How far the control points of a loop go out of the node, and over it. */
const LIFT = 46

/** The control point of a loop, for an end on `side` of the node. */
function liftFrom({ x, y }: { x: number; y: number }, side: Position): { x: number; y: number } {
  const [dx, dy] = INTO[side]
  return {
    x: x - dx * LIFT + (dy === 0 ? 0 : LIFT),
    y: y - dy * LIFT - (dx === 0 ? 0 : LIFT),
  }
}

/** The path, the label point and the arrowhead of a transition. */
// skillsaw-exempt CQ-PARAM: a public function, and a template calls it with these values
export function transitionGeometry(
  sourceX: number,
  sourceY: number,
  sourcePosition: Position,
  targetX: number,
  targetY: number,
  targetPosition: Position,
  self: boolean,
  spans: { source?: number | undefined; target?: number | undefined } = {},
): TransitionGeometry {
  const source: End = { x: sourceX, y: sourceY, side: sourcePosition }
  const target: End = { x: targetX, y: targetY, side: targetPosition }
  if (self) return loopGeometry(source, target)
  // A transition back against the direction of the layout: lines at right angles, out of the
  // source, past the far side of both nodes, and into the target. A curve would cross them.
  const [inX, inY] = INTO[sourcePosition]
  if ((targetX - sourceX) * inX + (targetY - sourceY) * inY > 0)
    return backGeometry(source, target, spans)
  const end = arrowBase(target)
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX: end.x,
    targetY: end.y,
    targetPosition,
  })
  return { path, labelX, labelY, arrow: arrowAt(target) }
}
