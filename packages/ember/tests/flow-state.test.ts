// @vitest-environment jsdom
// FlowState keeps one Glimmer tag for each node and each edge (DEC-8, Lattice ADR 0001). A
// reader of a node recomputes only when that node changes. These tests count the runs of
// Glimmer caches, as a template does.
import { describe, expect, it } from 'vitest'
import { createCache, getValue } from '@glimmer/tracking/primitives/cache'
import { Position, type EdgeBase, type NodeBase } from '@spline-ts/core'
import { FlowState, type FlowStateOptions } from '../src/flow-state.ts'

const node = (id: string, x = 0, y = 0): NodeBase => ({ id, data: {}, position: { x, y } })
const edge = (id: string, source: string, target: string): EdgeBase => ({ id, source, target })

/** A node with a size and handles, as an app gives it: an edge can go to it. */
const placed = (id: string): NodeBase => ({
  ...node(id),
  measured: { width: 100, height: 40 },
  handles: [
    { type: 'target', position: Position.Left, x: 0, y: 20 },
    { type: 'source', position: Position.Right, x: 100, y: 20 },
  ],
})

/** A state with a pane of 1,000 by 1,000 pixels, so the culler has a view. */
const withPane = (options?: FlowStateOptions) => {
  const state = new FlowState(options)
  state.setPaneSize(1_000, 1_000)
  return state
}

/** A node element of the given size, with a source handle on its right side. */
const element = (width: number, height: number) => {
  const el = document.createElement('div')
  Object.defineProperty(el, 'offsetWidth', { value: width })
  Object.defineProperty(el, 'offsetHeight', { value: height })
  el.getBoundingClientRect = () => new DOMRect(0, 0, width, height)
  const handle = document.createElement('div')
  handle.className = 'source'
  handle.setAttribute('data-handlepos', 'right')
  handle.getBoundingClientRect = () => new DOMRect(width - 3, height / 2 - 3, 6, 6)
  Object.defineProperty(handle, 'offsetWidth', { value: 6 })
  Object.defineProperty(handle, 'offsetHeight', { value: 6 })
  el.append(handle)
  return el
}

/** A cache over `fn` that counts its runs. */
const counted = <T>(fn: () => T) => {
  let runs = 0
  const cache = createCache(() => {
    runs++
    return fn()
  })
  return {
    read: () => getValue(cache) as T,
    get runs() {
      return runs
    },
  }
}

