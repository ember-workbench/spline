# @spline-ts/test-support

## 1.2.0

No changes in this release.

## 1.1.0

### Minor Changes

- d0c2f56: The built-in strings of `@spline-ts/ember` go through msgid. Each aria-label, title, role description and live-region text is a message in `@spline-ts/ember/messages` (`{ id, message, plural? }`). Register a `translator:main` in the app to translate them: `owner.register('translator:main', translator, { instantiate: false })`. Without a translator, the strings stay in English. An argument (`@ariaLabel`, `@label`, `@texts`) still wins over the translator.

  `FlowHarness.label()`, `NodeHarness.collapseLabel()` and `PaletteHarness.label()` read the new accessible names.

### Patch Changes

- 6e680f4: The homepage and the docs links are now on https://ember-workbench.dev/.
- 37c9510: Add `HeadingAnchorHarness`. It finds the link that a guide heading has to itself, and reads its `href`.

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

- 2920a70: The level of detail (WI-7, FR-10). Below `@lodThreshold` (default 0.25 for a flow of 2,000 nodes
  or more), a canvas draws each node as a box and each edge as a line, and only the pinned nodes
  stay in the DOM. Flow loads `@spline-ts/webgl` with `import()` when the layer shows first. With
  no WebGL2, the layer uses the 2D canvas renderer. `FlowHarness` reads the layer: `lodState`,
  `lodBoxes`, `lodEdges` and `lodRenderer`.
- 570b4e6: The parts of Flow (WI-17). Flow yields `Background`, `Controls` and `MiniMap` with the flow
  bound, so an app writes `<flow.Controls />`. Background is an SVG pattern of dots, lines or
  crosses. It moves with the pan and the zoom. Controls has the zoom in, zoom out, fit view and
  lock buttons. A tap with a finger works. The lock stops the drag, the connect and the select.
  MiniMap shows all the nodes and the view. A drag on it pans the flow, and the wheel zooms. The
  parts add no listener to a node element. The styles use the Joinery tokens when the page has
  them, and the `.dark` scheme.

  `FitViewOptions.padding` takes pixels (`'20px'`) and parts of the pane (`'10%'`). FlowState has
  `locked`, `allNodeIds()` and a tag for the size of the pane.

  Test-support: `BackgroundHarness`, `ControlsHarness`, `MiniMapHarness` and
  `FlowHarness.nodeInset`.

- 5817ed4: A smaller render cost for each node and edge. An edge renders only when both its nodes have
  handles (`ShapeCache.placeable` in core). A measure does not render a node again: `@width` and
  `@height` read a size tag of their own (`FlowState.nodeSize`), and `NodeStore.measure` tells
  which nodes it moved. A node no longer has `visibility: hidden` before its measure, because the
  measure comes before the first paint.
  The node and edge layers render each item in their loop, with no wrapper component, and `Handle`
  and `@width` and `@height` use no function helper. `NodeHarness.handleSides` in test-support.
- ab1f36c: The statechart viewer (FR-14, WI-19). The new entry `@spline-ts/ember/switchyard` exports
  `StatechartViewer`. It shows a Switchyard machine as a flow. Each state is a node, each compound
  state is a group, and each transition is an edge with its event and its guard. ELK lays out the
  machine in a worker, and the `sizes` of the layout give the size of each compound state. The
  active states have the accent color and "active" in their accessible name. The edge of each
  transition that the machine takes flashes. The viewer is read-only, and pan, zoom and select work.
  `@switchyard-ts/core` and `@spline-ts/layout` are optional peers. The main entry does not import
  the new entry.

  `StatechartHarness` reads the active states, the flashed edges and the labels of a viewer.

- f012ecc: A harness for each chart: `SankeyHarness`, `TreemapHarness`, `SunburstHarness`, `ChordHarness`,
  `GanttHarness`, `ScatterHarness` and `LineHarness`, with `MarkHarness` for a mark of a chart.
  `CanvasHarness` reads the pixels of a canvas of `@spline-ts/webgl`.
- ba1a634: `DemoHarness` and `DemoPaneHarness` read the demos of the demo page: the mode badge, the status
  line, the flow of each pane, and the prompt of the AI flow demo. `NodeHarness.fieldValue`,
  `fillField` and `selectField` use a field in a node by its label.

### Patch Changes

- be0bc0e: The build of a package that depends on `@spline-ts/core` no longer forces a new build of core. Two
  of these builds ran at the same time and wrote the declarations of core together, so a build could
  fail at random.
- be0bc0e: `@onInteractiveChange` of `Controls` gets true when the flow is editable again, as in React Flow
  (it got the lock value). `flow.applyLayout()` has a test waiter, so `settled()` waits for the end
  of its animation. The `watch` docs tell that a check reads the value when it runs.

## 0.1.0

### Minor Changes

- 5d46f49: `Flow`, a read-only flow with static nodes and SVG edges (WI-4). Each node reads only its own
  Glimmer tag, so a change renders again only the changed nodes. A node element has no listener and
  no modifier: one ResizeObserver on the node layer measures all the nodes. `Handle`, the `default`,
  `input` and `output` nodes, and the `default`, `straight`, `step` and `smoothstep` edges.
  `NodeStore.measure` and its `keepMeasured` option in core. `FlowHarness`, `NodeHarness`,
  `EdgeHarness`, `HandleHarness` and `ElementProbe` in test-support.
