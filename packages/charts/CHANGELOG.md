# @spline-ts/charts

## 1.2.0

### Patch Changes

- 51abe8f: Fixes of the charts: `Scatter` and `Line` draw their points again when `@xDomain`, `@yDomain` or
  `@color` changes, and new data with fewer points no longer gives your `@format` function an
  undefined value. A `Sankey` with no node or with no flow draws, a `Gantt` with no task shows no
  time, and a `Treemap` that is one leaf has a name. A chart that gets fewer marks keeps its tab
  stop, and the arrow keys with Alt, Ctrl or Cmd stay with the browser.
- Updated dependencies [493102d]
- Updated dependencies [59e156f]
- Updated dependencies [50a16fe]
  - @spline-ts/core@1.2.0
  - @spline-ts/ember@1.2.0
  - @spline-ts/webgl@1.2.0

## 1.1.0

### Patch Changes

- 6e680f4: The homepage and the docs links are now on https://ember-workbench.dev/.
- Updated dependencies [6e680f4]
- Updated dependencies [d0c2f56]
  - @spline-ts/core@1.1.0
  - @spline-ts/ember@1.1.0
  - @spline-ts/webgl@1.1.0

## 1.0.0

### Major Changes

- 3cb70fd: Spline 1.0. The API of each package is stable. A change that breaks the API needs a new major
  version.

### Minor Changes

- f012ecc: The relational charts (WI-15) and the large-data charts (WI-16). `Sankey`, `Treemap`,
  `Sunburst`, `Chord` and `Gantt` are Glimmer SVG with d3-sankey, d3-hierarchy, d3-chord and
  d3-scale. Each chart is one image with an accessible name, and its marks are one roving tab
  stop. `Scatter` and `Line` take typed arrays and draw on `@spline-ts/webgl`, which they load
  with a dynamic import. Drag or one finger pans, and the wheel or two fingers zooms. The tooltip
  shows the nearest point in the next frame. The colors are the Joinery chart tokens.

### Patch Changes

- Updated dependencies [be0bc0e]
- Updated dependencies [cd74b6c]
- Updated dependencies [6e02816]
- Updated dependencies [f275324]
- Updated dependencies [ba1a634]
- Updated dependencies [be0bc0e]
- Updated dependencies [7cfd24b]
- Updated dependencies [8a7a006]
- Updated dependencies [2920a70]
- Updated dependencies [570b4e6]
- Updated dependencies [5817ed4]
- Updated dependencies [ab1f36c]
- Updated dependencies [3cb70fd]
- Updated dependencies [d528293]
  - @spline-ts/webgl@1.0.0
  - @spline-ts/ember@1.0.0
  - @spline-ts/core@1.0.0

## 0.1.0

### Patch Changes

- Updated dependencies [60e5762]
- Updated dependencies [5d46f49]
  - @spline-ts/core@0.1.0
  - @spline-ts/ember@0.1.0
