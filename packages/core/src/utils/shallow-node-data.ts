// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/utils/shallow-node-data.ts @ 1.0.1.
import { type NodeBase } from '../types'

type NodeData = Pick<NodeBase, 'id' | 'type' | 'data'>

const isSameNodeData = (a: NodeData, b: NodeData) =>
  a.id === b.id && a.type === b.type && Object.is(a.data, b.data)

export function shallowNodeData(a: NodeData | NodeData[] | null, b: NodeData | NodeData[] | null) {
  if (a === null || b === null) {
    return false
  }

  const _a = Array.isArray(a) ? a : [a]
  const _b = Array.isArray(b) ? b : [b]

  if (_a.length !== _b.length) {
    return false
  }

  return _a.every((node, i) => isSameNodeData(node, _b[i]))
}
