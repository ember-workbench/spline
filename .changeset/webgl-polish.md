---
'@spline-ts/webgl': patch
---

`parseCssColor` gives null for a name that each JavaScript object has, such as `constructor`.
Before, it threw a `TypeError`.
