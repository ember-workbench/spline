import type { NodeBase } from '@spline-ts/core'
import { ImportLimitError } from './errors'
import type { ImportOptions, ImportResult, ImportedEdge, ImportedNode } from './types'

/** The default of `maxBytes`: 1 MB. */
export const DEFAULT_MAX_BYTES = 1024 * 1024
/** The default of `maxNodes`. */
export const DEFAULT_MAX_NODES = 10_000

/** The limits, with the defaults. */
export function limitsOf(options: ImportOptions | undefined): {
  maxBytes: number
  maxNodes: number
} {
  return {
    maxBytes: options?.maxBytes ?? DEFAULT_MAX_BYTES,
    maxNodes: options?.maxNodes ?? DEFAULT_MAX_NODES,
  }
}

/** Throws `ImportLimitError` when `text` has more UTF-8 bytes than `maxBytes`. */
export function checkBytes(text: string, maxBytes: number): void {
  // A UTF-8 byte count is never more than 3 times the length.
  if (text.length * 3 <= maxBytes) return
  const bytes = new TextEncoder().encode(text).length
  if (bytes > maxBytes) throw new ImportLimitError('bytes', maxBytes, bytes)
}

/** Throws `ImportLimitError` when `count` is above `maxNodes`. */
export function checkNodes(count: number, maxNodes: number): void {
  if (count > maxNodes) throw new ImportLimitError('nodes', maxNodes, count)
}

/**
 * Makes the edge ids `source-target`. A second edge between the same nodes gets
 * `source-target-1`, then `-2`, and so on.
 */
export function edgeIds(): (source: string, target: string) => string {
  const used = new Set<string>()
  /** The next number to try for each pair, so many edges of one pair do not count from 1. */
  const next = new Map<string, number>()
  return (source, target) => {
    const base = `${source}-${target}`
    let id = base
    let index = next.get(base) ?? 1
    for (; used.has(id); index++) id = `${base}-${index}`
    next.set(base, index)
    used.add(id)
    return id
  }
}

/** The fields that have a value, in the same order. */
export function defined<Fields extends object>(fields: Fields): Partial<Fields> {
  const entries = Object.entries(fields).filter(([, value]) => value !== undefined)
  return Object.fromEntries(entries) as Partial<Fields>
}

/** A node with no position in the file. */
export function unplacedNode(
  id: string,
  type: string | undefined,
  label: string,
  parentId: string | undefined,
): ImportedNode {
  return {
    id,
    ...(type === undefined ? {} : { type }),
    position: { x: 0, y: 0 },
    data: { label },
    ...(parentId === undefined ? {} : { parentId }),
    unplaced: true,
  }
}

/** An edge, with `data.label` only when the label is not empty. */
export function labelledEdge(
  id: string,
  source: string,
  target: string,
  label: string | undefined,
): ImportedEdge {
  return { id, source, target, ...(label ? { data: { label } } : {}) }
}

/** The result, with `needsLayout`. */
export function result(
  nodes: ImportedNode[],
  edges: ImportedEdge[],
  direction: ImportResult['direction'],
): ImportResult {
  return {
    nodes,
    edges,
    ...(direction === undefined ? {} : { direction }),
    needsLayout: nodes.some(node => node.unplaced === true),
  }
}

/** Puts each node after its parent. The order of the other nodes does not change. */
export function parentsFirst<T extends NodeBase>(nodes: readonly T[]): T[] {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const done = new Set<string>()
  const out: T[] = []
  const visit = (node: T, path: Set<string>): void => {
    if (done.has(node.id) || path.has(node.id)) return
    path.add(node.id)
    const parent = node.parentId === undefined ? undefined : byId.get(node.parentId)
    if (parent) visit(parent, path)
    done.add(node.id)
    out.push(node)
  }
  for (const node of nodes) visit(node, new Set())
  return out
}

/** The 1-based line and column of an offset in `text`. */
export function lineColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, offset))
  const lines = before.split('\n')
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 }
}
