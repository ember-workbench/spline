---
'@spline-ts/io': patch
---

Fixes of the importers and of `exportSvg`: `importDot` and `importMermaid` no longer take a long time
for thousands of edges between the same two nodes. `importMermaid` keeps the type of a state (`<<fork>>`,
`<<join>>` or `<<choice>>`) that the text declares after its first transition. `exportSvg` refuses the
SVG of a node when it has an animation of an `href`.
