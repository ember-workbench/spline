// @vitest-environment jsdom
// Spline tests for the ported drag, connection and resize gestures, with real events.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ConnectionMode,
  Position,
  XYDrag,
  XYHandle,
  XYResizer,
  adoptUserNodes,
  type InternalNodeBase,
  type NodeBase,
} from '../src/index'

type Lookup = Map<string, InternalNodeBase>

const node = (id: string, x: number, y: number, extra: Partial<NodeBase> = {}): NodeBase => ({
  id,
  position: { x, y },
  data: {},
  measured: { width: 100, height: 40 },
  handles: [
    { id: null, type: 'source', position: Position.Right, x: 100, y: 20 },
    { id: null, type: 'target', position: Position.Left, x: 0, y: 20 },
  ],
  ...extra,
})

const lookupOf = (...nodes: NodeBase[]): Lookup => {
  const lookup: Lookup = new Map()
  adoptUserNodes(nodes, lookup, new Map())
  return lookup
}

const mouse = (type: string, x: number, y: number, init: MouseEventInit = {}) =>
  new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, ...init })

/** d3-drag puts its listeners on the view of the event, and jsdom takes only its own window. */
const view = () => document.defaultView

let pane: HTMLDivElement
let element: HTMLDivElement

/** A mouse event with a view, for d3-drag. */
const press = (type: string, x: number, y: number, target: EventTarget = element) => {
  const event = mouse(type, x, y)
  Object.defineProperty(event, 'view', { value: view() })
  target.dispatchEvent(event)
}

beforeEach(() => {
  vi.useFakeTimers()
  pane = document.createElement('div')
  element = document.createElement('div')
  pane.append(element)
  document.body.append(pane)
  pane.getBoundingClientRect = () => new DOMRect(0, 0, 1_000, 500)
})

afterEach(() => {
  vi.runAllTimers()
  pane.remove()
  vi.useRealTimers()
})