describe('FlowState nodes', () => {
  it('runs a reader of a node again only when that node changes', () => {
    const state = new FlowState()
    const [a, b] = [node('a'), node('b')]
    state.setNodes([a, b])
    const readA = counted(() => state.node('a')?.internals.positionAbsolute.x)
    expect(readA.read()).toBe(0)
    state.setNodes([a, node('b', 5, 5)])
    readA.read()
    expect(readA.runs).toBe(1)
    state.setNodes([node('a', 9, 9), node('b', 5, 5)])
    expect(readA.read()).toBe(9)
    expect(readA.runs).toBe(2)
  })

  it('runs a reader of the ids again only when the list changes', () => {
    const state = withPane()
    const [a, b] = [node('a'), node('b')]
    state.setNodes([a, b])
    const ids = counted(() => state.nodeIds())
    expect(ids.read()).toEqual(['a', 'b'])
    state.setNodes([node('a', 1, 1), b])
    ids.read()
    expect(ids.runs).toBe(1)
    state.setNodes([b, a])
    expect(ids.read()).toEqual(['b', 'a'])
    state.setNodes([b])
    expect(ids.read()).toEqual(['b'])
    expect(ids.runs).toBe(3)
  })

  it('gives the new order when only the order changes', () => {
    const state = withPane()
    const [a, b] = [node('a'), node('b')]
    state.setNodes([a, b])
    state.setNodes([b, a])
    expect(state.nodeIds()).toEqual(['b', 'a'])
  })

  it('leaves out hidden nodes from the ids', () => {
    const state = withPane()
    state.setNodes([node('a'), { ...node('b'), hidden: true }])
    expect(state.nodeIds()).toEqual(['a'])
  })

  it('runs a reader of the size again when the store measures a node, not a reader of the node', () => {
    const state = new FlowState()
    state.setNodes([node('a')])
    const width = counted(() => state.nodeSize('a')?.width)
    const position = counted(() => state.node('a')?.internals.positionAbsolute.x)
    expect(width.read()).toBeUndefined()
    expect(position.read()).toBe(0)
    const element = document.createElement('div')
    Object.defineProperty(element, 'offsetWidth', { value: 120 })
    Object.defineProperty(element, 'offsetHeight', { value: 30 })
    const changes = state.measure([{ id: 'a', element }])
    expect(changes).toEqual([
      { id: 'a', type: 'dimensions', dimensions: { width: 120, height: 30 } },
    ])
    expect(width.read()).toBe(120)
    expect(width.runs).toBe(2)
    position.read()
    expect(position.runs).toBe(1)
  })

  it('runs a reader of a node again when a measure moves it (a node origin)', () => {
    const state = new FlowState({ nodeOrigin: [0.5, 0.5] })
    state.setNodes([node('a', 100, 100)])
    const position = counted(() => state.node('a')?.internals.positionAbsolute.x)
    expect(position.read()).toBe(100)
    state.measure([{ id: 'a', element: element(40, 20) }], 1)
    expect(position.read()).toBe(80)
    expect(position.runs).toBe(2)
  })

  it('runs a reader of an edge node again when the store measures it', () => {
    const state = new FlowState()
    state.setNodes([node('a')])
    const bounds = counted(() => state.edgeNode('a')?.internals.handleBounds?.source?.length)
    expect(bounds.read()).toBeUndefined()
    state.measure([{ id: 'a', element: element(40, 20) }], 1)
    expect(bounds.read()).toBe(1)
  })

  it('measures the handles at the scale that the caller gives, else at the zoom', () => {
    // A node of 100 x 40 CSS pixels at a page scale of 0.5 (a scaled page around the flow): the
    // box is 50 x 20 page pixels, and the handle is 20 page pixels from the left.
    const element = document.createElement('div')
    Object.defineProperty(element, 'offsetWidth', { value: 100 })
    Object.defineProperty(element, 'offsetHeight', { value: 40 })
    element.getBoundingClientRect = () => new DOMRect(0, 0, 50, 20)
    const handle = document.createElement('div')
    handle.className = 'source'
    handle.getBoundingClientRect = () => new DOMRect(20, 10, 4, 4)
    element.append(handle)
    const handleX = (scale?: number) => {
      const state = new FlowState({ viewport: { x: 0, y: 0, zoom: 2 } })
      state.setNodes([node('a')])
      state.measure([{ id: 'a', element }], scale)
      return state.node('a')?.internals.handleBounds?.source?.[0]?.x
    }
    expect(handleX(0.5)).toBe(40)
    expect(handleX()).toBe(10)
  })

  it('tells when each node in the view has a size', () => {
    const state = new FlowState()
    const initialized = counted(() => state.nodesInitialized)
    expect(initialized.read()).toBe(false)
    state.setNodes([{ ...node('a'), measured: { width: 10, height: 10 } }, node('far', 5_000, 0)])
    expect(initialized.read()).toBe(false)
    state.setPaneSize(1_000, 1_000)
    expect(initialized.read()).toBe(true)
  })

  it('tells when the flow has nodes', () => {
    const state = new FlowState()
    const hasNodes = counted(() => state.hasNodes)
    expect(hasNodes.read()).toBe(false)
    state.setNodes([node('far', 5_000, 0)])
    expect(hasNodes.read()).toBe(true)
    state.setNodes([node('far', 6_000, 0)])
    hasNodes.read()
    expect(hasNodes.runs).toBe(2)
  })
})

