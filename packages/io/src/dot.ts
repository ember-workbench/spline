import {
  DotSyntaxError,
  parse,
  type AttributeASTNode,
  type AttributeListASTNode,
  type ClusterStatementASTNode,
  type CommentASTNode,
  type EdgeASTNode,
  type EdgeTargetASTNode,
  type GraphASTNode,
  type NodeRefASTNode,
  type SubgraphASTNode,
} from '@ts-graphviz/ast'
import { ParseError } from './errors'
import {
  checkBytes,
  checkNodes,
  defined,
  edgeIds,
  limitsOf,
  parentsFirst,
  result,
  unplacedNode,
} from './shared'
import type { Direction, ImportOptions, ImportResult, ImportedEdge, ImportedNode } from './types'

/** Graphviz measures `width` and `height` in inches, and `pos` in points. */
const POINTS_PER_INCH = 72
/** The default size of a Graphviz node: 0.75 by 0.5 inches. */
const DEFAULT_WIDTH = 0.75 * POINTS_PER_INCH
const DEFAULT_HEIGHT = 0.5 * POINTS_PER_INCH

type Attributes = Record<string, string>

/** A node while the importer reads the graph. */
interface DotNode {
  node: ImportedNode
  attributes: Attributes
}

/** The node type for a Graphviz shape. The default shape of Graphviz is `ellipse`. */
function shapeType(shape: string | undefined): string {
  const name = shape?.toLowerCase() ?? 'ellipse'
  switch (name) {
    case 'ellipse':
    case 'oval':
      return 'ellipse'
    case 'box':
    case 'rect':
    case 'rectangle':
    case 'square':
      return 'rect'
    default:
      return name
  }
}

function directionOf(rankdir: string | undefined): Direction | undefined {
  switch (rankdir?.toUpperCase()) {
    case 'TB':
      return 'TB'
    case 'BT':
      return 'BT'
    case 'LR':
      return 'LR'
    case 'RL':
      return 'RL'
    default:
      return undefined
  }
}

function attributesOf(children: (AttributeASTNode | CommentASTNode)[]): Attributes {
  const out: Attributes = {}
  for (const child of children) {
    if (child.type === 'Attribute') out[child.key.value] = child.value.value
  }
  return out
}

/** A number from an attribute, or `undefined` when the value is not a finite number. */
function numberOf(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

/** The `x,y` of a `pos` attribute (`"100,50"` or `"100,50!"`). */
function posOf(value: string | undefined): { x: number; y: number } | undefined {
  const match = value === undefined ? null : /^\s*([^,\s]+)\s*,\s*([^,\s!]+)\s*!?\s*$/.exec(value)
  if (!match) return undefined
  const x = numberOf(match[1])
  const y = numberOf(match[2])
  return x === undefined || y === undefined ? undefined : { x, y }
}

/** The field `key` of a value that can be anything. */
function fieldOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined
}

/** The line and the column of a parser error, when the error has them. */
function locationOf(error: Error): { line: number; column: number } {
  const start = fieldOf(fieldOf(error.cause, 'location'), 'start')
  const line = fieldOf(start, 'line')
  const column = fieldOf(start, 'column')
  if (typeof line === 'number' && typeof column === 'number') return { line, column }
  const match = /line (\d+), column (\d+)/.exec(error.message)
  return match ? { line: Number(match[1]), column: Number(match[2]) } : { line: 1, column: 1 }
}

/** The graph of a DOT text. A syntax error becomes a `ParseError`. */
function parseGraph(text: string, maxBytes: number): GraphASTNode {
  let ast
  try {
    ast = parse(text, { maxInputSize: maxBytes })
  } catch (error) {
    if (!(error instanceof DotSyntaxError)) throw error
    const { line, column } = locationOf(error)
    throw new ParseError(error.message, line, column, { cause: error })
  }
  const graph = ast.children.find(child => child.type === 'Graph')
  if (!graph) throw new ParseError('The DOT text has no graph.', 1, 1)
  return graph
}

