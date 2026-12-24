# @spline-ts/io

Import and export for Spline: Mermaid, DOT, JSON Canvas and ELK JSON in, SVG, PNG, JSON Canvas and ELK JSON out.

Part of [Spline](https://ember-workbench.dev/spline/), an Ember Workbench tool. The plan is in
[docs/prd/2026-12-06-spline-plan](../../docs/prd/2026-12-06-spline-plan/index.html) (FR-9,
WI-14).

## Install

```bash
pnpm add @spline-ts/io
```

## The result of an importer

Each importer returns an `ImportResult`:

```ts
interface ImportResult {
  nodes: ImportedNode[] // NodeBase of @spline-ts/core: { id, type?, position, data, width?, height?, parentId? }
  edges: ImportedEdge[] // EdgeBase of @spline-ts/core: { id, source, target, sourceHandle?, targetHandle?, data? }
  direction?: 'TB' | 'BT' | 'LR' | 'RL'
  needsLayout: boolean
}
```

- `data.label` is plain text. Spline renders it as text, not as HTML.
- A group node comes before its children. A child has `parentId`, and its position is relative
  to its parent.
- When the file has no position for a node, the node has the position `{ x: 0, y: 0 }` and
  `unplaced: true`. Then `needsLayout` is `true`. Give the nodes to `layout()` of
  `@spline-ts/layout` before you show them. Use `direction` for the layout.

## Import

```ts
import { importMermaid, importDot, importJsonCanvas, importElkJson } from '@spline-ts/io'

importMermaid('flowchart LR\n  A[Start] --> B{OK?}')
// nodes: [{ id: 'A', type: 'rect', data: { label: 'Start' }, position: { x: 0, y: 0 }, unplaced: true },
//         { id: 'B', type: 'diamond', data: { label: 'OK?' }, position: { x: 0, y: 0 }, unplaced: true }]
// edges: [{ id: 'A-B', source: 'A', target: 'B' }], direction: 'LR', needsLayout: true
```

| Function                            | Input                                                           | Notes                                                                                                                                                                                                                                                                                                         |
| ----------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `importMermaid(text, options?)`     | Mermaid `flowchart`, `graph`, `stateDiagram`, `stateDiagram-v2` | Flowchart shapes give the node type: `[]` `rect`, `()` `round`, `{}` `diamond`, `(())` `circle`, `([])` `stadium`, `[()]` `cylinder`, `{{}}` `hexagon`. A subgraph is a `group` node. A state is `state`, `[*]` is `start` or `end`, and a composite state is a `group` node. Edge labels go in `data.label`. |
| `importDot(text, options?)`         | Graphviz `graph`, `digraph`                                     | `label`, `shape`, `pos` (points, y up), `width` and `height` (inches). A port is a handle. `subgraph cluster_*` is a `group` node. `rankdir` is the direction.                                                                                                                                                |
| `importJsonCanvas(input, options?)` | JSON Canvas 1.0, a string or an object                          | The node types `text`, `file`, `link` and `group` stay. `fromSide` and `toSide` are the handles. `color` goes in `data`.                                                                                                                                                                                      |
| `importElkJson(input, options?)`    | ELK JSON, a string or an object                                 | Nested `children` get `parentId`. A port is a handle (`a:out` of node `a` is `out`). `elk.direction` is the direction.                                                                                                                                                                                        |

### Errors and limits

- A syntax error throws `ParseError`. It has `line`, `column` (both start at 1) and `message`.
  For a JSON input with a bad shape, `path` tells the bad value (for example `nodes[3].id`).
- An input above a limit throws `ImportLimitError` (`limit`, `max`, `actual`). The options are
  `maxBytes` (default 1 MB) and `maxNodes` (default 10,000).
- The importers read the text. They never run code from it.

```ts
try {
  importMermaid(text, { maxBytes: 256 * 1024, maxNodes: 2000 })
} catch (error) {
  if (error instanceof ParseError) showError(error.line, error.column, error.message)
}
```

## Export

```ts
import { exportSvg, exportPng, exportJsonCanvas, exportElkJson } from '@spline-ts/io'

const svg = exportSvg(nodes, edges, { direction: 'LR', title: 'Order flow' })
const png = await exportPng(svg, { scale: 2 }) // a Blob, in a browser
const canvas = JSON.stringify(exportJsonCanvas(nodes, edges))
const graph = exportElkJson(nodes, edges, { layoutOptions: { 'elk.direction': 'RIGHT' } })
```

- `exportSvg(nodes, edges, options?)` returns a standalone SVG string. The default node is a
  rounded rect with its label. `nodeSvg: node => string | undefined` gives the SVG of a node;
  the function must return pure SVG and escape its text. The edges use `getBezierPath` of
  `@spline-ts/core` (`edgePath: 'straight'` or `'smoothstep'` for the other helpers). The SVG
  has no `<script>`, no `on*` attribute and no `<foreignObject>`. All text that `exportSvg`
  writes is escaped. `exportSvg` refuses a `nodeSvg` result with a script, a
  `<foreignObject>`, an `on*` attribute, a `javascript:` URL, an `href` to another document or an
  animation of an `href`.
- `exportPng(svg, { scale?, background? })` draws the SVG on a canvas through an `Image`, and
  returns a `Promise<Blob>` of a PNG. It needs a browser. `svgSize(svg)` gives the size that it
  uses.
- `exportJsonCanvas(nodes, edges)` writes absolute, integer positions. A node that is not a
  JSON Canvas type becomes a `text` node.
- `exportElkJson(nodes, edges, options?)` nests the children, writes a handle as the port
  `<node>:<handle>`, and puts each edge in the lowest common parent of its two nodes.

Round trips: `importJsonCanvas(exportJsonCanvas(n, e))` and `importElkJson(exportElkJson(n, e))`
give the same nodes, edges, positions and sizes. Property tests (fast-check) check this. JSON
Canvas has no parents, so its round trip applies to a flow with no `parentId`.

## The Mermaid parser (FW-8)

The plan names pele for Mermaid. WI-14 checked pele 1.13.0 (MIT, no dependencies):

- `pele/core` with `pele/diagrams/flowchart` and `pele/diagrams/state` parses the two diagram
  types without a DOM, in Node and in the browser.
- Its errors (`PeleError`) have a line and a column, so `ParseError` gets them.
- The flowchart model has the shapes, the edge labels, the chains, `&` and the subgraphs. The
  state model has `[*]`, the composite states and the `direction` statement.
- It has no `eval` and no `new Function`.

So this package uses pele. A Spline parser is not necessary.

## Dependencies

- `pele` 1.13.0 (MIT): the Mermaid parser.
- `@ts-graphviz/ast` 3.0.11 (MIT): the DOT parser.