describe('FlowState culler', () => {
  it('gives no ids until the pane has a size, then the nodes in the view', () => {
    const state = new FlowState()
    state.setNodes([node('a', 10, 10), node('b', 900, 500), node('far', 1_200, 0)])
    expect(state.nodeIds()).toEqual([])
    state.setPaneSize(1_000, 600)
    expect(state.nodeIds()).toEqual(['a', 'b'])
  })

  it('culls again when the viewport changes, and runs a reader only when the list changes', () => {
    const state = withPane()
    state.setNodes([node('a', 10, 10), node('far', 1_500, 0)])
    const ids = counted(() => state.nodeIds())
    expect(ids.read()).toEqual(['a'])
    state.setViewport({ x: -5, y: 0, zoom: 1 })
    ids.read()
    expect(ids.runs).toBe(1)
    state.setViewport({ x: 0, y: 0, zoom: 0.5 })
    expect(ids.read()).toEqual(['a', 'far'])
    state.setViewport({ x: -1_000, y: 0, zoom: 1 })
    expect(ids.read()).toEqual(['far'])
    expect(ids.runs).toBe(3)
  })

  it('culls the edges to the edges whose box meets the view, once their nodes have handles', () => {
    const state = withPane()
    state.setNodes([
      node('a', 10, 10),
      node('b', 200, 10),
      node('c', 3_000, 0),
      node('d', 3_000, 900),
    ])
    state.setEdges([edge('ab', 'a', 'b'), edge('bc', 'b', 'c'), edge('cd', 'c', 'd')])
    const ids = counted(() => state.edgeIds())
    expect(ids.read()).toEqual([])
    state.measure([{ id: 'a', element: element(100, 40) }], 1)
    expect(ids.read()).toEqual(['ab', 'bc'])
    expect(ids.runs).toBe(2)
  })

  it('gives a node out of the view the shape of a measured node of its type', () => {
    const state = withPane()
    state.setNodes([node('a', 10, 10), node('far', 3_000, 400)])
    const far = counted(() => state.edgeNode('far')?.internals.handleBounds?.source?.[0]?.x)
    expect(far.read()).toBeUndefined()
    state.measure([{ id: 'a', element: element(100, 40) }], 1)
    expect(far.read()).toBe(97)
    expect(far.runs).toBe(2)
    expect(state.edgeNode('far')?.internals.handleBounds?.source?.[0]?.nodeId).toBe('far')
  })

  it('culls again when a measure gives a node in the view its size', () => {
    // 'b' starts 50 px left of the view: as a point it is out, with the size of 'a' it is in.
    const state = withPane({ viewport: { x: -100, y: 0, zoom: 1 } })
    state.setNodes([node('a', 200, 10), node('b', 50, 100)])
    expect(state.nodeIds()).toEqual(['a'])
    state.measure([{ id: 'a', element: element(100, 40) }], 1)
    expect(state.nodeIds()).toEqual(['a', 'b'])
  })
})

describe('FlowState edges and viewport', () => {
  it('runs a reader of an edge again only when that edge changes', () => {
    const state = withPane()
    state.setNodes(['a', 'b', 'c', 'd'].map(placed))
    const [ab, bc] = [edge('ab', 'a', 'b'), edge('bc', 'b', 'c')]
    state.setEdges([ab, bc])
    const readAb = counted(() => state.edge('ab')?.target)
    const ids = counted(() => state.edgeIds())
    expect(readAb.read()).toBe('b')
    expect(ids.read()).toEqual(['ab', 'bc'])
    state.setEdges([ab, edge('bc', 'b', 'd')])
    readAb.read()
    ids.read()
    expect([readAb.runs, ids.runs]).toEqual([1, 1])
    state.setEdges([edge('ab', 'a', 'c')])
    expect(readAb.read()).toBe('c')
    expect(ids.read()).toEqual(['ab'])
  })

  it('starts at the given viewport, and runs a reader again when it changes', () => {
    const state = new FlowState({ viewport: { x: 1, y: 2, zoom: 0.5 } })
    const zoom = counted(() => state.viewport.zoom)
    expect(zoom.read()).toBe(0.5)
    state.setViewport({ x: 1, y: 2, zoom: 2 })
    expect(zoom.read()).toBe(2)
    expect(zoom.runs).toBe(2)
  })
})

describe('FlowState: the interaction state (WI-5, WI-6, WI-8)', () => {
  it('engages a node under the pointer, with focus, or selected, and runs only its reader again', () => {
    const state = withPane()
    state.setNodes([placed('a'), { ...placed('b'), selected: true }])
    let runs = 0
    const a = createCache(() => {
      runs++
      return state.isEngaged('a')
    })
    const b = createCache(() => state.isEngaged('b'))
    expect(getValue(a)).toBe(false)
    expect(getValue(b)).toBe(true)
    state.setHovered('a')
    expect(getValue(a)).toBe(true)
    state.setHovered(null)
    state.setFocused('a')
    expect(getValue(a)).toBe(true)
    state.setFocused(null)
    expect(getValue(a)).toBe(false)
    expect(runs).toBe(4)
  })

  it('pins the focused node: the culler keeps it out of the view', () => {
    const state = withPane()
    state.setNodes([placed('a'), { ...placed('far'), position: { x: 5_000, y: 0 } }])
    expect(state.nodeIds()).toEqual(['a'])
    state.setFocused('far')
    expect(state.nodeIds()).toEqual(['a', 'far'])
  })

  it('gives the edges the live positions of a drag, and does not change the store', () => {
    const state = withPane()
    state.setNodes([placed('a'), placed('b')])
    state.setEdges([edge('ab', 'a', 'b')])
    let runs = 0
    const reader = createCache(() => {
      runs++
      return state.edgeNode('a')?.internals.positionAbsolute
    })
    expect(getValue(reader)).toEqual({ x: 0, y: 0 })
    state.setLivePositions(new Map([['a', { x: 40, y: 8 }]]))
    expect(getValue(reader)).toEqual({ x: 40, y: 8 })
    expect(state.store.nodeLookup.get('a')?.internals.positionAbsolute).toEqual({ x: 0, y: 0 })
    state.clearLivePositions()
    expect(getValue(reader)).toEqual({ x: 0, y: 0 })
    expect(runs).toBe(3)
  })

  it('keeps the connection line, the helper lines and the selection box with a tag each', () => {
    const state = withPane()
    const line = createCache(() => state.connection)
    const helper = createCache(() => state.helperLines)
    expect(getValue(line)).toBeNull()
    state.setConnection({
      from: { x: 0, y: 0 },
      fromPosition: Position.Right,
      to: { x: 10, y: 0 },
      toPosition: Position.Left,
      valid: null,
    })
    expect(getValue(line)?.to).toEqual({ x: 10, y: 0 })
    state.setHelperLines({ vertical: 4 })
    expect(getValue(helper)).toEqual({ vertical: 4 })
    state.setSelectionRect({ x: 1, y: 2, width: 3, height: 4 })
    expect(state.selectionRect).toEqual({ x: 1, y: 2, width: 3, height: 4 })
  })
})

