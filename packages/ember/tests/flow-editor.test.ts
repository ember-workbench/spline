// @vitest-environment jsdom
// The editor actions of a Flow with no Ember: a host with a list of nodes and edges, as an app
// has it. Each change goes through the host to the lists and to the state, as `@onNodesChange`
// does.
import { describe, expect, it } from 'vitest'
import { updateEdges, updateNodes, type EdgeBase, type NodeBase } from '@spline-ts/core'
import { DEFAULT_TEXTS, FlowEditor, type FlowEditorHost } from '../src/flow-editor.ts'
import { FlowState } from '../src/flow-state.ts'

type Host = FlowEditorHost<NodeBase, EdgeBase>

const node = (id: string, x = 0, y = 0, extra: Partial<NodeBase> = {}): NodeBase => ({
  id,
  data: {},
  position: { x, y },
  measured: { width: 100, height: 40 },
  ...extra,
})
const edge = (source: string, target: string, extra: Partial<EdgeBase> = {}): EdgeBase => ({
  id: `${source}-${target}`,
  source,
  target,
  ...extra,
})

function makeEditor(
  nodes: NodeBase[],
  edges: EdgeBase[] = [],
  options: Partial<Pick<Host, 'editable' | 'selectable'>> = {},
) {
  const state = new FlowState<NodeBase, EdgeBase>()
  state.setNodes(nodes)
  state.setEdges(edges)
  const log: string[] = []
  const host = {
    state,
    nodes,
    edges,
    texts: DEFAULT_TEXTS,
    groupLabel: 'Group',
    editable: true,
    selectable: true,
    gridStep: [10, 20] as [number, number],
    emitNodes(changes: Parameters<Host['emitNodes']>[0]) {
      log.push(`nodes ${changes.map(change => change.type).join(' ')}`)
      host.nodes = updateNodes(host.nodes, changes)
      state.setNodes(host.nodes)
    },
    emitEdges(changes: Parameters<Host['emitEdges']>[0]) {
      log.push(`edges ${changes.map(change => change.type).join(' ')}`)
      host.edges = updateEdges(host.edges, changes)
      state.setEdges(host.edges)
    },
    focusNode: (id: string) => void log.push(`focus ${id}`),
    focusPane: () => void log.push('focus pane'),
    onDelete: (gone: { nodes: NodeBase[]; edges: EdgeBase[] }) =>
      void log.push(
        `deleted ${[...gone.nodes, ...gone.edges].map(item => item.id).join(' ') || '-'}`,
      ),
    ...options,
  }
  const editor = new FlowEditor<NodeBase, EdgeBase>(host)
  const press = (key: string, init: KeyboardEventInit = {}, target: Element = document.body) => {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init })
    let used = false
    target.addEventListener('keydown', () => (used = editor.keyDown(event)), { once: true })
    target.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(used)
    return used
  }
  return {
    state,
    host,
    editor,
    press,
    log,
    ids: () => host.nodes.map(item => item.id),
    edgeIds: () => host.edges.map(item => item.id),
    selected: () => [...host.nodes, ...host.edges].filter(i => i.selected).map(i => i.id),
    at: (id: string) => host.nodes.find(item => item.id === id)?.position,
  }
}

const CTRL = { ctrlKey: true }
const SHIFT = { shiftKey: true }

