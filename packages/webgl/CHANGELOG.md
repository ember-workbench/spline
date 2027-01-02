# @spline-ts/webgl

## 1.2.0

### Patch Changes

- 50a16fe: `parseCssColor` gives null for a name that each JavaScript object has, such as `constructor`.
  Before, it threw a `TypeError`.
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

- d528293: The WebGL2 layer (WI-7, DEC-6). `createRenderer` draws instanced boxes, lines, bezier curves and
  points with the viewport of the DOM layer. It gives null when the browser has no WebGL2.
  `createCanvas2DRenderer` has the same API on a 2D canvas. Add `isWebGL2Supported`,
  `parseCssColor` (with `oklch()`), the viewport helpers, the buffer helpers and `PointIndex`, a
  uniform grid for the nearest point. The package has no side effect, so load it with a dynamic
  import.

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
