# @spline-ts/core

## 1.2.0

### Patch Changes

- 493102d: `pasteElements` gives the edges of each paste new ids. Before, a second paste gave its edges the ids of the first paste, and the flow lost edges.

## 1.1.0

### Patch Changes

- 6e680f4: The homepage and the docs links are now on https://ember-workbench.dev/.

## 1.0.0

### Major Changes

- 3cb70fd: Spline 1.0. The API of each package is stable. A change that breaks the API needs a new major
  version.

### Minor Changes

- 6e02816: The culler. `Flow` renders only the nodes and the edges in the view of the pane. A node that did
  not render gets the size and the handles of a measured node of the same type, so an edge to it
  goes to the correct side. At 5,000 nodes the mount takes 0.12 of the time of React Flow 13.
  `cullNodes`, `cullEdges`, `viewRect` and `ShapeCache` in core. `EdgeHarness.sourcePoint` and
  `targetPoint` in test-support.
- f275324: The editor (WI-10, WI-11, WI-12). `NodeResizer` and `NodeToolbar` mount on engaged nodes, and
  the resizer has no listener. Delete, undo and redo with one history step for each user action,
  copy, cut and paste at the pointer, select all, and `Palette`, which drops new nodes with a
  mouse, a finger or the keyboard. Sub-flows with `extent: 'parent'`, the built-in `group` node,
  Ctrl+G to group the selection, and collapsed groups that hide their children and take their
  edges. The keyboard model: one tab stop, arrow keys to the nearest node (it mounts first), Shift
  and an arrow key to move a node, and a live region with texts that `@texts` translates.

  Core: `FlowHistory`, `diffElements`, `nearestInDirection`, `copyElements`, `pasteElements`,
  `groupNodes` and `collapsedAncestors`. `updateNodes` and `updateEdges` put an added item at the
  `index` of its change. Test-support: `PaletteHarness`, and resize, toolbar, collapse and focus
  methods on the flow and node harnesses.

- 7cfd24b: Interaction, with touch (WI-5, WI-6, WI-8, WI-9, ADR-0001). The pane controller has one
  listener for each event type on the pane, and a static node still has none. Pan and zoom with
  d3-zoom, engaged nodes, click and Shift selection, a selection box (Shift and a drag, or a long
  press with a finger), a drag of the selected nodes with snap to grid and helper lines, Escape to
  cancel a drag, connect with `@isValidConnection`, and reconnect of an edge end. The focused node
  is pinned in the culler. Flow yields an instance API (`fitView`, `zoomTo`,
  `screenToFlowPosition`, `toObject` and more).

  Core: `getHelperLines`, `clickSelection`, `snapMove`, `updateNodes`, `updateEdges`,
  `getHandle` and `getClosestHandle`. d3-zoom listens for touch on each device. Test-support: the
  pointer driver (`drag`, `tap`, `pinch`, `wheel`, `pressKey`), the gestures of `FlowHarness`,
  `NodeHarness`, `HandleHarness` and `EdgeHarness`, and `WatchHarness` with `watch`.

- 5817ed4: A smaller render cost for each node and edge. An edge renders only when both its nodes have
  handles (`ShapeCache.placeable` in core). A measure does not render a node again: `@width` and
  `@height` read a size tag of their own (`FlowState.nodeSize`), and `NodeStore.measure` tells
  which nodes it moved. A node no longer has `visibility: hidden` before its measure, because the
  measure comes before the first paint.
  The node and edge layers render each item in their loop, with no wrapper component, and `Handle`
  and `@width` and `@height` use no function helper. `NodeHarness.handleSides` in test-support.

## 0.1.0

### Minor Changes

- 60e5762: The port of `@xyflow/system` 1.0.1: edge paths, bounds, viewport math, changes, handles, the
  resizer and minimap math, and the `XYPanZoom`, `XYHandle`, `XYResizer`, `XYMinimap` and `XYDrag`
  controllers. `NodeStore` replaces `adoptUserNodes`: it calculates again only the changed nodes
  and their descendants.
- 5d46f49: `Flow`, a read-only flow with static nodes and SVG edges (WI-4). Each node reads only its own
  Glimmer tag, so a change renders again only the changed nodes. A node element has no listener and
  no modifier: one ResizeObserver on the node layer measures all the nodes. `Handle`, the `default`,
  `input` and `output` nodes, and the `default`, `straight`, `step` and `smoothstep` edges.
  `NodeStore.measure` and its `keepMeasured` option in core. `FlowHarness`, `NodeHarness`,
  `EdgeHarness`, `HandleHarness` and `ElementProbe` in test-support.
