import { PeleError, parse, register } from 'pele/core'
import flowchart from 'pele/diagrams/flowchart'
import state from 'pele/diagrams/state'
import type { FlowchartModel, StateModel } from 'pele'
import { ImportLimitError, ParseError } from './errors'
import {
  checkBytes,
  checkNodes,
  edgeIds,
  labelledEdge,
  limitsOf,
  parentsFirst,
  result,
  unplacedNode,
} from './shared'
import type { Direction, ImportOptions, ImportResult, ImportedEdge, ImportedNode } from './types'

let registered = false

/** Registers the two diagram types of pele that Spline reads, on the first call. */
function ensureRegistered(): void {
  if (registered) return
  register(flowchart, state)
  registered = true
}

/** The Mermaid direction as a Spline direction. `TD` is `TB`. */
function directionOf(value: string | undefined): Direction | undefined {
  switch (value?.toUpperCase()) {
    case 'TD':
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

/**
 * The node type for a pele flowchart shape. `A` and `A[text]` are `rect`. The other shapes keep
 * the pele name: `round`, `diamond`, `circle`, `stadium`, `cylinder`, `hexagon`, `subroutine`,
 * `doublecircle`, `odd`, `lean_right`, `lean_left`, `trapezoid`, `inv_trapezoid` and others.
 */
function flowType(shape: string | undefined): string {
  return shape === undefined || shape === 'square' ? 'rect' : shape
}

/**
 * The subgraph of each node. pele lists an inner subgraph before the outer one, so the first
 * subgraph that lists a node is the innermost one.
 */
function parentsOf(subgraphs: FlowchartModel['subgraphs']): Map<string, string> {
  const parentOf = new Map<string, string>()
  for (const group of subgraphs) {
    for (const member of group.nodes) {
      if (member !== group.id && !parentOf.has(member)) parentOf.set(member, group.id)
    }
  }
  return parentOf
}

function fromFlowchart(model: FlowchartModel, maxNodes: number): ImportResult {
  const groupIds = new Set(model.subgraphs.map(group => group.id))
  checkNodes(groupIds.size + model.nodes.size, maxNodes)
  const parentOf = parentsOf(model.subgraphs)
  const nodes: ImportedNode[] = []
  for (const group of model.subgraphs) {
    nodes.push(unplacedNode(group.id, 'group', group.title || group.id, parentOf.get(group.id)))
  }
  for (const node of model.nodes.values()) {
    if (groupIds.has(node.id)) continue
    nodes.push(
      unplacedNode(node.id, flowType(node.type), node.text ?? node.id, parentOf.get(node.id)),
    )
  }
  const nextId = edgeIds()
  const edges = model.edges.map(edge =>
    labelledEdge(nextId(edge.start, edge.end), edge.start, edge.end, edge.text),
  )
  return result(parentsFirst(nodes), edges, directionOf(model.direction))
}

type Statement = StateModel['rootDoc'][number]
type StateStatement = Extract<Statement, { stmt: 'state' }>
type RelationStatement = Extract<Statement, { stmt: 'relation' }>

/** The node type of a state: `start` and `end` for `[*]`, `group` for a composite state. */
function stateType(stmt: StateStatement): string {
  if (stmt.start === true) return 'start'
  if (stmt.start === false) return 'end'
  if (stmt.doc !== undefined) return 'group'
  switch (stmt.type) {
    case 'fork':
    case 'join':
    case 'choice':
      return stmt.type
    default:
      return 'state'
  }
}

function stateLabel(stmt: StateStatement): string | undefined {
  const description = Array.isArray(stmt.description)
    ? stmt.description.join('\n')
    : stmt.description
  return description ? description : undefined
}

function fromState(model: StateModel, maxNodes: number): ImportResult {
  const byId = new Map<string, ImportedNode>()
  const nodes: ImportedNode[] = []
  const edges: ImportedEdge[] = []
  const nextId = edgeIds()
  let direction = directionOf(model.direction)

  const add = (stmt: StateStatement, parentId: string | undefined): void => {
    const type = stateType(stmt)
    const label = stateLabel(stmt)
    const known = byId.get(stmt.id)
    if (known) {
      // The first transition of a state can come before the statement that gives its type.
      if (type === 'group' || (type !== 'state' && known.type === 'state')) known.type = type
      if (label !== undefined) known.data.label = label
      return
    }
    const node = unplacedNode(
      stmt.id,
      type,
      label ?? (type === 'start' || type === 'end' ? '' : stmt.id),
      parentId,
    )
    byId.set(stmt.id, node)
    nodes.push(node)
    checkNodes(nodes.length, maxNodes)
  }

  const relate = (stmt: RelationStatement, parentId: string | undefined): void => {
    const { state1, state2 } = stmt
    add(state1, parentId)
    add(state2, parentId)
    edges.push(labelledEdge(nextId(state1.id, state2.id), state1.id, state2.id, stmt.description))
  }

  /** Reads a statement that is not a state. */
  const read = (stmt: Exclude<Statement, StateStatement>, parentId: string | undefined): void => {
    if (typeof stmt === 'string') return
    if (stmt.stmt === 'relation') relate(stmt, parentId)
    // Only the direction of the diagram counts, not the one of a composite state.
    if (stmt.stmt === 'dir' && parentId === undefined) {
      direction = directionOf(stmt.value) ?? direction
    }
  }

  const walk = (doc: Statement[], parentId: string | undefined): void => {
    for (const stmt of doc) {
      if (typeof stmt === 'string' || stmt.stmt !== 'state') {
        read(stmt, parentId)
        continue
      }
      add(stmt, parentId)
      if (stmt.doc) walk(stmt.doc, stmt.id)
    }
  }
  walk(model.rootDoc, undefined)
  return result(parentsFirst(nodes), edges, direction)
}

/**
 * Imports a Mermaid flowchart (`flowchart` or `graph`) or a state diagram (`stateDiagram` or
 * `stateDiagram-v2`). The parser is pele (MIT). It reads the text and never runs code from it.
 *
 * - A flowchart node gets the type of its shape: `A[x]` is `rect`, `A(x)` is `round`,
 *   `A{x}` is `diamond`, `A((x))` is `circle`. A subgraph becomes a `group` node, and its
 *   nodes get `parentId`.
 * - A state gets the type `state`. `[*]` becomes a `start` or an `end` node. A composite state
 *   becomes a `group` node, and its states get `parentId`.
 * - An edge has the id `source-target`, and its label goes in `data.label`.
 * - Mermaid has no positions, so each node is `unplaced` at `{ x: 0, y: 0 }`. The result has
 *   the direction of the text (`TD` is `TB`) for the layout.
 *
 * @example
 * ```ts
 * importMermaid('flowchart LR\n  A[Start] --> B{OK?}')
 * // { nodes: [{ id: 'A', type: 'rect', data: { label: 'Start' }, … },
 * //           { id: 'B', type: 'diamond', data: { label: 'OK?' }, … }],
 * //   edges: [{ id: 'A-B', source: 'A', target: 'B' }], direction: 'LR', needsLayout: true }
 * ```
 * @throws {@link ParseError} for a syntax error, with its line and column, or for another
 *   diagram type.
 * @throws {@link ImportLimitError} when the text is above `maxBytes` or the nodes are above
 *   `maxNodes`.
 */
export function importMermaid(text: string, options?: ImportOptions): ImportResult {
  const { maxBytes, maxNodes } = limitsOf(options)
  checkBytes(text, maxBytes)
  ensureRegistered()
  let model
  try {
    model = parse(text, { limit: maxBytes, maxEdges: Math.max(maxNodes * 10, 5000) })
  } catch (error) {
    if (error instanceof PeleError) {
      if (error.code === 'limit') throw new ImportLimitError('nodes', maxNodes, maxNodes + 1)
      const message =
        error.code === 'unsupported-diagram'
          ? `${error.message} Spline imports only Mermaid flowcharts and state diagrams.`
          : error.message
      throw new ParseError(message, Math.max(1, error.line), Math.max(1, error.column), {
        cause: error,
      })
    }
    throw error
  }
  switch (model.type) {
    case 'flowchart':
      return fromFlowchart(model, maxNodes)
    case 'state':
      return fromState(model, maxNodes)
    default:
      throw new ParseError(
        `Spline imports only Mermaid flowcharts and state diagrams, not "${model.type}".`,
        1,
        1,
      )
  }
}
