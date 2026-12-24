import {
  arrayAt,
  isRecord,
  optionalNumberAt,
  optionalStringAt,
  readJson,
  recordAt,
  shapeError,
  stringAt,
  type JsonRecord,
} from './json'
import { checkNodes, defined, limitsOf, parentsFirst, result } from './shared'
import type { Direction, ImportOptions, ImportResult, ImportedEdge, ImportedNode } from './types'

/** A label of the ELK JSON format. */
export interface ElkLabel {
  text?: string
  id?: string
  x?: number
  y?: number
  width?: number
  height?: number
}

/** A port of the ELK JSON format. Spline uses a port as a handle. */
export interface ElkPort {
  id: string
  x?: number
  y?: number
  width?: number
  height?: number
  labels?: ElkLabel[]
  layoutOptions?: Record<string, string>
}

/** An extended edge of the ELK JSON format. `sources` and `targets` are node or port ids. */
export interface ElkEdge {
  id: string
  sources: string[]
  targets: string[]
  labels?: ElkLabel[]
  layoutOptions?: Record<string, string>
}

/**
 * A node of the ELK JSON format (https://eclipse.dev/elk/documentation/tooldevelopers/graphdatastructure/jsonformat.html).
 * The position of a child is relative to its parent.
 */
export interface ElkNode {
  id: string
  x?: number
  y?: number
  width?: number
  height?: number
  children?: ElkNode[]
  ports?: ElkPort[]
  edges?: ElkEdge[]
  labels?: ElkLabel[]
  layoutOptions?: Record<string, string>
}

/** The options of `exportElkJson`. */
export interface ElkExportOptions {
  /** The id of the root node. The default is `root`. */
  rootId?: string
  /** The layout options of the root node, for example `{ 'elk.direction': 'RIGHT' }`. */
  layoutOptions?: Record<string, string>
}

const DIRECTION_KEYS = ['elk.direction', 'org.eclipse.elk.direction', 'direction']

function directionOf(layoutOptions: unknown): Direction | undefined {
  if (!isRecord(layoutOptions)) return undefined
  for (const key of DIRECTION_KEYS) {
    switch (layoutOptions[key]) {
      case 'RIGHT':
        return 'LR'
      case 'LEFT':
        return 'RL'
      case 'DOWN':
        return 'TB'
      case 'UP':
        return 'BT'
      default:
        break
    }
  }
  return undefined
}

function labelOf(labels: unknown, path: string): string | undefined {
  const first = arrayAt(labels, path)[0]
  if (first === undefined) return undefined
  return optionalStringAt(recordAt(first, `${path}[0]`).text, `${path}[0].text`)
}

/** The ids of an edge end: `sources` (or `targets`), or the `source` of a primitive edge. */
function endsOf(edge: JsonRecord, many: string, one: string, path: string): string[] {
  if (edge[many] !== undefined) {
    return arrayAt(edge[many], `${path}.${many}`).map((value, index) =>
      stringAt(value, `${path}.${many}[${index}]`),
    )
  }
  if (edge[one] !== undefined) return [stringAt(edge[one], `${path}.${one}`)]
  return shapeError(`${path}.${many}`, 'an array of ids')
}

/** The handle of a port id: the part after `<node>:`, or the whole port id. */
function handleOf(portId: string, nodeId: string): string {
  const prefix = `${nodeId}:`
  return portId.startsWith(prefix) && portId.length > prefix.length
    ? portId.slice(prefix.length)
    : portId
}

/** A node of the JSON, with no children. */
function readNode(record: JsonRecord, path: string, parentId: string | undefined): ImportedNode {
  const id = stringAt(record.id, `${path}.id`)
  const x = optionalNumberAt(record.x, `${path}.x`)
  const y = optionalNumberAt(record.y, `${path}.y`)
  const width = optionalNumberAt(record.width, `${path}.width`)
  const height = optionalNumberAt(record.height, `${path}.height`)
  const label = labelOf(record.labels, `${path}.labels`) ?? ''
  const unplaced = x === undefined && y === undefined ? (true as const) : undefined
  return {
    id,
    position: { x: x ?? 0, y: y ?? 0 },
    ...defined({ width, height, parentId, unplaced }),
    data: { label },
  }
}

/** An edge of the JSON, with its path. */
interface RawEdge {
  edge: JsonRecord
  path: string
}

/** The node and the handle of an edge end. */
interface Endpoint {
  node: string
  handle?: string
}