describe('the keys', () => {
  it('leaves a key that it does not know, and a key of a field or with Alt', () => {
    const { press, log } = makeEditor([node('a', 0, 0, { selected: true })])
    expect(press('b')).toBe(false)
    expect(press('b', CTRL)).toBe(false)
    expect(press('ArrowLeft', CTRL)).toBe(false)
    expect(press('Delete', CTRL)).toBe(false)
    expect(press('Enter', CTRL)).toBe(false)
    expect(press('z')).toBe(false)
    expect(press('Delete', { altKey: true })).toBe(false)
    for (const tag of ['input', 'textarea', 'select'])
      expect(press('Delete', {}, document.createElement(tag))).toBe(false)
    const text = document.createElement('p')
    Object.defineProperty(text, 'isContentEditable', { value: true })
    expect(press('Delete', {}, text)).toBe(false)
    expect(log).toEqual([])
  })

  it('selects all, nothing, and the node with focus', () => {
    const { press, selected, state } = makeEditor(
      [node('a'), node('b'), node('c')],
      [edge('a', 'b', { selected: true })],
    )
    expect(press('a', CTRL)).toBe(true)
    expect(selected()).toEqual(['a', 'b', 'c'])
    expect(press('Escape')).toBe(true)
    expect(selected()).toEqual([])
    expect(press('Enter')).toBe(true)
    expect(selected()).toEqual([])
    state.setFocused('b')
    expect(press('Enter')).toBe(true)
    expect(selected()).toEqual(['b'])
    state.setFocused('c')
    expect(press(' ', SHIFT)).toBe(true)
    expect(selected()).toEqual(['b', 'c'])
    expect(press(' ')).toBe(true)
    expect(selected()).toEqual(['c'])
    expect(press('Escape', CTRL)).toBe(true)
    expect(selected()).toEqual([])
  })

  it('leaves the keys of the selection when the flow is not selectable', () => {
    const { press, log, state } = makeEditor([node('a')], [], { selectable: false })
    state.setFocused('a')
    expect(press('a', CTRL)).toBe(false)
    expect(press('Escape')).toBe(false)
    expect(press('Enter')).toBe(false)
    expect(press(' ')).toBe(false)
    expect(log).toEqual([])
  })

  it('copies, cuts, pastes, undoes and redoes, also with Meta and with a capital', () => {
    const { press, ids, selected } = makeEditor([node('a', 0, 0, { selected: true }), node('b')])
    expect(press('v', CTRL)).toBe(true)
    expect(ids()).toEqual(['a', 'b'])
    expect(press('c', { metaKey: true })).toBe(true)
    expect(press('v', CTRL)).toBe(true)
    expect(ids()).toHaveLength(3)
    const [, , copy] = ids()
    expect(selected()).toEqual([copy])
    expect(press('x', CTRL)).toBe(true)
    expect(ids()).toEqual(['a', 'b'])
    expect(press('z', CTRL)).toBe(true)
    expect(ids()).toEqual(['a', 'b', copy])
    expect(press('z', CTRL)).toBe(true)
    expect(ids()).toEqual(['a', 'b'])
    expect(press('Z', { ...CTRL, ...SHIFT })).toBe(true)
    expect(ids()).toEqual(['a', 'b', copy])
    expect(press('y', CTRL)).toBe(true)
    expect(ids()).toEqual(['a', 'b'])
  })

  it('groups and ungroups the selected nodes', () => {
    const { press, host, at } = makeEditor([
      node('a', 100, 100, { selected: true }),
      node('b', 300, 100, { selected: true }),
      node('c', 500, 100),
    ])
    expect(press('g', CTRL)).toBe(true)
    const group = host.nodes.find(item => item.type === 'group')
    expect(group?.data['label']).toBe('Group')
    expect(host.nodes.filter(item => item.parentId === group?.id).map(i => i.id)).toEqual([
      'a',
      'b',
    ])
    host.emitNodes(host.nodes.map(({ id }) => ({ type: 'select', id, selected: id === group?.id })))
    expect(press('G', { ...CTRL, ...SHIFT })).toBe(true)
    expect(host.nodes.some(item => item.type === 'group' || item.parentId)).toBe(false)
    expect(at('a')).toEqual({ x: 100, y: 100 })
    expect(at('b')).toEqual({ x: 300, y: 100 })
  })

  it('deletes with Delete and with Backspace', () => {
    for (const key of ['Delete', 'Backspace']) {
      const { press, ids } = makeEditor([node('a', 0, 0, { selected: true }), node('b')])
      expect(press(key)).toBe(true)
      expect(ids()).toEqual(['b'])
    }
  })
})

describe('the focus', () => {
  const cross = (extra: Partial<NodeBase> = {}) => [
    node('mid', 300, 300),
    node('left', 0, 300),
    node('right', 600, 300),
    node('up', 300, 0),
    node('down', 300, 600),
    node('near', 450, 300, extra),
  ]

  it('goes to the nearest node in the direction of the arrow', () => {
    for (const direction of ['Left', 'Right', 'Up', 'Down']) {
      const { press, log, state } = makeEditor(cross({ hidden: true }))
      state.setFocused('mid')
      expect(press(`Arrow${direction}`)).toBe(true)
      expect(log).toEqual([`focus ${direction.toLowerCase()}`])
      expect(state.activeId).toBe(direction.toLowerCase())
    }
  })

  it('starts at the node in the tab order, and stays when there is no node there', () => {
    const { press, log } = makeEditor([node('a', 0, 0), node('b', 200, 0)])
    press('ArrowLeft')
    expect(log).toEqual([])
    press('ArrowRight')
    expect(log).toEqual(['focus b'])
    const empty = makeEditor([])
    expect(empty.press('ArrowRight')).toBe(true)
    expect(empty.log).toEqual([])
  })

  it('goes over the children of a collapsed group', () => {
    const { press, log } = makeEditor([
      node('a', 0, 0),
      node('g', 400, 0, { type: 'group', data: { collapsed: true } }),
      node('child', -200, 0, { parentId: 'g' }),
    ])
    press('ArrowRight')
    expect(log).toEqual(['focus g'])
  })
})