/** What the statements of a graph or a subgraph share. */
interface Scope {
  /** The attributes of a new node (`node [shape=box]`). */
  defaults: Attributes
  /** The cluster around the statements. */
  parentId: string | undefined
  /** True for the statements of the graph itself. */
  root: boolean
  setLabel: (label: string) => void
}

const noLabel = (): void => undefined

const endpoints = (target: EdgeTargetASTNode): NodeRefASTNode[] =>
  target.type === 'NodeRef' ? [target] : target.children

/** The handle of an edge end: its port, or else its compass point. */
const handleOf = (ref: NodeRefASTNode): string | undefined => ref.port?.value ?? ref.compass?.value

/** Reads the statements of a graph into nodes and edges. */
class GraphReader {
  readonly nodes = new Map<string, DotNode>()
  readonly order: ImportedNode[] = []
  readonly edges: ImportedEdge[] = []
  direction: Direction | undefined
  readonly #nextId = edgeIds()
  readonly #maxNodes: number

  constructor(maxNodes: number) {
    this.#maxNodes = maxNodes
  }

  /** Reads the statements. The defaults of the scope do not go out of it. */
  walk(statements: ClusterStatementASTNode[], outer: Scope): void {
    const scope: Scope = { ...outer, defaults: { ...outer.defaults } }
    for (const statement of statements) {
      if (statement.type === 'Subgraph') {
        this.walk(statement.children, this.#subgraphScope(statement, scope))
      } else {
        this.#read(statement, scope)
      }
    }
  }

  #read(statement: Exclude<ClusterStatementASTNode, SubgraphASTNode>, scope: Scope): void {
    switch (statement.type) {
      case 'Attribute':
        this.#graphAttribute(statement.key.value, statement.value.value, scope)
        break
      case 'AttributeList':
        this.#attributeList(statement, scope)
        break
      case 'Node': {
        const entry = this.#ensure(statement.id.value, scope.defaults, scope.parentId)
        Object.assign(entry.attributes, attributesOf(statement.children))
        break
      }
      case 'Edge':
        this.#edge(statement, scope)
        break
      default:
        break
    }
  }

  /** The node with the id. A new one gets the defaults and the parent. */
  #ensure(id: string, defaults: Attributes, parentId: string | undefined): DotNode {
    const known = this.nodes.get(id)
    if (known) return known
    const entry: DotNode = {
      node: unplacedNode(id, undefined, id, parentId),
      attributes: { ...defaults },
    }
    this.nodes.set(id, entry)
    this.order.push(entry.node)
    checkNodes(this.order.length, this.#maxNodes)
    return entry
  }

  #graphAttribute(key: string, value: string, scope: Scope): void {
    if (key === 'label') scope.setLabel(value)
    if (scope.root && key === 'rankdir') this.direction = directionOf(value) ?? this.direction
  }

  #attributeList(statement: AttributeListASTNode, scope: Scope): void {
    const attributes = attributesOf(statement.children)
    if (statement.kind === 'Node') Object.assign(scope.defaults, attributes)
    if (statement.kind === 'Graph') {
      for (const [key, value] of Object.entries(attributes)) this.#graphAttribute(key, value, scope)
    }
  }

  /** Reads `a -> { b c } -> d`: an edge from each node of a group to each node of the next one. */
  #edge(statement: EdgeASTNode, scope: Scope): void {
    const { label } = attributesOf(statement.children)
    const groups = statement.targets.map(endpoints)
    for (const ref of groups.flat()) this.#ensure(ref.id.value, scope.defaults, scope.parentId)
    for (let index = 1; index < groups.length; index++) {
      for (const from of groups[index - 1]!) {
        for (const to of groups[index]!) this.edges.push(this.#edgeOf(from, to, label))
      }
    }
  }

  #edgeOf(from: NodeRefASTNode, to: NodeRefASTNode, label: string | undefined): ImportedEdge {
    return {
      id: this.#nextId(from.id.value, to.id.value),
      source: from.id.value,
      target: to.id.value,
      ...defined({ sourceHandle: handleOf(from), targetHandle: handleOf(to) }),
      ...(label ? { data: { label } } : {}),
    }
  }

  /** The scope of a subgraph. A cluster becomes a group node, and the parent of its nodes. */
  #subgraphScope(statement: SubgraphASTNode, scope: Scope): Scope {
    const id = statement.id?.value
    const { defaults, parentId } = scope
    if (!id?.startsWith('cluster')) return { defaults, parentId, root: false, setLabel: noLabel }
    const group = this.#ensure(id, {}, parentId)
    group.node.type = 'group'
    const setLabel = (label: string): void => {
      group.attributes.label = label
    }
    return { defaults, parentId: id, root: false, setLabel }
  }
}