/** The fields of an edge that all its pairs share. */
interface EdgeFields {
  sources: Endpoint[]
  targets: Endpoint[]
  id: string
  label: string | undefined
}

/** Reads an edge. `endpoint` finds the node of an id; a primitive edge names its port apart. */
function readEdge(
  { edge, path }: RawEdge,
  endpoint: (id: string, port: string | undefined) => Endpoint,
): EdgeFields {
  const id = stringAt(edge.id, `${path}.id`)
  const sources = endsOf(edge, 'sources', 'source', path)
  const targets = endsOf(edge, 'targets', 'target', path)
  const label = labelOf(edge.labels, `${path}.labels`)
  const sourcePort = optionalStringAt(edge.sourcePort, `${path}.sourcePort`)
  const targetPort = optionalStringAt(edge.targetPort, `${path}.targetPort`)
  return {
    id,
    sources: sources.map(source => endpoint(source, sourcePort)),
    targets: targets.map(target => endpoint(target, targetPort)),
    label,
  }
}

/** One edge for each pair of a source and a target. */
function pairsOf({ id, sources, targets, label }: EdgeFields): ImportedEdge[] {
  const pairs = sources.flatMap(source => targets.map(target => ({ source, target })))
  return pairs.map(({ source, target }, index) => ({
    id: pairs.length === 1 ? id : `${id}-${index}`,
    source: source.node,
    target: target.node,
    ...defined({ sourceHandle: source.handle, targetHandle: target.handle }),
    ...(label === undefined ? {} : { data: { label } }),
  }))
}

/**
 * Imports an ELK JSON graph, as a JSON string or as an object. The root is the graph: its
 * children are the top nodes.
 *
 * - A node keeps `x`, `y`, `width` and `height`. A node with no `x` and no `y` is `unplaced`
 *   at `{ x: 0, y: 0 }`. The first label goes in `data.label` (the default is `''`). ELK has no
 *   node type, so the nodes have no `type`.
 * - A nested child gets `parentId`. Its position stays relative to its parent, as in ELK.
 * - The edges come from the `edges` of each node. A port id in `sources` or `targets` becomes
 *   the node of the port and a handle: the port `a:out` of node `a` is the handle `out`, and
 *   another port id is the handle as it is. An edge with more than one source or target becomes
 *   one edge for each pair, with the ids `<id>-0`, `<id>-1` and so on.
 * - `elk.direction` of the root gives the direction (`RIGHT` is `LR`, `DOWN` is `TB`).
 *
 * @throws {@link ParseError} for bad JSON (with its line and column) or a bad shape (with
 *   `path`).
 * @throws {@link ImportLimitError} when the text is above `maxBytes` or the nodes are above
 *   `maxNodes`.
 */
export function importElkJson(input: string | ElkNode, options?: ImportOptions): ImportResult {
  const { maxBytes, maxNodes } = limitsOf(options)
  const root = recordAt(readJson(input, maxBytes), 'the root')
  const nodes: ImportedNode[] = []
  const portOwner = new Map<string, string>()
  const rawEdges: RawEdge[] = []

  const readEdges = (owner: JsonRecord, path: string): void => {
    arrayAt(owner.edges, `${path}edges`).forEach((value, index) => {
      const edgePath = `${path}edges[${index}]`
      rawEdges.push({ edge: recordAt(value, edgePath), path: edgePath })
    })
  }

  const readPorts = (record: JsonRecord, path: string, nodeId: string): void => {
    arrayAt(record.ports, `${path}.ports`).forEach((port, index) => {
      const portPath = `${path}.ports[${index}]`
      portOwner.set(stringAt(recordAt(port, portPath).id, `${portPath}.id`), nodeId)
    })
  }

  const walk = (children: unknown, parentId: string | undefined, path: string): void => {
    arrayAt(children, path).forEach((value, index) => {
      const nodePath = `${path}[${index}]`
      const record = recordAt(value, nodePath)
      const node = readNode(record, nodePath, parentId)
      nodes.push(node)
      checkNodes(nodes.length, maxNodes)
      readPorts(record, nodePath, node.id)
      readEdges(record, `${nodePath}.`)
      walk(record.children, node.id, `${nodePath}.children`)
    })
  }
  readEdges(root, '')
  walk(root.children, undefined, 'children')

  const ids = new Set(nodes.map(node => node.id))
  const endpoint = (id: string, port: string | undefined): Endpoint => {
    if (port !== undefined) return { node: id, handle: handleOf(port, id) }
    const owner = ids.has(id) ? undefined : portOwner.get(id)
    return owner === undefined ? { node: id } : { node: owner, handle: handleOf(id, owner) }
  }
  const edges = rawEdges.flatMap(raw => pairsOf(readEdge(raw, endpoint)))
  return result(nodes, edges, directionOf(root.layoutOptions))
}