describe('XYDrag', () => {
  const start = (
    lookup: Lookup,
    options: Record<string, unknown> = {},
    nodeId?: string,
    handleSelector?: string,
  ) => {
    const log: string[] = []
    const items = {
      nodes: [],
      edges: [],
      nodeLookup: lookup,
      nodeExtent: [
        [-1_000, -1_000],
        [1_000, 1_000],
      ] as [[number, number], [number, number]],
      snapGrid: [10, 10] as [number, number],
      snapToGrid: false,
      nodeOrigin: [0, 0] as [number, number],
      multiSelectionActive: false,
      domNode: pane,
      transform: [0, 0, 1] as [number, number, number],
      autoPanOnNodeDrag: false,
      nodesDraggable: true,
      selectNodesOnDrag: true,
      nodeDragThreshold: 0,
      panBy: () => Promise.resolve(false),
      unselectNodesAndEdges: () => void log.push('unselect'),
      onSelectionDrag: () => void log.push('selection drag'),
      updateNodePositions: (dragged: Map<string, { position: object }>, dragging?: boolean) =>
        void log.push(
          [...dragged]
            .map(([id, { position }]) => `${id} ${Object.values(position).join()}`)
            .join(' | ') + (dragging ? '' : ' end'),
        ),
      ...options,
    }
    const instance = XYDrag({
      getStoreItems: () => items,
      onNodeMouseDown: id => void log.push(`down ${id}`),
      onDragStart: (_event, dragged) => void log.push(`start ${[...dragged.keys()].join()}`),
      onDragStop: () => void log.push('stop'),
    })
    instance.update({
      domNode: element,
      isSelectable: true,
      noDragClassName: 'nodrag',
      ...(nodeId ? { nodeId } : {}),
      ...(handleSelector ? { handleSelector } : {}),
    })
    return { log, instance }
  }
  const drag = (dx: number, dy: number, target?: EventTarget) => {
    press('mousedown', 50, 50, target)
    press('mousemove', 50 + dx, 50 + dy, document.body)
    press('mouseup', 50 + dx, 50 + dy, document.body)
  }

  it('moves one node, and tells the start, the move and the end', () => {
    const { log } = start(lookupOf(node('a', 0, 0), node('b', 200, 0, { selected: true })), {}, 'a')
    drag(30, 20)
    expect(log).toEqual(['down a', 'start a', 'a 30,20', 'a 30,20 end', 'stop'])
  })

  it('moves nothing below the threshold, or from an element that does not drag', () => {
    const { log } = start(lookupOf(node('a', 0, 0)), { nodeDragThreshold: 100 }, 'a')
    drag(30, 20)
    const button = document.createElement('button')
    button.className = 'nodrag'
    element.append(button)
    drag(300, 20, button)
    expect(log).toEqual([])
  })

  it('moves a selection on the grid with one offset, inside the extent', () => {
    const nodes = [node('a', 3, 0, { selected: true }), node('b', 201, 0, { selected: true })]
    const { log } = start(lookupOf(...nodes), {
      snapToGrid: true,
      nodeExtent: [
        [0, 0],
        [400, 400],
      ],
    })
    drag(24, 17)
    expect(log).toEqual([
      'start a,b',
      'a 30,20 | b 228,20',
      'selection drag',
      'a 30,20 | b 228,20 end',
      'stop',
    ])
    log.length = 0
    drag(900, 0)
    expect(log[1]).toMatch(/b 300,/)
  })

  it('moves a selected node with its selected parent, and not a second time', () => {
    const lookup = lookupOf(
      node('group', 0, 0, { selected: true }),
      node('child', 10, 10, { selected: true, parentId: 'group' }),
      node('box', 20, 20, { parentId: 'group' }),
      node('deep', 5, 5, { selected: true, parentId: 'box' }),
      node('still', 500, 0),
      node('inner', 7, 9, { selected: true, parentId: 'still' }),
    )
    const { log } = start(lookup)
    drag(30, 20)
    expect(log.slice(0, 2)).toEqual(['start group,inner', 'group 30,20 | inner 37,29'])
  })

  it('moves a selected node whose parent is not in the flow', () => {
    const lookup = lookupOf(
      node('gone', 0, 0),
      node('a', 1, 2, { selected: true, parentId: 'gone' }),
    )
    lookup.delete('gone')
    const { log } = start(lookup)
    drag(30, 20)
    expect(log[0]).toBe('start a')
  })

  it('moves the grabbed node with the selection when multi-selection is active', () => {
    const lookup = lookupOf(
      node('a', 0, 0),
      node('b', 200, 0, { selected: true }),
      node('c', 400, 0),
    )
    const { log } = start(lookup, { multiSelectionActive: true }, 'a')
    drag(30, 20)
    expect(log.slice(0, 3)).toEqual(['down a', 'start a,b', 'a 30,20 | b 230,20'])
  })

  it('moves only the nodes that can move', () => {
    const nodes = () => [
      node('a', 0, 0, { selected: true }),
      node('fixed', 200, 0, { selected: true, draggable: false }),
      node('free', 400, 0, { selected: true, draggable: true }),
    ]
    const all = start(lookupOf(...nodes()))
    drag(30, 20)
    expect(all.log[0]).toBe('start a,free')
    all.instance.destroy()
    const { log } = start(lookupOf(...nodes()), { nodesDraggable: false })
    drag(30, 20)
    expect(log[0]).toBe('start free')
  })

  it('tells no move when the extent holds the node at its place', () => {
    const { log } = start(lookupOf(node('a', 900, 960)), {}, 'a')
    drag(30, 20)
    expect(log).toEqual(['down a', 'start a', 'stop'])
  })

  it('keeps a selection with nodes of different sizes in the extent', () => {
    const big = node('big', 0, 0, { selected: true, measured: { width: 300, height: 200 } })
    const small = node('small', 200, 150, { selected: true, measured: { width: 40, height: 20 } })
    const nodeExtent = [
      [0, 0],
      [400, 260],
    ]
    const { log } = start(lookupOf(big, small), { nodeExtent })
    drag(900, 900)
    expect(log[1]).toBe('big 100,60 | small 300,210')
  })

  it('puts the first node of a selection on the grid, in both directions', () => {
    const nodes = [node('a', 3, 7, { selected: true }), node('b', 201, 52, { selected: true })]
    const { log } = start(lookupOf(...nodes), { snapToGrid: true })
    drag(24, 17)
    const [a, b] = log[1]!.split(' | ').map(text => text.split(' ')[1]!.split(',').map(Number))
    expect(a!.map(value => Math.abs(value % 10))).toEqual([0, 0])
    expect([b![0]! - a![0]!, b![1]! - a![1]!]).toEqual([198, 45])
  })

  it('starts a drag only from the handle, or from an element in it', () => {
    const handle = document.createElement('header')
    const title = document.createElement('span')
    handle.append(title)
    element.append(handle)
    const { log } = start(lookupOf(node('a', 0, 0)), {}, 'a', 'header')
    drag(30, 20)
    expect(log).toEqual([])
    drag(30, 20, title)
    expect(log[1]).toBe('start a')
  })

  it('does not drag from an element in a nodrag element, and ignores nodrag around the node', () => {
    const field = document.createElement('label')
    field.className = 'nodrag'
    const text = document.createElement('span')
    field.append(text)
    element.append(field)
    pane.className = 'nodrag'
    const { log } = start(lookupOf(node('a', 0, 0)), {}, 'a')
    drag(30, 20, text)
    expect(log).toEqual([])
    drag(30, 20)
    expect(log[1]).toBe('start a')
  })

  describe('what the handlers of the app get', () => {
    type Seen = Pick<NodeBase, 'id' | 'position' | 'dragging' | 'data'>
    const seen = ({ id, position, dragging, data }: NodeBase): Seen => ({
      id,
      position: { ...position },
      dragging,
      data,
    })
    const handlers = () => {
      const calls: { name: string; node?: Seen; nodes: Seen[] }[] = []
      const onNode = (name: string) => (_event: unknown, grabbed: NodeBase, all: NodeBase[]) =>
        void calls.push({ name, node: seen(grabbed), nodes: all.map(seen) })
      const onSelection = (name: string) => (_event: unknown, all: NodeBase[]) =>
        void calls.push({ name, nodes: all.map(seen) })
      const options = {
        onNodeDragStart: onNode('start'),
        onNodeDrag: onNode('drag'),
        onNodeDragStop: onNode('stop'),
        onSelectionDrag: onSelection('selection'),
      }
      return { calls, options }
    }
    const data = { label: 'A' }

    it('gives the grabbed node and each dragged node, at the new position', () => {
      const { calls, options } = handlers()
      const a = node('a', 1, 2, { selected: true, data })
      const lookup = lookupOf(node('b', 200, 0, { selected: true }), a)
      start(lookup, options, 'a')
      drag(30, 20)
      const at = (x: number, y: number, dragging: boolean) => {
        const grabbed = { id: 'a', position: { x: 1 + x, y: 2 + y }, dragging, data }
        const other = { id: 'b', position: { x: 200 + x, y }, dragging, data: {} }
        return { node: grabbed, nodes: [other, grabbed] }
      }
      expect(calls).toEqual([
        { name: 'start', ...at(0, 0, true) },
        { name: 'drag', ...at(30, 20, true) },
        { name: 'stop', ...at(30, 20, false) },
      ])
    })

    it('gives the grabbed node at its own position when only the selection can move', () => {
      const { calls, options } = handlers()
      const a = node('a', 1, 2, { selected: true, draggable: false })
      start(lookupOf(a, node('b', 200, 0, { selected: true })), options, 'a')
      drag(30, 20)
      expect(calls[1]).toMatchObject({
        name: 'drag',
        node: { id: 'a', position: { x: 1, y: 2 } },
        nodes: [{ id: 'b', position: { x: 230, y: 20 } }],
      })
    })

    it('gives the first node of a selection, and leaves out a node that went away', () => {
      const { calls, options } = handlers()
      const lookup = lookupOf(
        node('a', 0, 0, { selected: true }),
        node('b', 200, 0, { selected: true }),
      )
      start(lookup, options)
      press('mousedown', 50, 50)
      press('mousemove', 60, 60, document.body)
      lookup.delete('b')
      press('mousemove', 80, 80, document.body)
      press('mouseup', 80, 80, document.body)
      const names = calls.map(({ name, node: first, nodes }) =>
        [name, first?.id, nodes.map(({ id }) => id).join()].filter(Boolean).join(' '),
      )
      expect(names).toEqual([
        'start a a,b',
        'drag a a,b',
        'selection a,b',
        'drag a a',
        'selection a',
        'stop a a',
      ])
    })
  })

  it('ends when the node goes away, and resets the selection when a drag does not select', () => {
    const lookup = lookupOf(node('a', 0, 0))
    const { log } = start(lookup, { selectNodesOnDrag: false }, 'a')
    press('mousedown', 50, 50)
    press('mousemove', 60, 60, document.body)
    lookup.delete('a')
    press('mousemove', 80, 80, document.body)
    press('mouseup', 80, 80, document.body)
    expect(log).toEqual(['unselect', 'start a', 'a 10,10', 'a 10,10 end'])
  })

  it('stops the click after a drag, and has no listener after destroy', () => {
    const { log, instance } = start(lookupOf(node('a', 0, 0)), {}, 'a')
    const clicked = vi.fn()
    pane.addEventListener('click', clicked)
    drag(30, 20)
    pane.dispatchEvent(mouse('click', 0, 0))
    expect(clicked).not.toHaveBeenCalled()
    vi.runAllTimers()
    pane.dispatchEvent(mouse('click', 0, 0))
    expect(clicked).toHaveBeenCalledOnce()
    log.length = 0
    instance.destroy()
    drag(30, 20)
    expect(log).toEqual([])
  })
})

