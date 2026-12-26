# @spline-ts/io

## 1.2.0

### Patch Changes

- d117ad7: Fixes of the importers and of `exportSvg`: `importDot` and `importMermaid` no longer take a long time
  for thousands of edges between the same two nodes. `importMermaid` keeps the type of a state (`<<fork>>`,
  `<<join>>` or `<<choice>>`) that the text declares after its first transition. `exportSvg` refuses the
  SVG of a node when it has an animation of an `href`.
- Updated dependencies [493102d]
  - @spline-ts/core@1.2.0

## 1.1.0

### Patch Changes

- 6e680f4: The homepage and the docs links are now on https://ember-workbench.dev/.
- Updated dependencies [6e680f4]
  - @spline-ts/core@1.1.0

## 1.0.0

### Major Changes

- 3cb70fd: Spline 1.0. The API of each package is stable. A change that breaks the API needs a new major
  version.

### Minor Changes

- 1ca9808: The importers and the exporters (FR-9). `importMermaid` reads Mermaid flowcharts and state
  diagrams with pele. `importDot` reads Graphviz DOT with `@ts-graphviz/ast`. `importJsonCanvas`
  and `importElkJson` read JSON Canvas 1.0 and ELK JSON. Each importer returns nodes and edges in
  the shape of `@spline-ts/core`. A node with no position in the file gets `unplaced: true`. A
  syntax error throws `ParseError` with its line and column. The importers limit the input size
  (1 MB) and the node count (10,000), and they never run code from a file. `exportSvg` writes a
  standalone SVG with no script, no event attribute and no `foreignObject`. `exportPng` draws that
  SVG on a canvas and returns a PNG `Blob`. `exportJsonCanvas` and `exportElkJson` write the two
  JSON formats. A round trip keeps the nodes, the edges, the positions and the sizes.

### Patch Changes

- be0bc0e: The build of a package that depends on `@spline-ts/core` no longer forces a new build of core. Two
  of these builds ran at the same time and wrote the declarations of core together, so a build could
  fail at random.
- Updated dependencies [6e02816]
- Updated dependencies [f275324]
- Updated dependencies [7cfd24b]
- Updated dependencies [5817ed4]
- Updated dependencies [3cb70fd]
  - @spline-ts/core@1.0.0

## 0.1.0

### Patch Changes

- Updated dependencies [60e5762]
- Updated dependencies [5d46f49]
  - @spline-ts/core@0.1.0
