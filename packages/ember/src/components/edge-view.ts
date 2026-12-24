import {
  ConnectionMode,
  getEdgePosition,
  type EdgeBase,
  type EdgePosition,
  type NodeBase,
} from '@spline-ts/core'
import { componentOf } from './component-of.ts'
import BezierEdge from './edges/bezier-edge.gts'
import SmoothStepEdge from './edges/smooth-step-edge.gts'
import StepEdge from './edges/step-edge.gts'
import StraightEdge from './edges/straight-edge.gts'
import type { FlowState } from '../flow-state.ts'
import type { EdgeComponent, EdgeTypes } from '../types.ts'

/** The built-in edge types. An app type of the same name replaces one. */
export const BUILT_IN_EDGES: Record<string, EdgeComponent> = {
  default: BezierEdge,
  straight: StraightEdge,
  step: StepEdge,
  smoothstep: SmoothStepEdge,
}

/** What the edge layer renders for an edge: the group element and the edge component. */
export interface EdgeView<EdgeType extends EdgeBase> extends EdgePosition {
  edge: EdgeType
  className: string
  selected: boolean
  animated: boolean
  Component: EdgeComponent<EdgeType>
}

/**
 * The view of the edge `id`, for the edge layer: a path between a source handle and a target
 * handle. A helper: it reads the tags of the edge and of its two nodes, so Glimmer runs it again
 * when one of them changes. A node out of the view has the handles of a measured node of its type
 * (`FlowState.edgeNode`). Null until the edge has the handles of both nodes.
 */
export function edgeView<NodeType extends NodeBase, EdgeType extends EdgeBase>(
  flow: FlowState<NodeType, EdgeType>,
  id: string,
  edgeTypes: EdgeTypes<EdgeType> | undefined,
): EdgeView<EdgeType> | null {
  const edge = flow.edge(id)
  if (!edge) return null
  const sourceNode = flow.edgeNode(edge.source)
  const targetNode = flow.edgeNode(edge.target)
  if (!sourceNode || !targetNode || sourceNode.hidden || targetNode.hidden) return null
  const position = getEdgePosition({
    id,
    sourceNode,
    targetNode,
    // An end in a collapsed group goes to a handle of the group.
    sourceHandle: flow.collapsedGroupOf(edge.source) ? null : (edge.sourceHandle ?? null),
    targetHandle: flow.collapsedGroupOf(edge.target) ? null : (edge.targetHandle ?? null),
    connectionMode: ConnectionMode.Strict,
  })
  if (!position) return null
  const type = edge.type ?? 'default'
  const selected = edge.selected ?? false
  const animated = edge.animated ?? false
  const custom = 'class' in edge && typeof edge.class === 'string' ? ` ${edge.class}` : ''
  return {
    ...position,
    edge,
    selected,
    animated,
    className:
      `spline-edge spline-nopan spline-edge-${type}` +
      (selected ? ' selected' : '') +
      (animated ? ' animated' : '') +
      custom,
    Component: componentOf(edgeTypes, type) ?? componentOf(BUILT_IN_EDGES, type) ?? BezierEdge,
  }
}
