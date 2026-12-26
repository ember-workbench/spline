# Introduction

Spline is the Ember Workbench tool for flowcharts, node editors and the charts that need a graph
engine. It draws with the Glimmer renderer. It is a port of `@xyflow/system`, the engine of
React Flow.

<Example @name="start-introduction" @title="An order pipeline" />

Drag a node. Drag from the dot on the right side of a node to the dot on the left side of another
node to connect them. Drag the pane to pan, and use the wheel to zoom.

## What Spline does

- It draws node-and-edge diagrams: flowcharts, workflow editors, state machines and pipelines.
- A node has no event listener until the pointer or the focus comes to it. One controller on the
  pane gets each event.
- It lays out a graph with ELK, d3-dag, d3-hierarchy or d3-force.
- It draws graphs of 10,000 nodes in the DOM, and more on a WebGL layer.
- It draws relational charts (Sankey, Treemap, Sunburst, Chord, Gantt) and large-data charts.

## The packages

| Package                   | Contents                                                              |
| ------------------------- | --------------------------------------------------------------------- |
| `@spline-ts/core`         | The engine: the node store, geometry, edge paths and the controllers. |
| `@spline-ts/ember`        | `Flow`, the node and edge layers, `Handle`, `Controls`, `MiniMap`.    |
| `@spline-ts/webgl`        | The WebGL2 layer for large graphs and large-data charts.              |
| `@spline-ts/layout`       | The layout engines, each an optional peer.                            |
| `@spline-ts/io`           | Import and export: Mermaid, DOT, JSON Canvas, ELK JSON, SVG, PNG.     |
| `@spline-ts/charts`       | The relational charts and the large-data charts.                      |
| `@spline-ts/test-support` | Harnesses for your tests.                                             |

## The guide

- [Installation](installation.md) and the [Quick start](quick-start.md) make your first flow.
- [Concepts](../concepts/static-nodes.md) tell how a flow works.
- [Components](../components/flow.md) and [Interaction](../interaction/selection-and-drag.md)
  tell what each part does.
- The [tutorial](../tutorial/index.md) builds a workflow editor step by step.
- The [recipes](../recipes/custom-node.md) solve frequent tasks.

Each live example on these pages has a test. Open **Test** under an example to read it.

## Status

Spline is released: version 1.0.0 is on npm. The plan is in the
[Spline knowledge base](https://github.com/ember-workbench/spline/tree/main/docs).
