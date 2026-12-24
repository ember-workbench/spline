// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/utils/node-toolbar.ts @ 1.0.1.
import { Position, type Rect, type Viewport, type Align } from '../'

// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function getNodeToolbarTransform(
  nodeRect: Rect,
  viewport: Viewport,
  position: Position,
  offset: number,
  align: Align,
): string {
  const alignmentOffset = getAlignmentOffset(align)
  const { x, y, width, height } = nodeRect
  const { zoom } = viewport

  // we set the x any y position of the toolbar based on the nodes position
  const alignedX = (x + width * alignmentOffset) * zoom + viewport.x
  const alignedY = (y + height * alignmentOffset) * zoom + viewport.y
  // and than shift it based on the alignment. The shift values are in %.
  const shift = -100 * alignmentOffset

  switch (position) {
    case Position.Right:
      return toTransform([(x + width) * zoom + viewport.x + offset, alignedY], [0, shift])
    case Position.Bottom:
      return toTransform([alignedX, (y + height) * zoom + viewport.y + offset], [shift, 0])
    case Position.Left:
      return toTransform([x * zoom + viewport.x - offset, alignedY], [-100, shift])
    default:
      return toTransform([alignedX, y * zoom + viewport.y - offset], [shift, -100])
  }
}

function getAlignmentOffset(align: Align): number {
  switch (align) {
    case 'start':
      return 0
    case 'end':
      return 1
    default:
      return 0.5
  }
}

const toTransform = (pos: [number, number], shift: [number, number]) =>
  `translate(${pos[0]}px, ${pos[1]}px) translate(${shift[0]}%, ${shift[1]}%)`
