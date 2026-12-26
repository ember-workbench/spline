---
'@spline-ts/charts': patch
---

Fixes of the charts: `Scatter` and `Line` draw their points again when `@xDomain`, `@yDomain` or
`@color` changes, and new data with fewer points no longer gives your `@format` function an
undefined value. A `Sankey` with no node or with no flow draws, a `Gantt` with no task shows no
time, and a `Treemap` that is one leaf has a name. A chart that gets fewer marks keeps its tab
stop, and the arrow keys with Alt, Ctrl or Cmd stay with the browser.
