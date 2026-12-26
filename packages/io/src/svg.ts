import {
  Position,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  type EdgeBase,
  type NodeBase,
  type XYPosition,
} from '@spline-ts/core'
import { absolutePositions, sizeOf } from './geometry'
import { parentsFirst } from './shared'
import type { Direction, ImportedNode } from './types'

/** The path helper of `@spline-ts/core` that draws the edges. */
export type SvgEdgePath = 'bezier' | 'straight' | 'smoothstep'

/** The options of `exportSvg`. */
export interface SvgExportOptions<NodeType extends NodeBase = NodeBase> {
  /**
   * The SVG of a node, inside a `<g>` at the top-left corner of the node. Return `undefined`
   * to draw the default (a rounded rect and the label). The function must return pure SVG, and
   * must escape the text that it puts in. `exportSvg` refuses a fragment with a `<script>`, a
   * `<foreignObject>`, an `on*` attribute, a `javascript:` URL, an `href` to another document or an
   * animation of an `href`.
   */
  nodeSvg?: (node: NodeType) => string | undefined
  /** The space around the flow, in pixels. The default is 20. */
  padding?: number
  /** The edge path. The default is `bezier`. */
  edgePath?: SvgEdgePath
  /**
   * The direction of the flow. It gives the default handle sides: `TB` (the default) is from
   * the bottom to the top, `LR` is from the right to the left. `sourcePosition` and
   * `targetPosition` of a node have priority.
   */
  direction?: Direction
  /** The title of the SVG, for assistive technology. */
  title?: string
  /** The background color. The default is none (transparent). */
  background?: string
}

const SOURCE_SIDE: Record<Direction, Position> = {
  TB: Position.Bottom,
  BT: Position.Top,
  LR: Position.Right,
  RL: Position.Left,
}
const TARGET_SIDE: Record<Direction, Position> = {
  TB: Position.Top,
  BT: Position.Bottom,
  LR: Position.Left,
  RL: Position.Right,
}

/** The characters that XML 1.0 does not allow, and the lone surrogates. */
const NOT_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu

