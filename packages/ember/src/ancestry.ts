/** Gives the parent of a node, or undefined for a node with no parent. */
type ParentOf = (id: string) => string | undefined

/**
 * The nearest parent (or parent of a parent) of `id` that is in `ids`, or undefined. The seen ids
 * stop a cycle of parents.
 */
export function ancestorIn(
  id: string,
  ids: ReadonlySet<string>,
  parentOf: ParentOf,
): string | undefined {
  const seen = new Set([id])
  for (let parent = parentOf(id); parent && !seen.has(parent); parent = parentOf(parent)) {
    if (ids.has(parent)) return parent
    seen.add(parent)
  }
  return undefined
}

/**
 * The ids with no parent in the list, at any depth. A child moves with its parent, so a move of
 * the two must change the position of the parent only.
 */
export function outermost(ids: readonly string[], parentOf: ParentOf): string[] {
  const all = new Set(ids)
  return ids.filter(id => ancestorIn(id, all, parentOf) === undefined)
}