describe('FlowState: the state of the parts (WI-17)', () => {
  it('keeps the lock flag with a tag', () => {
    const state = withPane()
    const locked = counted(() => state.locked)
    expect(locked.read()).toBe(false)
    state.setLocked(true)
    expect(locked.read()).toBe(true)
    state.setLocked(true)
    expect(locked.read()).toBe(true)
    expect(locked.runs).toBe(2)
  })

  it('gives all node ids, not only the culled ones, and runs a reader only when the ids change', () => {
    const state = withPane()
    const ids = counted(() => state.allNodeIds())
    state.setNodes([node('a'), node('b', 5_000, 5_000)])
    expect(ids.read()).toEqual(['a', 'b'])
    expect(state.nodeIds()).toEqual(['a'])
    state.setNodes([node('a', 10), node('b', 5_000, 5_000)])
    expect(ids.read()).toEqual(['a', 'b'])
    expect(ids.runs).toBe(1)
    state.setNodes([node('a', 10)])
    expect(ids.read()).toEqual(['a'])
    expect(ids.runs).toBe(2)
  })

  it('gives all node ids in the new order when only the order changes', () => {
    const state = withPane()
    const [a, b] = [node('a'), node('b')]
    state.setNodes([a, b])
    const ids = counted(() => state.allNodeIds())
    expect(ids.read()).toEqual(['a', 'b'])
    state.setNodes([b, a])
    expect(ids.read()).toEqual(['b', 'a'])
    state.setNodes([b, a])
    ids.read()
    expect(ids.runs).toBe(2)
  })

  it('runs a reader of the pane size again when the pane changes', () => {
    const state = new FlowState()
    const pane = counted(() => state.paneSize)
    expect(pane.read()).toBeNull()
    state.setPaneSize(800, 400)
    expect(pane.read()).toEqual({ width: 800, height: 400 })
    state.setPaneSize(800, 400)
    expect(pane.read()).toEqual({ width: 800, height: 400 })
    expect(pane.runs).toBe(2)
  })
})