describe('XYResizer', () => {
  const start = (lookup: Lookup, options: Record<string, unknown> = {}) => {
    const log: unknown[] = []
    const instance = XYResizer({
      domNode: element,
      nodeId: 'a',
      getStoreItems: () => ({
        nodeLookup: lookup,
        transform: [0, 0, 1],
        snapToGrid: false,
        nodeOrigin: [0, 0],
        paneDomNode: pane,
      }),
      onChange: (change, children) => void log.push(change, ...children),
      onEnd: change => void log.push(['end', change]),
    })
    instance.update({
      controlPosition: 'top-left',
      boundaries: { minWidth: 10, minHeight: 10, maxWidth: 500, maxHeight: 500 },
      keepAspectRatio: false,
      onResizeStart: undefined,
      onResize: undefined,
      onResizeEnd: undefined,
      shouldResize: undefined,
      ...options,
    })
    return { log, instance }
  }
  const drag = (dx: number, dy: number) => {
    press('mousedown', 50, 50)
    press('mousemove', 50 + dx, 50 + dy, document.body)
    press('mouseup', 50 + dx, 50 + dy, document.body)
  }

  it('moves the node and keeps its children at their place', () => {
    const { log, instance } = start(
      lookupOf(node('a', 100, 100), node('c', 20, 10, { parentId: 'a' })),
    )
    drag(-10, -5)
    expect(log).toEqual([
      { x: 90, y: 95, width: 110, height: 45 },
      { id: 'c', position: { x: 30, y: 15 }, extent: undefined },
      ['end', { x: 90, y: 95, width: 110, height: 45 }],
    ])
    log.length = 0
    instance.destroy()
    drag(-10, -5)
    expect(log).toEqual([])
  })

  it('changes one side with resizeDirection, and nothing when shouldResize refuses', () => {
    const one = start(lookupOf(node('a', 0, 0)), {
      controlPosition: 'bottom-right',
      resizeDirection: 'horizontal',
    })
    drag(20, 20)
    expect(one.log[0]).toEqual({ width: 120, height: 40 })
    one.instance.destroy()
    const refused = start(lookupOf(node('a', 0, 0)), { shouldResize: () => false })
    drag(20, 20)
    expect(refused.log).toEqual([['end', { x: 0, y: 0, width: 100, height: 40 }]])
  })

  it('stays in the parent, and around a child with extent parent', () => {
    const inParent = start(
      lookupOf(
        node('p', 0, 0, { measured: { width: 150, height: 100 } }),
        node('a', 10, 10, { parentId: 'p', extent: 'parent' }),
      ),
      { controlPosition: 'bottom-right' },
    )
    drag(400, 400)
    expect(inParent.log[0]).toEqual({ width: 140, height: 90 })
    inParent.instance.destroy()
    const around = start(
      lookupOf(
        node('a', 0, 0),
        node('c', 5, 5, { parentId: 'a', extent: 'parent', measured: { width: 60, height: 20 } }),
      ),
      { controlPosition: 'bottom-right' },
    )
    drag(-90, -39)
    expect(around.log[0]).toEqual({ width: 65, height: 25 })
  })
})

