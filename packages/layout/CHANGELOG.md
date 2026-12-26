# @spline-ts/layout

## 1.2.0

### Patch Changes

- e354ac5: The `force` engine no longer runs for ever for some graphs. It occurred when the new position of a
  node rounded down, so the node seemed to overlap the same neighbour after each move.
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

- 45e2720: Move each layout engine to its own subpath: `@spline-ts/layout/elk`, `/dag`, `/tree` and
  `/force`. Each subpath exports its engine object (`elk`, `dag`, `tree`, `force`) and imports only
  its own peer. `@spline-ts/layout/all` registers the four engines.

  The `engine` option of `layout()` now takes an engine object or a name. The import of a subpath
  registers the name of its engine. `registerEngine(name, engine)` registers an engine of the app.
  A name with no registered engine throws an error that names the subpath to import.

  The main entry now has no `import()` and no import of an engine. Before this change, a bundler
  added all four peers to an app that used one engine. The build failed when a peer was not
  installed. With terser, the build also failed because of d3-dag, also when the app did not use
  `dag`.

  To update, import the engine from its subpath:
  `import { dag } from '@spline-ts/layout/dag'`, then `layout(nodes, edges, { engine: dag })`.
  The type `LayoutEngine` is now the engine object. `LayoutEngineName` is the union of the names.

- 50f0c73: Add `layout(nodes, edges, options)`. It calculates new node positions with one of four engines:
  ELK (`elk`), d3-dag (`dag`), d3-hierarchy (`tree`) or d3-force (`force`). Each engine is an
  optional peer dependency. The function loads the engine on the first call. If the peer is not
  installed, the function throws `MissingPeerError` with the name of the package to install. In
  the browser, ELK runs in a module worker from the origin of the app. The package contains no
  code of an engine.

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