describe('the level of detail', () => {
  const at = (id: string, extra: Partial<NodeBase> = {}) => ({ ...placed(id), ...extra })
  const ready = () => {
    const state = withPane()
    state.setNodes([at('a'), at('b', { selected: true }), at('c', { dragging: true }), at('d')])
    state.setEdges([edge('a-b', 'a', 'b')])
    return state
  }

  it('starts below the threshold, with the minimum of nodes', () => {
    const state = ready()
    const active = counted(() => state.lodActive)
    expect(active.read()).toBe(false)
    state.setLod({ threshold: 0.5, minNodes: 4 })
    expect(active.read()).toBe(false)
    state.setViewport({ x: 0, y: 0, zoom: 0.5 })
    expect(active.read()).toBe(false)
    expect(active.runs).toBe(1)
    state.setViewport({ x: 0, y: 0, zoom: 0.4 })
    expect(active.read()).toBe(true)
    state.setLod({ threshold: 0.5, minNodes: 5 })
    expect(active.read()).toBe(false)
    state.setLod({ threshold: 0.4, minNodes: 1 })
    expect(active.read()).toBe(false)
    state.setLod({ threshold: 0.41, minNodes: 1 })
    expect(active.read()).toBe(true)
    state.setLod(null)
    expect(active.read()).toBe(false)
  })

  it('keeps only the nodes that the user works with, and no edge', () => {
    const state = ready()
    const all = ['a', 'b', 'c', 'd']
    expect([state.nodeIds(), state.edgeIds()]).toEqual([all, ['a-b']])
    state.setLod({ threshold: 2, minNodes: 1 })
    expect([state.nodeIds(), state.edgeIds()]).toEqual([['b', 'c'], []])
    state.setFocused('a')
    expect(state.nodeIds()).toEqual(['a', 'b', 'c'])
    state.setFocused(null)
    state.setActive('d')
    expect(state.nodeIds()).toEqual(['b', 'c', 'd'])
    state.setLod({ threshold: 2, minNodes: 1 })
    state.setLod(null)
    expect(state.nodeIds()).toEqual(all)
  })

  it('counts a version for each change of the nodes, the edges and the positions of a drag', () => {
    const state = ready()
    const version = counted(() => state.version)
    const changes = (change: () => void) => {
      const before = version.read()
      change()
      return version.read() - before
    }
    expect(changes(() => state.setNodes([at('a')]))).toBe(1)
    expect(changes(() => state.setEdges([]))).toBe(1)
    expect(changes(() => state.setViewport({ x: 1, y: 0, zoom: 1 }))).toBe(0)
    expect(changes(() => state.setLivePositions(new Map([['a', { x: 1, y: 1 }]])))).toBe(0)
    state.setLod({ threshold: 2, minNodes: 1 })
    expect(changes(() => state.setLivePositions(new Map([['a', { x: 2, y: 1 }]])))).toBe(1)
    expect(changes(() => state.measure([{ id: 'a', element: element(90, 30) }]))).toBe(1)
    expect(changes(() => state.measure([{ id: 'a', element: element(90, 30) }]))).toBe(0)
  })
})

describe('a collapsed group', () => {
  const grouped = (collapsed: boolean) => [
    { ...placed('g'), type: 'group', data: { collapsed } },
    { ...placed('x'), parentId: 'g' },
    { ...placed('y'), parentId: 'g' },
    placed('out'),
  ]
  const EDGES = [edge('in', 'x', 'y'), edge('from', 'x', 'out'), edge('to', 'out', 'y')]

  it('hides its nodes, and takes the ends of their edges', () => {
    const state = withPane()
    state.setNodes(grouped(true))
    const outer = edge('g-out', 'g', 'out')
    state.setEdges([...EDGES, outer])
    expect(state.nodeIds()).toEqual(['g', 'out'])
    expect(state.edgeIds()).toEqual(['from', 'to', 'g-out'])
    const shown = state.visibleEdges()
    expect(shown.map(({ id, source, target }) => [id, source, target])).toEqual([
      ['from', 'g', 'out'],
      ['to', 'out', 'g'],
      ['g-out', 'g', 'out'],
    ])
    expect(shown[2]).toBe(outer)
    state.setNodes(grouped(false))
    expect(state.nodeIds()).toEqual(['g', 'x', 'y', 'out'])
    expect(state.edgeIds()).toEqual(['in', 'from', 'to', 'g-out'])
    expect(state.visibleEdges()[0]).toBe(EDGES[0])
  })
})

describe('the helper lines', () => {
  it('run a reader again only when a line changes', () => {
    const state = withPane()
    const lines = counted(() => state.helperLines)
    const set = (value: Parameters<FlowState['setHelperLines']>[0]) => {
      state.setHelperLines(value)
      return [lines.read(), lines.runs]
    }
    expect(set(null)).toEqual([null, 1])
    expect(set({ vertical: 1, horizontal: 2 })).toEqual([{ vertical: 1, horizontal: 2 }, 2])
    expect(set({ vertical: 1, horizontal: 2 })).toEqual([{ vertical: 1, horizontal: 2 }, 2])
    expect(set({ vertical: 1, horizontal: 3 })).toEqual([{ vertical: 1, horizontal: 3 }, 3])
    expect(set({ vertical: 2, horizontal: 3 })).toEqual([{ vertical: 2, horizontal: 3 }, 4])
    expect(set(null)).toEqual([null, 5])
  })
})

describe('nodesInitialized', () => {
  it('is true when the pane and each node in the view have a size', () => {
    const state = new FlowState()
    const initialized = counted(() => state.nodesInitialized)
    expect(initialized.read()).toBe(false)
    state.setNodes([placed('a')])
    expect(initialized.read()).toBe(false)
    state.setPaneSize(1_000, 1_000)
    expect(initialized.read()).toBe(true)
    state.setNodes([placed('a'), node('b')])
    expect(initialized.read()).toBe(false)
    state.setNodes([node('b'), placed('a')])
    expect(initialized.read()).toBe(false)
    state.setNodes([])
    expect(initialized.read()).toBe(false)
    expect(initialized.runs).toBe(3)
  })
})
