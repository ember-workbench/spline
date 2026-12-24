import {
  arrayAt,
  numberAt,
  optionalStringAt,
  readJson,
  recordAt,
  shapeError,
  stringAt,
  type JsonRecord,
} from './json'
import { absolutePositions, sizeOf } from './geometry'
import { checkNodes, limitsOf, parentsFirst, result } from './shared'
import type {
  ImportOptions,
  ImportResult,
  ImportedEdge,
  ImportedEdgeData,
  ImportedNode,
  ImportedNodeData,
} from './types'

/** A side of a JSON Canvas node. The importer uses it as the handle id of an edge. */
export type JsonCanvasSide = 'top' | 'right' | 'bottom' | 'left'

/** A node of JSON Canvas 1.0 (https://jsoncanvas.org/spec/1.0/). */
export interface JsonCanvasNode {
  id: string
  type: 'text' | 'file' | 'link' | 'group'
  /** The left edge, in pixels. An integer. */
  x: number
  /** The top edge, in pixels. An integer. */
  y: number
  width: number
  height: number
  /** A preset (`'1'` to `'6'`) or a hex color (`'#ff0000'`). */
  color?: string
  /** A text node: the Markdown text. */
  text?: string
  /** A file node: the path of the file. */
  file?: string
  /** A file node: the heading or the block in the file (`#heading`). */
  subpath?: string
  /** A link node: the URL. */
  url?: string
  /** A group node: the label. */
  label?: string
  /** A group node: the path of the background image. */
  background?: string
  /** A group node: `cover`, `ratio` or `repeat`. */
  backgroundStyle?: string
}

/** An edge of JSON Canvas 1.0. */
export interface JsonCanvasEdge {
  id: string
  fromNode: string
  fromSide?: JsonCanvasSide
  /** `none` or `arrow`. The default is `none`. */
  fromEnd?: string
  toNode: string
  toSide?: JsonCanvasSide
  /** `none` or `arrow`. The default is `arrow`. */
  toEnd?: string
  color?: string
  label?: string
}

/** A JSON Canvas 1.0 file. */
export interface JsonCanvas {
  nodes?: JsonCanvasNode[]
  edges?: JsonCanvasEdge[]
}

const NODE_TYPES = new Set(['text', 'file', 'link', 'group'])
const SIDES = new Set<string>(['top', 'right', 'bottom', 'left'])

function isNodeType(value: unknown): value is JsonCanvasNode['type'] {
  return typeof value === 'string' && NODE_TYPES.has(value)
}

function isSide(value: unknown): value is JsonCanvasSide {
  return typeof value === 'string' && SIDES.has(value)
}

function sideAt(value: unknown, path: string): JsonCanvasSide | undefined {
  if (value === undefined) return undefined
  return isSide(value) ? value : shapeError(path, 'top, right, bottom or left')
}

/** The data of a node: the fields of its type, and its color. */
function readData(node: JsonRecord, type: JsonCanvasNode['type'], path: string): ImportedNodeData {
  const data: ImportedNodeData = {}
  const keep = (key: string): string | undefined => {
    const field = optionalStringAt(node[key], `${path}.${key}`)
    if (field !== undefined) data[key] = field
    return field
  }
  switch (type) {
    case 'text':
      data.label = stringAt(node.text, `${path}.text`)
      data.text = data.label
      break
    case 'file':
      data.label = stringAt(node.file, `${path}.file`)
      data.file = data.label
      keep('subpath')
      break
    case 'link':
      data.label = stringAt(node.url, `${path}.url`)
      data.url = data.label
      break
    case 'group':
      data.label = keep('label') ?? ''
      keep('background')
      keep('backgroundStyle')
      break
  }
  keep('color')
  return data
}

function readNode(value: unknown, path: string): ImportedNode {
  const node = recordAt(value, path)
  const type = isNodeType(node.type)
    ? node.type
    : shapeError(`${path}.type`, 'text, file, link or group')
  const data = readData(node, type, path)
  return {
    id: stringAt(node.id, `${path}.id`),
    type,
    position: { x: numberAt(node.x, `${path}.x`), y: numberAt(node.y, `${path}.y`) },
    width: numberAt(node.width, `${path}.width`),
    height: numberAt(node.height, `${path}.height`),
    data,
  }
}

function readEdge(value: unknown, path: string): ImportedEdge {
  const edge = recordAt(value, path)
  const sourceHandle = sideAt(edge.fromSide, `${path}.fromSide`)
  const targetHandle = sideAt(edge.toSide, `${path}.toSide`)
  const data: ImportedEdgeData = {}
  for (const key of ['label', 'color', 'fromEnd', 'toEnd']) {
    const field = optionalStringAt(edge[key], `${path}.${key}`)
    if (field !== undefined) data[key] = field
  }
  return {
    id: stringAt(edge.id, `${path}.id`),
    source: stringAt(edge.fromNode, `${path}.fromNode`),
    target: stringAt(edge.toNode, `${path}.toNode`),
    ...(sourceHandle === undefined ? {} : { sourceHandle }),
    ...(targetHandle === undefined ? {} : { targetHandle }),
    ...(Object.keys(data).length > 0 ? { data } : {}),
  }
}