/** The root of the graph, with no nodes. */
const rootOf = (options: ElkExportOptions | undefined): ElkNode => ({
  id: options?.rootId ?? 'root',
  ...(options?.layoutOptions ? { layoutOptions: { ...options.layoutOptions } } : {}),
  children: [],
})

/** A node of the graph, with no children, ports or edges. */
function elkNodeOf(node: ImportedNode): ElkNode {
  const width = node.width ?? node.measured?.width
  const height = node.height ?? node.measured?.height
  const label = node.data.label
  return {
    id: node.id,
    x: node.position.x,
    y: node.position.y,
    ...defined({ width, height }),
    ...(typeof label === 'string' && label !== '' ? { labels: [{ text: label }] } : {}),
  }
}

/** The ids of the parents of each node, for the parents that are in the list. */
class Parents {
  readonly #byId: ReadonlyMap<string, ImportedNode>

  constructor(nodes: readonly ImportedNode[]) {
    this.#byId = new Map(nodes.map(node => [node.id, node]))
  }

  of(id: string): string | undefined {
    const parentId = this.#byId.get(id)?.parentId
    return parentId !== undefined && this.#byId.has(parentId) ? parentId : undefined
  }

  /** The parents of a node, from the nearest one up. A cycle stops at its start. */
  allOf(id: string): string[] {
    const out: string[] = []
    const seen = new Set<string>([id])
    for (let parent = this.of(id); parent !== undefined; parent = this.of(parent)) {
      if (seen.has(parent)) break
      seen.add(parent)
      out.push(parent)
    }
    return out
  }

  /** The nearest node that is a parent of the two nodes. */
  commonOf(a: string, b: string): string | undefined {
    const parents = new Set(this.allOf(a))
    return this.allOf(b).find(id => parents.has(id))
  }
}

/** The id of an edge end: the node, or a port of the node. A new port goes in `owner`. */
function portId(
  owner: ElkNode | undefined,
  nodeId: string,
  handle: string | null | undefined,
): string {
  if (handle === undefined || handle === null) return nodeId
  const id = `${nodeId}:${handle}`
  if (owner && !owner.ports?.some(port => port.id === id)) (owner.ports ??= []).push({ id })
  return id
}

/**
 * Exports nodes and edges as an ELK JSON graph. You can give it to elkjs (`elk.layout(graph)`)
 * or write it with `JSON.stringify`.
 *
 * - A child goes in the `children` of its parent, with its position relative to the parent.
 * - `width` and `height` (then `measured`) give the size. A node with no size has no size in
 *   the graph.
 * - `data.label` becomes the first label, when it is not empty.
 * - A handle becomes a port with the id `<node>:<handle>`.
 * - Each edge goes in the `edges` of the lowest common parent of its two nodes, as ELK expects.
 *
 * `importElkJson(exportElkJson(nodes, edges))` gives the same nodes, parents, edges, positions
 * and sizes.
 */
export function exportElkJson(
  nodes: readonly ImportedNode[],
  edges: readonly ImportedEdge[],
  options?: ElkExportOptions,
): ElkNode {
  const root = rootOf(options)
  const parents = new Parents(nodes)
  const elk = new Map<string, ElkNode>()
  /** The node of an id. The root for no id, and for a parent that comes later (a cycle). */
  const containerOf = (id: string | undefined): ElkNode =>
    (id === undefined ? undefined : elk.get(id)) ?? root

  for (const node of parentsFirst(nodes)) {
    const out = elkNodeOf(node)
    elk.set(node.id, out)
    const container = containerOf(parents.of(node.id))
    ;(container.children ??= []).push(out)
  }
  for (const edge of edges) {
    const container = containerOf(parents.commonOf(edge.source, edge.target))
    const label = edge.data?.label
    ;(container.edges ??= []).push({
      id: edge.id,
      sources: [portId(elk.get(edge.source), edge.source, edge.sourceHandle)],
      targets: [portId(elk.get(edge.target), edge.target, edge.targetHandle)],
      ...(typeof label === 'string' ? { labels: [{ text: label }] } : {}),
    })
  }
  return root
}
