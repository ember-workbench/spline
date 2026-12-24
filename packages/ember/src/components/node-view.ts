import { htmlSafe, type SafeString } from '@ember/template'
import type { InternalNodeBase, NodeBase, Position } from '@spline-ts/core'
import { classIf, classOf } from './class-names.ts'
import { componentOf } from './component-of.ts'
import DefaultNode from './nodes/default-node.gts'
import InputNode from './nodes/input-node.gts'
import OutputNode from './nodes/output-node.gts'
import GroupNode from './nodes/group-node.gts'
import type { FlowState } from '../flow-state.ts'
import type { NodeComponent, NodeTypes } from '../types.ts'

/** The built-in node types. An app type of the same name replaces one. */
export const BUILT_IN_NODES: Record<string, NodeComponent> = {
  default: DefaultNode,
  input: InputNode,
  output: OutputNode,
  group: GroupNode,
}

/**
 * The measured size of a node, for `@width` and `@height`. The getters read the size tag of the
 * node, and Glimmer reads them only when the node component uses `@width` or `@height`. So a
 * measure does not render the other nodes again. A plain object with getters, and not a helper:
 * Glimmer makes an argument proxy for each call of a function helper.
 */
class NodeSize<NodeType extends NodeBase> {
  readonly #flow: FlowState<NodeType>
  readonly #id: string

  constructor(flow: FlowState<NodeType>, id: string) {
    this.#flow = flow
    this.#id = id
  }

  get width(): number | undefined {
    return this.#flow.nodeSize(this.#id)?.width
  }

  get height(): number | undefined {
    return this.#flow.nodeSize(this.#id)?.height
  }
}

/**
 * The engaged flag of a node, for its class and `@engaged`. As `NodeSize`, a getter: it reads the
 * engaged tag of the node, so a hover renders only the class and the interactive parts again.
 */
class NodeStatus<NodeType extends NodeBase> {
  readonly #flow: FlowState<NodeType>
  readonly #id: string

  constructor(flow: FlowState<NodeType>, id: string) {
    this.#flow = flow
    this.#id = id
  }

  get engaged(): boolean {
    return this.#flow.isEngaged(this.#id)
  }

  /** 0 for the node in the tab order (the roving tabindex, FR-13), -1 for the others. */
  get tabIndex(): number {
    return this.#flow.activeId === this.#id ? 0 : -1
  }
}

/** What the node layer renders for a node: the element and the node component. */
export interface NodeView<NodeType extends NodeBase> {
  node: NodeType
  type: string
  selected: boolean
  className: string
  style: SafeString
  Component: NodeComponent<NodeType>
  sourcePosition?: Position
  targetPosition?: Position
  size: NodeSize<NodeType>
  status: NodeStatus<NodeType>
  /** The accessible name: `ariaLabel` of the node, its label, or its id. */
  label: string
}

/** The accessible name of a node: `ariaLabel`, `data.label` (text or a number), or the id. */
function accessibleName(node: NodeBase): string {
  if (typeof node.ariaLabel === 'string' && node.ariaLabel) return node.ariaLabel
  const label = node.data?.['label']
  if (typeof label === 'string' && label) return label
  if (typeof label === 'number') return String(label)
  return node.id
}

/** A size in pixels for the style of a node, or nothing. */
const px = (name: string, value: number | undefined) =>
  value === undefined ? '' : `;${name}:${value}px`

/** The place and the size of a node. A gesture in progress (`live`) goes before the store. */
function styleOf<NodeType extends NodeBase>(
  { internals }: InternalNodeBase<NodeType>,
  live: ReturnType<FlowState['peekLive']>,
): string {
  const node = internals.userNode
  const { x, y } = live?.position ?? internals.positionAbsolute
  const { width = node.width ?? node.initialWidth, height = node.height ?? node.initialHeight } =
    live?.size ?? {}
  return (
    `transform:translate(${x}px,${y}px);z-index:${internals.z}` +
    px('width', width) +
    px('height', height)
  )
}

/**
 * The view of the node `id`, for the node layer. A helper: it reads only the tag of its node
 * (DEC-8), so Glimmer runs it again only when the node changes. It does not read the measured
 * size (see `NodeSize`).
 */
export function nodeView<NodeType extends NodeBase>(
  flow: FlowState<NodeType>,
  id: string,
  nodeTypes: NodeTypes<NodeType> | undefined,
): NodeView<NodeType> | null {
  const internal = flow.node(id)
  if (!internal) return null
  const node = internal.internals.userNode
  const type = node.type ?? 'default'
  const selected = node.selected ?? false
  return {
    node,
    type,
    selected,
    className:
      `spline-node spline-nopan spline-node-${type}` +
      classIf('selected', selected) +
      classOf(node),
    style: htmlSafe(styleOf(internal, flow.peekLive(id))),
    Component: componentOf(nodeTypes, type) ?? componentOf(BUILT_IN_NODES, type) ?? DefaultNode,
    sourcePosition: node.sourcePosition,
    targetPosition: node.targetPosition,
    size: new NodeSize(flow, id),
    status: new NodeStatus(flow, id),
    label: accessibleName(node),
  }
}
