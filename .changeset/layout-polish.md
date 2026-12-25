---
'@spline-ts/layout': patch
---

The `force` engine no longer runs for ever for some graphs. It occurred when the new position of a
node rounded down, so the node seemed to overlap the same neighbour after each move.
