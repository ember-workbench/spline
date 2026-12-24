// @vitest-environment jsdom
// Spline tests for the ported utils that no other test calls.
import { describe, expect, it, vi } from 'vitest'
import {
  NodeChangeset,
  Position,
  adoptUserNodes,
  areConnectionMapsEqual,
  changeParentNode,
  getElementsToRemove,
  getNodeToolbarTransform,
  getSmoothStepPath,
  shallowNodeData,
  updateConnectionLookup,
  type EdgeBase,
  type InternalNodeBase,
  type NodeBase,
  type NodeConnection,
} from '../src/index'
import { createFilter, type FilterParams } from '../src/xypanzoom/filter'

const node = (id: string, extra: Partial<NodeBase> = {}): NodeBase => ({
  id,
  position: { x: 10, y: 20 },
  data: {},
  measured: { width: 100, height: 40 },
  ...extra,
})

describe('getNodeToolbarTransform', () => {
  it('puts the toolbar on each side, with each alignment', () => {
    const rect = { x: 10, y: 20, width: 100, height: 40 }
    const at = (position: Position, align: 'start' | 'center' | 'end') =>
      getNodeToolbarTransform(rect, { x: 1, y: 2, zoom: 2 }, position, 5, align)
    expect(at(Position.Top, 'center')).toBe('translate(121px, 37px) translate(-50%, -100%)')
    expect(at(Position.Bottom, 'start')).toBe('translate(21px, 127px) translate(0%, 0%)')
    expect(at(Position.Left, 'end')).toBe('translate(16px, 122px) translate(-100%, -100%)')
    expect(at(Position.Right, 'center')).toBe('translate(226px, 82px) translate(0%, -50%)')
  })
})

describe('changeParentNode', () => {
  const lookup = new Map<string, InternalNodeBase>()
  adoptUserNodes([node('p'), node('a', { origin: [0.5, 1] })], lookup, new Map())
  const change = (id: string, parentId: string | null) => {
    const update = vi.fn()
    changeParentNode(id, lookup, parentId, [0, 0], update)
    return update.mock.calls[0]?.[0] as unknown
  }

  it('gives the position in the new parent, or in the flow', () => {
    expect(change('a', 'p')).toEqual({ nodeId: 'a', parentId: 'p', x: 0, y: 0 })
    expect(change('a', null)).toEqual({ nodeId: 'a', parentId: null, x: 10, y: 20 })
  })

  it('does nothing for a node that is not there, or for the node itself', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(change('none', 'p')).toBeUndefined()
    expect(change('a', 'none')).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(2)
    expect(change('a', 'a')).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })
})

describe('shallowNodeData', () => {
  it('compares the id, the type and the data object', () => {
    const data = {}
    const a = { id: 'a', type: 't', data }
    expect(shallowNodeData(a, { ...a })).toBe(true)
    expect(shallowNodeData([a], { ...a })).toBe(true)
    expect(shallowNodeData(a, null)).toBe(false)
    expect(shallowNodeData([a, a], [a])).toBe(false)
    for (const other of [{ id: 'b' }, { type: 'u' }, { data: {} }])
      expect(shallowNodeData(a, { ...a, ...other })).toBe(false)
  })
})

describe('areConnectionMapsEqual', () => {
  it('compares the connections by object', () => {
    const connection = { edgeId: 'e' } as NodeConnection
    const map = (...items: [string, NodeConnection][]) => new Map(items)
    expect(areConnectionMapsEqual(undefined, undefined)).toBe(true)
    expect(areConnectionMapsEqual(map(), map())).toBe(true)
    expect(areConnectionMapsEqual(map(), undefined)).toBe(false)
    expect(areConnectionMapsEqual(map(['k', connection]), map(['k', connection]))).toBe(true)
    expect(areConnectionMapsEqual(map(['k', connection]), map(['l', connection]))).toBe(false)
    expect(areConnectionMapsEqual(map(['k', connection]), map(['k', { ...connection }]))).toBe(
      false,
    )
  })
})

describe('Changeset.getByType', () => {
  it('gives the changes of one type, and the add changes', () => {
    const changes = new NodeChangeset([
      { type: 'select', id: 'a', selected: true },
      { type: 'remove', id: 'b' },
      { type: 'select', id: 'b', selected: false },
      { type: 'add', id: 'c', item: node('c') },
    ])
    expect(changes.getByType('select').map(change => change.id)).toEqual(['a', 'b'])
    expect(changes.getByType('add').map(change => change.id)).toEqual(['c'])
    expect(changes.getByType('position')).toEqual([])
  })
})

describe('updateConnectionLookup', () => {
  const edge = (id: string, extra: Partial<EdgeBase> = {}): EdgeBase => ({
    id,
    source: 'a',
    target: 'b',
    ...extra,
  })

  it('keeps the maps of a change that is not of the ends, and moves a changed end', () => {
    const connections = new Map()
    const edges = new Map()
    updateConnectionLookup(connections, edges, [edge('1', { sourceHandle: 'h' }), edge('2')])
    expect([...connections.keys()].sort()).toEqual(['a', 'a-source', 'a-source-h', 'b', 'b-target'])
    const before = connections.get('a')
    const same = updateConnectionLookup(connections, edges, [
      edge('1', { sourceHandle: 'h', selected: true }),
      edges.get('2')!,
    ])
    expect([...same.updatedEdges]).toEqual(['1'])
    expect(connections.get('a')).toBe(before)
    updateConnectionLookup(connections, edges, [edge('1', { target: 'c' })])
    expect([...connections.keys()].sort()).toEqual(['a', 'a-source', 'c', 'c-target'])
    expect(before.size).toBe(2)
  })
})