describe('XYHandle', () => {
  const setup = (options: Record<string, unknown> = {}) => {
    const log: string[] = []
    const lookup = lookupOf(node('a', 0, 0), node('b', 300, 0))
    const handle = (nodeId: string, type: string) => {
      const handleElement = document.createElement('div')
      handleElement.className = `x-flow__handle ${type} connectable connectableend`
      handleElement.dataset['id'] = `f-${nodeId}-null-${type}`
      handleElement.dataset['nodeid'] = nodeId
      pane.append(handleElement)
      return handleElement
    }
    const from = handle('a', 'source')
    handle('b', 'target')
    document.elementFromPoint = () => null
    from.addEventListener('mousedown', event =>
      XYHandle.onPointerDown(event, {
        connectionMode: ConnectionMode.Strict,
        connectionRadius: 20,
        handleId: null,
        nodeId: 'a',
        isTarget: false,
        domNode: pane,
        nodeLookup: lookup,
        lib: 'x',
        flowId: 'f',
        autoPanOnConnect: false,
        panBy: () => Promise.resolve(false),
        cancelConnection: () => void log.push('cancel'),
        updateConnection: connection =>
          void log.push(
            connection.inProgress ? `to ${connection.toNode?.id} ${connection.isValid}` : '',
          ),
        onConnect: connection => void log.push(`connect ${connection.source}-${connection.target}`),
        onConnectStart: () => void log.push('start'),
        onConnectEnd: () => void log.push('end'),
        getTransform: () => [0, 0, 1],
        getFromHandle: () => lookup.get('a')!.internals.handleBounds!.source![0]!,
        handleDomNode: from,
        ...options,
      }),
    )
    return { log, from }
  }
  const drag = (from: Element, x: number, y: number) => {
    from.dispatchEvent(mouse('mousedown', 100, 20))
    document.dispatchEvent(mouse('mousemove', x, y))
    document.dispatchEvent(mouse('mouseup', x, y))
  }

  it('connects to a handle in the radius', () => {
    const { log, from } = setup()
    drag(from, 295, 22)
    expect(log).toEqual(['to undefined null', 'start', 'to b true', 'connect a-b', 'end', 'cancel'])
  })

  it('does not connect over the pane, or when the app refuses', () => {
    const away = setup()
    drag(away.from, 200, 200)
    expect(away.log).toEqual(['to undefined null', 'start', 'to undefined null', 'end', 'cancel'])
    const refused = setup({ isValidConnection: () => false })
    drag(refused.from, 295, 22)
    expect(refused.log).toContain('to b false')
    expect(refused.log).not.toContain('connect a-b')
  })

  it('starts nothing below the threshold, and listens no more after the release', () => {
    const { log, from } = setup({ dragThreshold: 50 })
    drag(from, 110, 20)
    expect(log).toEqual(['cancel'])
    document.dispatchEvent(mouse('mousemove', 295, 22))
    expect(log).toEqual(['cancel'])
  })
})