describe('a move with the keys', () => {
  it('moves the selected nodes one grid step in each direction', () => {
    const { press, at, state } = makeEditor([
      node('a', 0, 0, { selected: true }),
      node('b', 50, 50),
    ])
    press('ArrowLeft', SHIFT)
    expect(at('a')).toEqual({ x: -10, y: 0 })
    press('ArrowUp', SHIFT)
    expect(at('a')).toEqual({ x: -10, y: -20 })
    press('ArrowRight', SHIFT)
    press('ArrowRight', SHIFT)
    press('ArrowDown', SHIFT)
    press('ArrowDown', SHIFT)
    expect(at('a')).toEqual({ x: 10, y: 20 })
    expect(at('b')).toEqual({ x: 50, y: 50 })
    expect(state.liveMessage).toBe(DEFAULT_TEXTS.moved('a', { x: 10, y: 20 }))
    press('ArrowRight', SHIFT)
    expect(state.liveMessage).toBe(DEFAULT_TEXTS.moved('a', { x: 20, y: 20 }))
    press('z', CTRL)
    expect(at('a')).toEqual({ x: 10, y: 20 })
  })

  it('moves the node with focus when no node is selected, and tells a count for more nodes', () => {
    const { press, at, state, log } = makeEditor([node('a'), node('b')])
    press('ArrowRight', SHIFT)
    expect(log).toEqual([])
    state.setFocused('b')
    press('ArrowRight', SHIFT)
    expect(at('a')).toEqual({ x: 0, y: 0 })
    expect(at('b')).toEqual({ x: 10, y: 0 })
    press('a', CTRL)
    press('ArrowRight', SHIFT)
    expect(state.liveMessage).toBe(DEFAULT_TEXTS.moveMany(2))
  })

  it('does not move a fixed node, or a node of a flow that is not editable', () => {
    const fixed = makeEditor([node('a', 0, 0, { selected: true, draggable: false })])
    fixed.press('ArrowRight', SHIFT)
    expect(fixed.log).toEqual([])
    const locked = makeEditor([node('a', 0, 0, { selected: true })], [], { editable: false })
    expect(locked.press('ArrowRight', SHIFT)).toBe(true)
    expect(locked.log).toEqual([])
  })
})

describe('a delete', () => {
  it('takes the children at each depth, and the edges of the nodes', () => {
    const { press, ids, edgeIds, log, state } = makeEditor(
      [
        node('deep', 0, 0, { parentId: 'child' }),
        node('child', 0, 0, { parentId: 'g' }),
        node('g', 0, 0, { type: 'group', selected: true }),
        node('x'),
        node('y'),
      ],
      [edge('x', 'deep'), edge('child', 'x'), edge('x', 'y')],
    )
    state.setFocused('child')
    press('Delete')
    expect(ids()).toEqual(['x', 'y'])
    expect(edgeIds()).toEqual(['x-y'])
    expect(log).toEqual([
      'focus pane',
      'nodes remove remove remove',
      'edges remove remove',
      'deleted deep child g x-deep child-x',
    ])
    expect(state.liveMessage).toBe(DEFAULT_TEXTS.deleted(3, 2))
    press('z', CTRL)
    expect(ids()).toEqual(['deep', 'child', 'g', 'x', 'y'])
  })

  it('takes a selected edge, and keeps what is not deletable', () => {
    const { press, ids, edgeIds, log, state } = makeEditor(
      [node('a', 0, 0, { selected: true, deletable: false }), node('b')],
      [
        edge('a', 'b', { selected: true }),
        edge('b', 'a', { selected: true, deletable: false }),
        edge('a', 'a'),
      ],
    )
    state.setFocused('a')
    press('Delete')
    expect(ids()).toEqual(['a', 'b'])
    expect(edgeIds()).toEqual(['b-a', 'a-a'])
    expect(log).toEqual(['edges remove', 'deleted a-b'])
  })

  it('does nothing with no selection, or when the flow is not editable', () => {
    const none = makeEditor([node('a')], [edge('a', 'a')])
    none.press('Delete')
    expect(none.log).toEqual([])
    const locked = makeEditor([node('a', 0, 0, { selected: true })], [], { editable: false })
    locked.press('Delete')
    expect(locked.log).toEqual([])
  })
})

