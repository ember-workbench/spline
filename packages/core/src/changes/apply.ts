// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/changes/apply.ts @ 1.0.1.
import type { Changeset } from '.'
import type { EdgeBase, NodeBase } from '../types'
import type {
  DimensionChange,
  EdgeChange,
  ElementChangeType,
  NodeChange,
  PositionChange,
} from './types'

export function applyNodeChanges<NodeType extends NodeBase = NodeBase>(
  nodes: NodeType[],
  nodeChanges: Changeset<NodeType, NodeChange<NodeType>>,
): NodeType[] {
  return applyChanges(nodes, nodeChanges, applyNodeChange)
}

export function applyEdgeChanges<EdgeType extends EdgeBase = EdgeBase>(
  edges: EdgeType[],
  edgeChanges: Changeset<EdgeType, EdgeChange<EdgeType>>,
): EdgeType[] {
  return applyChanges(edges, edgeChanges, applyEdgeChange)
}

/** The element with its changes, or null when a change removes it. */
function applyElementChanges<
  ElementType extends NodeBase | EdgeBase,
  ChangeType extends ElementChangeType<ElementType>,
>(
  element: ElementType,
  changes: ChangeType[],
  applyChange: (element: ElementType, change: ChangeType) => void,
): ElementType | null {
  let updatedElement = { ...element }
  for (const change of changes) {
    switch (change.type) {
      case 'remove':
        //remove takes prescedent
        return null
      case 'replace':
        updatedElement = { ...change.item }
        continue
      default:
        applyChange(updatedElement, change)
    }
  }
  return updatedElement
}

function applyChanges<
  ElementType extends NodeBase | EdgeBase,
  ChangeType extends ElementChangeType<ElementType>,
>(
  previousElements: ElementType[],
  changes: Changeset<ElementType, ChangeType>,
  applyChange: (element: ElementType, change: ChangeType) => void,
): ElementType[] {
  const newElements: ElementType[] = []

  const addedElements = changes.getNewElements()
  const addedIds = new Set(addedElements.map(element => element.id))

  function applyTo(element: ElementType) {
    const elementChanges = changes.getForElement(element.id)
    const updatedElement = elementChanges.length
      ? applyElementChanges(element, elementChanges, applyChange)
      : element

    if (updatedElement) {
      newElements.push(updatedElement)
    }
    addedIds.delete(element.id)
  }

  for (const element of previousElements) {
    applyTo(element)
  }

  for (const element of addedElements) {
    // we skip elements that already exist
    if (addedIds.has(element.id)) {
      applyTo(element)
    }
  }

  return newElements
}

function applyPositionChange(node: NodeBase, change: PositionChange) {
  if (typeof change.position !== 'undefined') {
    node.position = change.position
  }

  if (typeof change.dragging !== 'undefined') {
    node.dragging = change.dragging
  }
}

function applyDimensionChange(node: NodeBase, change: DimensionChange) {
  if (typeof change.dimensions !== 'undefined') {
    node.measured = {
      ...change.dimensions,
    }

    if (change.setAttributes === true || change.setAttributes === 'width') {
      node.width = change.dimensions.width
    }
    if (change.setAttributes === true || change.setAttributes === 'height') {
      node.height = change.dimensions.height
    }
  }

  if (typeof change.resizing === 'boolean') {
    node.resizing = change.resizing
  }
}

function applyNodeChange<NodeType extends NodeBase = NodeBase>(
  node: NodeType,
  change: NodeChange<NodeType>,
) {
  switch (change.type) {
    case 'select': {
      node.selected = change.selected
      break
    }

    case 'position': {
      applyPositionChange(node, change)
      break
    }

    case 'dimensions': {
      applyDimensionChange(node, change)
      break
    }

    case 'update': {
      Object.assign(node, change.item)
      break
    }

    case 'data': {
      node.data = change.replace ? change.data : { ...node.data, ...change.data }
      break
    }

    default:
      return
  }
}

export function applyEdgeChange<EdgeType extends EdgeBase = EdgeBase>(
  edge: EdgeType,
  change: EdgeChange<EdgeType>,
) {
  switch (change.type) {
    case 'select': {
      edge.selected = change.selected
      break
    }

    case 'update': {
      Object.assign(edge, change.item)
      break
    }

    case 'data': {
      edge.data = change.replace ? change.data : { ...edge.data, ...change.data }
      break
    }

    default:
      return
  }
}
