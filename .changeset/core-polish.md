---
'@spline-ts/core': patch
---

`pasteElements` gives the edges of each paste new ids. Before, a second paste gave its edges the ids of the first paste, and the flow lost edges.