describe('a paste', () => {
  const copied = () => {
    const made = makeEditor(
      [node('a', 100, 50, { selected: true }), node('b', 0, 0)],
      [edge('b', 'b', { selected: true })],
    )
    made.press('c', CTRL)
    return made
  }

  it('goes to the given point, to the pointer, or next to the copied nodes', () => {
    const given = copied()
    given.editor.paste({ x: 7, y: 8 })
    const last = (made: ReturnType<typeof copied>) => made.host.nodes.at(-1)?.position
    const pointed = copied()
    pointed.state.pointer = { x: 7, y: 8 }
    pointed.press('v', CTRL)
    expect(last(pointed)).toEqual(last(given))
    const beside = copied()
    beside.press('v', CTRL)
    const offset = copied()
    offset.editor.paste({ x: 124, y: 74 })
    expect(last(beside)).toEqual(last(offset))
    expect(last(beside)).not.toEqual(last(given))
    expect(beside.state.liveMessage).toBe(DEFAULT_TEXTS.pasted(1))
    expect(beside.host.edges.map(item => item.selected)).toEqual([false])
  })

  it('does nothing in a flow that is not editable', () => {
    const made = copied()
    made.host.editable = false
    made.press('v', CTRL)
    expect(made.ids()).toEqual(['a', 'b'])
  })
})

describe('the other actions', () => {
  it('selects nodes with the changes only', () => {
    const { editor, log, selected } = makeEditor(
      [node('a', 0, 0, { selected: true }), node('b'), node('c')],
      [edge('a', 'b')],
    )
    editor.select(new Set(['a', 'b']))
    expect(log).toEqual(['nodes select'])
    expect(selected()).toEqual(['a', 'b'])
    editor.select(new Set(['a', 'b']))
    expect(log).toEqual(['nodes select'])
  })

  it('gives a label from ariaLabel, from the data, or the id', () => {
    const { editor } = makeEditor([
      node('a', 0, 0, { ariaLabel: 'Aria', data: { label: 'Data' } }),
      node('b', 0, 0, { data: { label: 7 } }),
      node('c', 0, 0, { data: { label: {} } }),
    ])
    expect(['a', 'b', 'c', 'none'].map(id => editor.label(id))).toEqual(['Aria', '7', 'c', 'none'])
  })

  it('adds nodes, changes data, collapses a group, and gives a free id', () => {
    const { editor, host, ids, state } = makeEditor([node('g-1', 0, 0, { type: 'group' })])
    expect(editor.uniqueId('g')).toBe('g-2')
    editor.add([node('g-2')], [edge('g-1', 'g-2')])
    expect(ids()).toEqual(['g-1', 'g-2'])
    expect(editor.uniqueId('g')).toBe('g-3')
    editor.updateData('g-2', { name: 'n' })
    expect(host.nodes[1]?.data).toEqual({ name: 'n' })
    editor.toggleCollapse('g-1')
    expect(host.nodes[0]?.data).toEqual({ collapsed: true })
    expect(state.liveMessage).toBe(DEFAULT_TEXTS.collapsed('g-1', true))
    editor.toggleCollapse('g-1')
    expect(host.nodes[0]?.data).toEqual({ collapsed: false })
    editor.toggleCollapse('none')
    editor.undo()
    expect(host.nodes[0]?.data).toEqual({ collapsed: true })
  })

  it('keeps the parent of a group when it goes away', () => {
    const { press, host } = makeEditor([
      node('outer', 5, 5, { type: 'group' }),
      node('g', 10, 10, { type: 'group', selected: true, parentId: 'outer' }),
      node('a', 1, 2, { parentId: 'g' }),
    ])
    press('g', { ...CTRL, ...SHIFT })
    expect(host.nodes.map(({ id, parentId, position }) => [id, parentId, position])).toEqual([
      ['outer', undefined, { x: 5, y: 5 }],
      ['a', 'outer', { x: 11, y: 12 }],
    ])
  })
})
