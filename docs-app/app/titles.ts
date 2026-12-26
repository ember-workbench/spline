/** Words the sidebar spells in capitals. */
const ACRONYMS: Record<string, string> = {
  crdt: 'CRDT',
  io: 'I/O',
  webgl: 'WebGL',
}

/** Names with a spelling of their own. */
const NAMES: Record<string, string> = {
  'co-edit': 'Co-Edit',
  minimap: 'MiniMap',
  'node-resizer': 'NodeResizer',
  'node-toolbar': 'NodeToolbar',
}

/**
 * A page or section's name in the sidebar, in sentence case (BRAND.md, section 12): `store-feed` →
 * "Store feed", `crdt-engines` → "CRDT engines". A section's `index` page is its "Overview".
 */
export function title(name: string): string {
  const bare = name.replace(/\.(g[jt]s\.)?md$/, '')
  if (bare === 'index') return 'Overview'
  if (NAMES[bare]) return NAMES[bare]
  return bare
    .split('-')
    .filter(Boolean)
    .map((word, i) => ACRONYMS[word] ?? (i ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ')
}