/** Puts the attributes of a node in its fields. */
function finishNode({ node, attributes }: DotNode): void {
  const { label } = attributes
  node.data.label = label === undefined || label === '\\N' ? node.id : label
  if (node.type !== 'group') node.type = shapeType(attributes.shape)
  const width = numberOf(attributes.width)
  const height = numberOf(attributes.height)
  if (width !== undefined) node.width = width * POINTS_PER_INCH
  if (height !== undefined) node.height = height * POINTS_PER_INCH
  placeNode(node, posOf(attributes.pos))
}

/** Places a node from its `pos`: the centre, with y up. */
function placeNode(node: ImportedNode, pos: { x: number; y: number } | undefined): void {
  if (!pos) return
  node.position = {
    x: pos.x - (node.width ?? DEFAULT_WIDTH) / 2,
    y: 0 - pos.y - (node.height ?? DEFAULT_HEIGHT) / 2,
  }
  delete node.unplaced
}

/**
 * Imports a Graphviz DOT text (`graph`, `digraph`, `strict`). The parser is `@ts-graphviz/ast`
 * (MIT). It reads the text and never runs code from it.
 *
 * - Node statements and edge statements (with chains `a -> b -> c` and groups `a -> { b c }`)
 *   make the nodes and the edges. A node that only an edge names is a node too.
 * - `label` goes in `data.label` (the default is the node id). `shape` gives the node type:
 *   `box`, `rect`, `rectangle` and `square` are `rect`, the default is `ellipse`, and the other
 *   shapes keep their name. `node [shape=box]` sets the default of its scope.
 * - `width` and `height` are in inches (72 pixels for each inch). `pos` is the centre of the
 *   node in points, with y up: the importer changes it to the top-left corner, with y down. A
 *   node with no `pos` is `unplaced` at `{ x: 0, y: 0 }`.
 * - A port (`a:out`) becomes the handle of the edge.
 * - A subgraph whose name starts with `cluster` becomes a `group` node, and its nodes get
 *   `parentId`. A node belongs to the first cluster that names it. Other subgraphs only scope
 *   the defaults.
 * - `rankdir` gives the direction (the default is `TB`).
 *
 * @throws {@link ParseError} for a syntax error, with its line and column.
 * @throws {@link ImportLimitError} when the text is above `maxBytes` or the nodes are above
 *   `maxNodes`.
 */
export function importDot(text: string, options?: ImportOptions): ImportResult {
  const { maxBytes, maxNodes } = limitsOf(options)
  checkBytes(text, maxBytes)
  const graph = parseGraph(text, maxBytes)
  const reader = new GraphReader(maxNodes)
  reader.walk(graph.children, { defaults: {}, parentId: undefined, root: true, setLabel: noLabel })
  for (const entry of reader.nodes.values()) finishNode(entry)
  return result(parentsFirst(reader.order), reader.edges, reader.direction ?? 'TB')
}
