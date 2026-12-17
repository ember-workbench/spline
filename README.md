# Spline

Flowcharts, node editors and relational charts for Ember, on the Glimmer renderer. A port of
`@xyflow/system`, the engine of React Flow, where a node has no event listener until it needs
one.

Spline is on the bench of the [Ember Workbench](https://ember-workbench.dev/). It is not
released yet.

## Packages

| Package                   | Contents                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| `@spline-ts/core`         | The engine: the node store, geometry, edge paths and the controllers.                        |
| `@spline-ts/ember`        | `Flow`, the node and edge layers, and the parts.                                             |
| `@spline-ts/webgl`        | The WebGL2 layer for large graphs and large-data charts.                                     |
| `@spline-ts/layout`       | ELK in a worker, d3-dag, d3-hierarchy and d3-force.                                          |
| `@spline-ts/io`           | Mermaid, DOT, JSON Canvas and ELK JSON in; SVG, PNG and JSON out.                            |
| `@spline-ts/charts`       | Sankey, Treemap, Sunburst, Chord, Gantt, and large-data charts.                              |
| `@spline-ts/test-support` | Harnesses for the components.                                                                |
| `@spline-ts/cli`          | A CLI that copies the source of the components into your app: `npx @spline-ts/cli add flow`. |

## Docs

- The plan: [docs/prd/2026-12-06-spline-plan](docs/prd/2026-12-06-spline-plan/index.html), in
  the [knowledge base](docs/index.html).
- Work on the repo: [AGENTS.md](AGENTS.md).

## Licence

MIT. `@spline-ts/core` will be a port of `@xyflow/system` (MIT, webkid GmbH).