/** Escapes text for an XML text node or a quoted XML attribute. */
export function escapeXml(value: string): string {
  return value
    .replace(NOT_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** A number for an attribute: finite, and with no long fraction. */
function num(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return String(Math.round(value * 100) / 100)
}

// These expressions read a text of any length in linear time. The white space of XML and HTML is
// `[ \t\n\f\r]`. A `\s` has more characters, and a name can have some of them.
const UNSAFE_SVG = [
  // An element that runs code or embeds HTML, with or without a namespace prefix.
  /<(?:[\s/]*|[ \t\n\f\r/]*[^ \t\n\f\r<>"'=/]+:)(?:script|foreignobject|iframe|embed|object|handler|listener)\b/i,
  // An event attribute (`onload`, `onclick`, …).
  /[\s"'/](?:[\w.-]+:)?on[a-z]+\s*=/i,
  // A script URL.
  /(?:javascript|vbscript)\s*:/i,
  // A link to another document. Only `href="#id"` is allowed.
  /\bhref\s*=\s*(?!["'][ \t\n\f\r]*#)/i,
  // A doctype or an entity declaration.
  /<!(?!--)/,
]

/** An animation of a link: it can give the link any URL. */
const ANIMATED_LINK = /\battributeName\s*=[ \t\n\f\r]*(?:"[^"]*|'[^']*|[^ \t\n\f\r"'=>]*)href\b/i

/** A script URL in the value of an attribute. A URL parser ignores the tabs and the line ends. */
const SCRIPT_URL = /=[ \t\n\f\r]*(?:"[^"]*|'[^']*|[^ \t\n\f\r"'=>]*)(?:javascript|vbscript)\s*:/i

/** The text with its references to white space, to `:` and to a number as characters. */
function decodeReferences(text: string): string {
  const named = text.replace(/&(?:Tab|NewLine);/g, '\t').replace(/&colon;/g, ':')
  return named.replace(/&#(?:x([\da-f]+)|(\d+));?/gi, (_, hex?: string, decimal?: string) => {
    const code = hex === undefined ? Number(decimal) : parseInt(hex, 16)
    return code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
}

function assertSafe(fragment: string, id: string): string {
  const decoded = decodeReferences(fragment)
  const unsafe =
    UNSAFE_SVG.find(pattern => pattern.test(fragment)) ??
    (ANIMATED_LINK.test(decoded) ? ANIMATED_LINK : undefined) ??
    (SCRIPT_URL.test(decoded.replace(/[\t\n\r]/g, '')) ? SCRIPT_URL : undefined)
  if (unsafe) {
    throw new Error(`exportSvg: nodeSvg returned unsafe SVG for the node "${id}" (${unsafe}).`)
  }
  return fragment
}

function labelOf(data: Record<string, unknown> | undefined): string {
  const label = data?.label
  return typeof label === 'string' ? label : ''
}

/** A `<text>` element. Each line of the label is a `<tspan>`. */
function text(label: string, x: number, y: number, attributes: string): string {
  const lines = label.split('\n')
  const first = -((lines.length - 1) * 1.2) / 2
  const spans = lines
    .map(
      (line, index) =>
        `<tspan x="${num(x)}" dy="${index === 0 ? `${num(first)}em` : '1.2em'}">${escapeXml(line)}</tspan>`,
    )
    .join('')
  return `<text x="${num(x)}" y="${num(y)}" ${attributes}>${spans}</text>`
}

function defaultNodeSvg(node: NodeBase, width: number, height: number, group: boolean): string {
  const label = labelOf(node.data)
  if (group) {
    return (
      `<rect width="${num(width)}" height="${num(height)}" rx="8" fill="#f8fafc" fill-opacity="0.6" stroke="#94a3b8" stroke-dasharray="4 3"/>` +
      text(label, 10, 18, 'fill="#334155"')
    )
  }
  return (
    `<rect width="${num(width)}" height="${num(height)}" rx="6" fill="#ffffff" stroke="#1e293b"/>` +
    text(
      label,
      width / 2,
      height / 2,
      'text-anchor="middle" dominant-baseline="central" fill="#0f172a"',
    )
  )
}

/** The point of a handle side of a node. */
function sidePoint(at: XYPosition, width: number, height: number, side: Position): XYPosition {
  switch (side) {
    case Position.Top:
      return { x: at.x + width / 2, y: at.y }
    case Position.Bottom:
      return { x: at.x + width / 2, y: at.y + height }
    case Position.Left:
      return { x: at.x, y: at.y + height / 2 }
    case Position.Right:
      return { x: at.x + width, y: at.y + height / 2 }
  }
}

/** The place and the size of a node on the page. */
interface Box {
  at: XYPosition
  width: number
  height: number
}

/** The `viewBox` of the SVG. */
interface View {
  x: number
  y: number
  width: number
  height: number
}

/** The view around all the boxes, with the padding. A flow with no box has no size. */
function viewOf(boxes: readonly Box[], padding: number): View {
  if (boxes.length === 0) return { x: 0, y: 0, width: 0, height: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const { at, width, height } of boxes) {
    minX = Math.min(minX, at.x)
    minY = Math.min(minY, at.y)
    maxX = Math.max(maxX, at.x + width)
    maxY = Math.max(maxY, at.y + height)
  }
  return {
    x: minX - padding,
    y: minY - padding,
    width: maxX - minX + 2 * padding,
    height: maxY - minY + 2 * padding,
  }
}

type PathParams = Parameters<typeof getBezierPath>[0]

function pathOf(kind: SvgEdgePath | undefined, params: PathParams) {
  if (kind === 'straight') return getStraightPath(params)
  if (kind === 'smoothstep') return getSmoothStepPath(params)
  return getBezierPath(params)
}

/** The `<g>` of an edge: the path with its arrow, and the label. */
function edgeGroup(edge: EdgeBase, params: PathParams, kind: SvgEdgePath | undefined): string {
  const [path, labelX, labelY] = pathOf(kind, params)
  const label = labelOf(edge.data)
  const labelSvg = label
    ? text(
        label,
        labelX,
        labelY,
        'text-anchor="middle" dominant-baseline="central" fill="#0f172a" stroke="#ffffff" stroke-width="4" paint-order="stroke"',
      )
    : ''
  return `<g data-edge-id="${escapeXml(edge.id)}"><path d="${escapeXml(path)}" fill="none" stroke="#64748b" stroke-width="1.5" marker-end="url(#spline-arrow)"/>${labelSvg}</g>`
}

/** The `<g>` of a node at its box, around the SVG of its body. */
function nodeGroup(node: NodeBase, box: Box, body: string): string {
  const type = node.type === undefined ? '' : ` data-node-type="${escapeXml(node.type)}"`
  return `<g data-node-id="${escapeXml(node.id)}"${type} transform="translate(${num(box.at.x)},${num(box.at.y)})">${body}</g>`
}

/** The start of the SVG: the size, the title, the arrow and the background. */
function headOf(view: View, title: string | undefined, background: string | undefined): string {
  const size = `width="${num(view.width)}" height="${num(view.height)}"`
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="${num(view.x)} ${num(view.y)} ${num(view.width)} ${num(view.height)}" font-family="system-ui, sans-serif" font-size="14">`,
    title === undefined ? '' : `<title>${escapeXml(title)}</title>`,
    '<defs><marker id="spline-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#64748b"/></marker></defs>',
    background === undefined
      ? ''
      : `<rect x="${num(view.x)}" y="${num(view.y)}" ${size} fill="${escapeXml(background)}"/>`,
  ].join('')
}

/**
 * Exports nodes and edges as a standalone SVG string (an `<svg>` element with the SVG
 * namespace). The SVG has no `<script>`, no event attribute, no `<foreignObject>` and no link to
 * another document. All the text that `exportSvg` writes (labels, ids, types, the title) is
 * escaped, so a label stays plain text.
 *
 * - Each node is a `<g data-node-id>` at its absolute position (a child adds the positions of
 *   its parents). The default draws a rounded rect and the label. `nodeSvg` can give the SVG of
 *   a node. A group node (`type: 'group'`, or a parent) draws under the edges.
 * - The size of a node is `width` and `height`, then `measured`, then 150 by 40.
 * - Each edge is a `<g data-edge-id>` with a path from the path helpers of `@spline-ts/core`
 *   (`getBezierPath` by default), an arrow, and the label `data.label`.
 * - The `viewBox` holds all the nodes and `padding`. `width` and `height` are the size of the
 *   `viewBox`.
 */
export function exportSvg<NodeType extends NodeBase = ImportedNode>(
  nodes: readonly NodeType[],
  edges: readonly EdgeBase[],
  options?: SvgExportOptions<NodeType>,
): string {
  const direction = options?.direction ?? 'TB'
  const absolute = absolutePositions(nodes)
  const parents = new Set(
    nodes.flatMap(node => (node.parentId === undefined ? [] : [node.parentId])),
  )
  const visible = nodes
    .filter(node => !node.hidden)
    .map(node => ({ node, box: { at: absolute.get(node.id) ?? node.position, ...sizeOf(node) } }))
  const boxes = new Map(visible.map(({ node, box }) => [node.id, box]))
  // The first node of an id gives the handle sides, as `nodes.find` does.
  const byId = new Map([...nodes].reverse().map(node => [node.id, node]))
  const isGroup = (node: NodeType) => node.type === 'group' || parents.has(node.id)

  const nodeSvg = (node: NodeType): string => {
    const box = boxes.get(node.id)
    if (!box) return ''
    const custom = options?.nodeSvg?.(node)
    const body =
      custom === undefined
        ? defaultNodeSvg(node, box.width, box.height, isGroup(node))
        : assertSafe(custom, node.id)
    return nodeGroup(node, box, body)
  }

  const edgeSvg = (edge: EdgeBase): string => {
    const source = boxes.get(edge.source)
    const target = boxes.get(edge.target)
    if (!source || !target || edge.hidden) return ''
    const sourcePosition = byId.get(edge.source)?.sourcePosition ?? SOURCE_SIDE[direction]
    const targetPosition = byId.get(edge.target)?.targetPosition ?? TARGET_SIDE[direction]
    const from = sidePoint(source.at, source.width, source.height, sourcePosition)
    const to = sidePoint(target.at, target.width, target.height, targetPosition)
    const params = {
      sourceX: from.x,
      sourceY: from.y,
      sourcePosition,
      targetX: to.x,
      targetY: to.y,
      targetPosition,
    }
    return edgeGroup(edge, params, options?.edgePath)
  }

  const view = viewOf(
    visible.map(({ box }) => box),
    options?.padding ?? 20,
  )
  const ordered = parentsFirst(nodes)
  return [
    headOf(view, options?.title, visible.length === 0 ? undefined : options?.background),
    ...ordered.filter(isGroup).map(nodeSvg),
    ...edges.map(edgeSvg),
    ...ordered.filter(node => !isGroup(node)).map(nodeSvg),
    '</svg>',
  ].join('')
}
