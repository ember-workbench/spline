---
'@spline-ts/ember': patch
---

Fixes of the editor of `Flow`: a connection stays cancelled after Escape and does not go to a handle of another flow; a selection box with no move ends; a selected child of a selected group moves one time, and the children of a group follow it in a drag; the keys select nothing in a locked flow, and leave Alt to the browser; the live region tells the new place and size of a node; `allNodeIds` follows a new order. A node or edge type such as `constructor` shows the default, the canvas layer draws each time that it comes back, and a flow that goes away stops its layout animation and its minimap drag. A statechart whose machine has only actors gets its "any state" marker.