describe('getElementsToRemove', () => {
  const nodes = [node('g'), node('c', { parentId: 'g' }), node('d', { parentId: 'c' }), node('k')]
  const edges: EdgeBase[] = [
    { id: 'gk', source: 'g', target: 'k' },
    { id: 'kk', source: 'k', target: 'k' },
    { id: 'dk', source: 'd', target: 'k', deletable: false },
  ]
  const remove = (onBeforeDelete?: () => Promise<boolean>) =>
    getElementsToRemove({
      nodesToRemove: [{ id: 'g' }],
      edgesToRemove: [{ id: 'kk' }],
      nodes,
      edges,
      ...(onBeforeDelete ? { onBeforeDelete } : {}),
    })

  it('takes the children at each depth, and their edges that are deletable', async () => {
    const removed = await remove()
    expect(removed.nodes.map(item => item.id)).toEqual(['g', 'c', 'd'])
    expect(removed.edges.map(item => item.id)).toEqual(['gk', 'kk'])
    expect(await remove(() => Promise.resolve(false))).toEqual({ nodes: [], edges: [] })
    expect(await remove(() => Promise.resolve(true))).toEqual(removed)
  })
})

describe('getSmoothStepPath', () => {
  const path = (sourcePosition: Position, targetPosition: Position, x: number, y: number) =>
    getSmoothStepPath({
      sourceX: 0,
      sourceY: 0,
      sourcePosition,
      targetX: x,
      targetY: y,
      targetPosition,
      borderRadius: 0,
    }).slice(0, 3)

  it('routes between opposite, equal and mixed sides', () => {
    expect(path(Position.Right, Position.Left, 100, 50)).toEqual([
      'M0 0L 50,0Q 50,0 50,0L 50,50Q 50,50 50,50L100 50',
      50,
      25,
    ])
    expect(path(Position.Right, Position.Right, 100, 50)).toEqual([
      'M0 0L 120,0Q 120,0 120,0L 120,50Q 120,50 120,50L100 50',
      70,
      0,
    ])
    expect(path(Position.Right, Position.Top, 100, 50)).toEqual([
      'M0 0L 100,0Q 100,0 100,0L100 50',
      60,
      0,
    ])
  })
})

describe('createFilter', () => {
  const params: FilterParams = {
    panActivationKeyPressed: false,
    zoomActivationKeyPressed: false,
    zoomOnScroll: true,
    zoomOnPinch: true,
    panOnDrag: true,
    panOnScroll: false,
    zoomOnDoubleClick: true,
    userSelectionActive: false,
    noWheelClassName: 'nowheel',
    noPanClassName: 'nopan',
    lib: 'x',
    connectionInProgress: false,
  }
  const allows = (event: Event, options: Partial<FilterParams> = {}, className = '') => {
    const target = document.createElement('div')
    target.className = className
    target.dispatchEvent(event)
    return createFilter({ ...params, ...options })(event as MouseEvent)
  }
  const down = (init: MouseEventInit = {}) => new MouseEvent('mousedown', init)
  const wheel = (init: WheelEventInit = {}) => new WheelEvent('wheel', init)

  it('allows a drag and a wheel, and stops them in a selection or with no interaction', () => {
    expect([allows(down()), allows(wheel())]).toEqual([true, true])
    expect(allows(down(), { userSelectionActive: true })).toBe(false)
    const none = {
      zoomOnScroll: false,
      zoomOnPinch: false,
      panOnDrag: false,
      zoomOnDoubleClick: false,
    }
    expect(allows(wheel(), none)).toBe(false)
  })

  it('reads the classes of the target', () => {
    expect(allows(wheel(), {}, 'nowheel')).toBe(false)
    expect(allows(down(), {}, 'nowheel')).toBe(true)
    expect(allows(down(), {}, 'nopan')).toBe(false)
    expect(allows(wheel(), {}, 'nopan')).toBe(true)
    expect(allows(wheel(), { panOnScroll: true }, 'nopan')).toBe(false)
    expect(allows(down({ button: 1 }), {}, 'nopan x-flow__node')).toBe(true)
  })

  it('reads the buttons, Ctrl and a connection', () => {
    expect(allows(down({ button: 2 }))).toBe(false)
    expect(allows(down({ button: 2 }), { panOnDrag: [2] })).toBe(true)
    expect(allows(down(), { panOnDrag: [2] })).toBe(false)
    expect(allows(down(), { panOnDrag: false })).toBe(false)
    expect(allows(down({ ctrlKey: true }))).toBe(false)
    expect(allows(down({ ctrlKey: true }), { panActivationKeyPressed: true })).toBe(true)
    expect(allows(wheel({ ctrlKey: true }))).toBe(true)
    expect(allows(wheel({ ctrlKey: true }), { zoomOnPinch: false })).toBe(false)
    expect(allows(wheel(), { zoomOnScroll: false })).toBe(false)
    expect(allows(down(), { connectionInProgress: true })).toBe(false)
    expect(allows(wheel(), { connectionInProgress: true })).toBe(true)
  })
})