/**
 * Imports a JSON Canvas 1.0 file (https://jsoncanvas.org/spec/1.0/), as a JSON string or as an
 * object.
 *
 * - Each node keeps its type (`text`, `file`, `link` or `group`), its position and its size.
 *   `data.label` is the text, the file path, the URL or the group label. `data` also keeps the
 *   fields of the type (`text`, `file`, `subpath`, `url`, `background`, `backgroundStyle`) and
 *   `color`.
 * - JSON Canvas has no parent of a node, so the nodes have no `parentId`, and the positions are
 *   absolute.
 * - `fromSide` and `toSide` become `sourceHandle` and `targetHandle`. The edge keeps `label`,
 *   `color`, `fromEnd` and `toEnd` in `data`.
 *
 * @throws {@link ParseError} for bad JSON (with its line and column) or a bad shape (with
 *   `path`).
 * @throws {@link ImportLimitError} when the text is above `maxBytes` or the nodes are above
 *   `maxNodes`.
 */
export function importJsonCanvas(
  input: string | JsonCanvas,
  options?: ImportOptions,
): ImportResult {
  const { maxBytes, maxNodes } = limitsOf(options)
  const canvas = recordAt(readJson(input, maxBytes), 'the canvas')
  const nodeValues = arrayAt(canvas.nodes, 'nodes')
  checkNodes(nodeValues.length, maxNodes)
  const nodes = nodeValues.map((value, index) => readNode(value, `nodes[${index}]`))
  const edges = arrayAt(canvas.edges, 'edges').map((value, index) =>
    readEdge(value, `edges[${index}]`),
  )
  return result(nodes, edges, undefined)
}

function stringField(data: ImportedNodeData | ImportedEdgeData | undefined, key: string) {
  const value = data?.[key]
  return typeof value === 'string' ? value : undefined
}

type CanvasField = Exclude<keyof JsonCanvasNode, 'id' | 'type' | 'x' | 'y' | 'width' | 'height'>

/** The text fields of a node for its type. */
function fieldsOf(
  type: JsonCanvasNode['type'],
  data: ImportedNodeData,
): Partial<Pick<JsonCanvasNode, CanvasField>> {
  const label = stringField(data, 'label') ?? ''
  switch (type) {
    case 'text':
      return { text: stringField(data, 'text') ?? label }
    case 'file':
      return { file: stringField(data, 'file') ?? label, ...copyOf(data, ['subpath']) }
    case 'link':
      return { url: stringField(data, 'url') ?? label }
    case 'group':
      return { ...(label ? { label } : {}), ...copyOf(data, ['background', 'backgroundStyle']) }
  }
}

/** The fields of `data` that have a text. */
function copyOf<Key extends CanvasField>(
  data: ImportedNodeData,
  keys: readonly Key[],
): Partial<Record<Key, string>> {
  const out: Partial<Record<Key, string>> = {}
  for (const key of keys) {
    const value = stringField(data, key)
    if (value !== undefined) out[key] = value
  }
  return out
}

function exportNode(node: ImportedNode, x: number, y: number): JsonCanvasNode {
  const { width, height } = sizeOf(node)
  const type = isNodeType(node.type) ? node.type : 'text'
  return {
    id: node.id,
    type,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    ...fieldsOf(type, node.data),
    ...copyOf(node.data, ['color']),
  }
}

function exportEdge(edge: ImportedEdge): JsonCanvasEdge {
  const out: JsonCanvasEdge = { id: edge.id, fromNode: edge.source, toNode: edge.target }
  if (isSide(edge.sourceHandle)) out.fromSide = edge.sourceHandle
  if (isSide(edge.targetHandle)) out.toSide = edge.targetHandle
  for (const key of ['fromEnd', 'toEnd', 'color', 'label'] as const) {
    const value = stringField(edge.data, key)
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * Exports nodes and edges as a JSON Canvas 1.0 object. Call `JSON.stringify` on it to write a
 * `.canvas` file.
 *
 * - A node of type `text`, `file`, `link` or `group` keeps its type. Any other node becomes a
 *   `text` node with `data.label` as its text.
 * - The size is `width` and `height`, then `measured`, then 150 by 40.
 * - The positions are absolute: a child adds the positions of its parents. JSON Canvas uses
 *   integers, so the exporter rounds the positions and the sizes.
 * - A handle `top`, `right`, `bottom` or `left` becomes `fromSide` or `toSide`. Other handles
 *   are not in the file.
 *
 * `importJsonCanvas(JSON.stringify(exportJsonCanvas(nodes, edges)))` gives the same nodes,
 * edges, positions and sizes for a flow with no parents and integer positions.
 */
export function exportJsonCanvas(
  nodes: readonly ImportedNode[],
  edges: readonly ImportedEdge[],
): Required<JsonCanvas> {
  const absolute = absolutePositions(nodes)
  return {
    nodes: parentsFirst(nodes).map(node => {
      const at = absolute.get(node.id) ?? node.position
      return exportNode(node, at.x, at.y)
    }),
    edges: edges.map(exportEdge),
  }
}
