// FR-14 and WI-19 of the plan: a Switchyard machine as Spline nodes and edges, its active states,
// and the edges of the transitions that it takes.
import { describe, expect, it } from 'vitest'
import {
  createInterpreter,
  manualClock,
  type InspectionEvent,
  type MachineConfig,
} from '@switchyard-ts/core'
import {
  acyclicEdges,
  activeStateIds,
  fitHeaders,
  machineGraph,
  markActive,
  markFlashed,
  placeNodes,
  takenEdgeIds,
  type StatechartNode,
} from '../src/switchyard/convert.ts'

const canPause = Object.defineProperty(() => true, 'name', { value: 'canPause' })

/** A media player: a compound state, a parallel state with two regions, and a final state. */
const PLAYER: MachineConfig = {
  initial: 'idle',
  on: { eject: { target: 'ejected' } },
  states: {
    idle: { on: { load: { target: 'loading' } } },
    loading: {
      initial: 'fetching',
      states: {
        fetching: { after: { 600: { target: 'loading.buffering' } } },
        buffering: { on: { ready: { target: 'ready' } } },
      },
      invoke: [{ id: 'fetch', src: () => () => undefined, onError: { target: 'idle' } }],
    },
    ready: {
      type: 'parallel',
      on: { stop: { target: 'idle' } },
      states: {
        playback: {
          states: {
            paused: { on: { play: { target: 'ready.playback.playing' } } },
            playing: { on: { pause: { target: 'ready.playback.paused', guard: canPause } } },
          },
        },
        sound: {
          states: {
            loud: { on: { mute: { target: 'ready.sound.muted' } } },
            muted: { on: { unmute: { target: 'ready.sound.loud' } } },
          },
        },
      },
    },
    ejected: { type: 'final' },
  },
}

const byId = (nodes: readonly StatechartNode[]) => new Map(nodes.map(node => [node.id, node]))

describe('machineGraph', () => {
  it('makes a node for each state, a group for each compound state, and markers', () => {
    const { nodes } = machineGraph(PLAYER)
    const nodesById = byId(nodes)
    expect(nodes.map(node => node.id)).toEqual([
      '(root)#initial',
      '(root)#any',
      'idle',
      'loading',
      'loading#initial',
      'loading.fetching',
      'loading.buffering',
      'ready',
      'ready.playback',
      'ready.playback#initial',
      'ready.playback.paused',
      'ready.playback.playing',
      'ready.sound',
      'ready.sound#initial',
      'ready.sound.loud',
      'ready.sound.muted',
      'ejected',
    ])
    expect(nodesById.get('idle')).toMatchObject({
      type: 'statechart-state',
      data: { label: 'idle', path: 'idle', kind: 'atomic', region: false, active: false },
    })
    expect(nodesById.get('loading')).toMatchObject({
      type: 'statechart-group',
      data: { kind: 'compound' },
    })
    expect(nodesById.get('loading.fetching')?.parentId).toBe('loading')
    expect(nodesById.get('ready')).toMatchObject({ data: { kind: 'parallel' } })
    expect(nodesById.get('ready.playback')).toMatchObject({
      type: 'statechart-group',
      parentId: 'ready',
      data: { kind: 'compound', region: true },
    })
    expect(nodesById.get('ejected')).toMatchObject({ data: { kind: 'final' } })
    expect(nodesById.get('loading#initial')).toMatchObject({
      type: 'statechart-marker',
      parentId: 'loading',
      data: { kind: 'initial' },
    })
    expect(nodesById.get('(root)#any')).toMatchObject({ data: { kind: 'any', label: 'any state' } })
    // A parallel state enters all its regions: it has no initial marker.
    expect(nodesById.has('ready#initial')).toBe(false)
  })

  it('puts each parent before its children, and gives each node a size for the layout', () => {
    const { nodes } = machineGraph(PLAYER)
    const seen = new Set<string>()
    for (const node of nodes) {
      if (node.parentId) expect(seen.has(node.parentId)).toBe(true)
      seen.add(node.id)
      expect(node.width).toBeGreaterThan(0)
      expect(node.height).toBeGreaterThan(0)
    }
  })

  it('makes a labelled edge for each transition, with the event and the guard', () => {
    const { edges } = machineGraph(PLAYER)
    const labels = edges.map(edge => `${edge.source} -> ${edge.target}: ${edge.data?.label ?? ''}`)
    expect(labels).toEqual([
      '(root)#initial -> idle: ',
      '(root)#any -> ejected: eject',
      'idle -> loading: load',
      'loading#initial -> loading.fetching: ',
      'loading -> idle: error: fetch',
      'loading.fetching -> loading.buffering: after 600ms',
      'loading.buffering -> ready: ready',
      'ready -> idle: stop',
      'ready.playback#initial -> ready.playback.paused: ',
      'ready.playback.paused -> ready.playback.playing: play',
      'ready.playback.playing -> ready.playback.paused: pause [canPause]',
      'ready.sound#initial -> ready.sound.loud: ',
      'ready.sound.loud -> ready.sound.muted: mute',
      'ready.sound.muted -> ready.sound.loud: unmute',
    ])
    expect(new Set(edges.map(edge => edge.id)).size).toBe(edges.length)
    expect(edges.every(edge => edge.type === 'statechart-transition')).toBe(true)
  })

  it('puts the handles on the sides of the direction', () => {
    const right = byId(machineGraph(PLAYER).nodes).get('idle')
    expect([right?.sourcePosition, right?.targetPosition]).toEqual(['right', 'left'])
    const down = byId(machineGraph(PLAYER, { direction: 'DOWN' }).nodes).get('idle')
    expect([down?.sourcePosition, down?.targetPosition]).toEqual(['bottom', 'top'])
  })

  it('names each kind of state, and gives it a size and its history', () => {
    const { nodes } = machineGraph({
      states: {
        past: { type: 'history' },
        deep: { type: 'history', history: 'deep' },
        g: { states: { x: {}, old: { type: 'history' } } },
        p: { type: 'parallel', states: { r: {} } },
      },
      always: [{ target: 'g' }],
    })
    expect(
      nodes.map(node => [
        node.id,
        node.ariaLabel,
        node.data.history,
        node.width,
        node.height,
        node.parentId,
      ]),
    ).toEqual([
      ['(root)#initial', 'start of the machine', undefined, 14, 14, undefined],
      ['(root)#any', 'any state, marker', undefined, 84, 28, undefined],
      ['past', 'past, history state', 'shallow', 32, 32, undefined],
      ['deep', 'deep, deep history state', 'deep', 32, 32, undefined],
      ['g', 'g, compound state', undefined, 120, 60, undefined],
      ['g#initial', 'start of g', undefined, 14, 14, 'g'],
      ['g.x', 'x, state', undefined, 88, 36, 'g'],
      ['g.old', 'old, history state', 'shallow', 32, 32, 'g'],
      ['p', 'p, parallel state', undefined, 120, 60, undefined],
      ['p.r', 'r, region', undefined, 88, 36, 'p'],
    ])
    expect(nodes.filter(node => 'parentId' in node).map(node => node.id)).toEqual([
      'g#initial',
      'g.x',
      'g.old',
      'p.r',
    ])
    expect(nodes.filter(node => 'history' in node.data).map(node => node.id)).toEqual([
      'past',
      'deep',
      'g.old',
    ])
  })

  it('starts at the given initial child, or at the first child that is no history', () => {
    const states = { past: { type: 'history' as const }, a: {}, b: {} }
    const start = (config: MachineConfig) =>
      machineGraph(config)
        .edges.filter(edge => edge.data?.from === null)
        .map(edge => edge.target)
    expect(start({ states })).toEqual(['a'])
    expect(start({ states, initial: 'b' })).toEqual(['b'])
    expect(start({ states: { past: states.past } })).toEqual([])
    expect(start({ states, type: 'parallel' })).toEqual([])
    expect(machineGraph({} as MachineConfig)).toEqual({ nodes: [], edges: [] })
  })

  it('names an event, a delay, an actor and a guard, and gives each edge its own id', () => {
    const src = () => () => undefined
    const named = Object.defineProperty(() => true, 'name', { value: 'ok' })
    const { edges } = machineGraph({
      after: { 5: { target: 'b' } },
      invoke: [{ src, onDone: { target: 'b' } }],
      states: {
        a: {
          on: { go: [{ target: 'b', guard: named }, { target: ['b', 'a'] }] },
          always: [
            { target: 'b', guard: Object.defineProperty(() => true, 'name', { value: 'guard' }) },
          ],
          after: { 600: { target: 'b' }, slow: [{ target: 'b' }] },
          invoke: [
            { src, onDone: { target: 'b' }, onError: { target: 'b' } },
            { src, id: 'load', onDone: { target: 'b' } },
          ],
        },
        b: {},
      },
    })
    expect(
      edges
        .slice(1)
        .map(edge => [edge.id, edge.data?.label, edge.data?.descriptor, edge.data?.guard]),
    ).toEqual([
      ['(root)#any->b:after 5ms', 'after 5ms', 'xstate.after.5.(root)', undefined],
      [
        '(root)#any->b:done: (root):invocation[0]',
        'done: (root):invocation[0]',
        'xstate.done.actor.(root):invocation[0]',
        undefined,
      ],
      ['a->b:go', 'go [ok]', 'go', 'ok'],
      ['a->b:go#2', 'go', 'go', undefined],
      ['a->a:go', 'go', 'go', undefined],
      ['a->b:always', 'always', null, undefined],
      ['a->b:after 600ms', 'after 600ms', 'xstate.after.600.a', undefined],
      ['a->b:after slow', 'after slow', 'xstate.after.slow.a', undefined],
      [
        'a->b:done: a:invocation[0]',
        'done: a:invocation[0]',
        'xstate.done.actor.a:invocation[0]',
        undefined,
      ],
      [
        'a->b:error: a:invocation[0]',
        'error: a:invocation[0]',
        'xstate.error.actor.a:invocation[0]',
        undefined,
      ],
      ['a->b:done: load', 'done: load', 'xstate.done.actor.load', undefined],
    ])
    expect(edges.filter(edge => 'guard' in edge.data!).map(edge => edge.id)).toEqual(['a->b:go'])
  })

  it('gives the machine an any state marker for the end of an actor of the machine', () => {
    const src = () => () => undefined
    const graph = (invoke: MachineConfig['invoke']) =>
      machineGraph({ states: { a: {}, b: {} }, ...(invoke ? { invoke } : {}) })
    for (const end of ['onDone', 'onError'] as const) {
      const { nodes, edges } = graph([{ id: 'load', src, [end]: { target: 'b' } }])
      const ids = new Set(nodes.map(node => node.id))
      expect(edges.map(edge => [edge.source, edge.target])).toContainEqual(['(root)#any', 'b'])
      for (const edge of edges)
        expect([ids.has(edge.source), ids.has(edge.target)]).toEqual([true, true])
    }
    expect(graph([{ id: 'load', src }]).nodes.map(node => node.id)).not.toContain('(root)#any')
  })

  it('makes no edge for a transition with no target', () => {
    const { edges } = machineGraph({
      initial: 'a',
      states: { a: { on: { ping: { actions: [] }, go: { target: 'b' } } }, b: {} },
    })
    expect(edges.map(edge => edge.data?.event)).toEqual(['', 'go'])
  })
})

describe('activeStateIds', () => {
  it('gives the active leaves and all their parents', () => {
    expect([...activeStateIds(['loading.fetching'])]).toEqual(['loading', 'loading.fetching'])
    expect([...activeStateIds(['ready.playback.paused', 'ready.sound.loud'])].sort()).toEqual([
      'ready',
      'ready.playback',
      'ready.playback.paused',
      'ready.sound',
      'ready.sound.loud',
    ])
  })
})

describe('takenEdgeIds', () => {
  /** A running player, and the edges of each microstep that it takes. */
  function run() {
    const clock = manualClock()
    const interpreter = createInterpreter(PLAYER, { clock })
    const { edges } = machineGraph(PLAYER)
    const taken: string[][] = []
    interpreter.inspect((event: InspectionEvent) => {
      if (event.type === '@xstate.microstep') taken.push(takenEdgeIds(edges, event))
    })
    interpreter.start()
    const label = (id: string) => edges.find(edge => edge.id === id)?.data?.label
    return { interpreter, clock, taken, label }
  }

  it('Given a running machine in loading, When it takes a transition, Then it gives its edge', () => {
    const { interpreter, clock, taken, label } = run()
    interpreter.send({ type: 'load' })
    expect(interpreter.configuration).toContain('loading.fetching')
    expect(taken.at(-1)?.map(label)).toEqual(['load'])
    clock.advance(600)
    expect(taken.at(-1)?.map(label)).toEqual(['after 600ms'])
    interpreter.send({ type: 'ready' })
    expect(taken.at(-1)?.map(label)).toEqual(['ready'])
    interpreter.send({ type: 'pause' })
    interpreter.send({ type: 'play' })
    expect(taken.at(-1)?.map(label)).toEqual(['play'])
    interpreter.send({ type: 'eject' })
    expect(taken.at(-1)?.map(label)).toEqual(['eject'])
  })

  it('picks the edge of the event when two transitions have the same ends', () => {
    const config: MachineConfig = {
      initial: 'a',
      states: { a: { on: { one: { target: 'b' }, two: { target: 'b' } } }, b: {} },
    }
    const { edges } = machineGraph(config)
    const ids = takenEdgeIds(edges, {
      event: { type: 'two' },
      transitions: [{ source: 'a', targets: ['b'] }],
    })
    expect(ids.map(id => edges.find(edge => edge.id === id)?.data?.event)).toEqual(['two'])
  })

  it('matches a wildcard event and gives nothing for a transition with no target', () => {
    const config: MachineConfig = {
      initial: 'a',
      states: { a: { on: { 'error.*': { target: 'b' } } }, b: {} },
    }
    const { edges } = machineGraph(config)
    const step = (targets: string[]) =>
      takenEdgeIds(edges, { event: { type: 'error.net' }, transitions: [{ source: 'a', targets }] })
    expect(step(['b'])).toHaveLength(1)
    expect(step([])).toEqual([])
  })
})

describe('takenEdgeIds with more than one edge between two states', () => {
  const { edges } = machineGraph({
    states: {
      a: { on: { go: { target: 'b' }, stop: { target: 'b' } }, always: [{ target: 'b' }] },
      b: { on: { go: { target: 'a' }, stop: { target: 'a' } } },
    },
  })
  const taken = (source: string, targets: string[], type?: string) =>
    takenEdgeIds(edges, {
      ...(type === undefined ? {} : { event: { type } }),
      transitions: [{ source, targets }],
    })

  it('picks the edge of the event, then the edge with no event, then each edge', () => {
    expect(taken('a', ['b'], 'stop')).toEqual(['a->b:stop'])
    expect(taken('a', ['b'], 'other')).toEqual(['a->b:always'])
    expect(taken('a', ['b'])).toEqual(['a->b:always'])
    expect(taken('b', ['a'], 'other')).toEqual(['b->a:go', 'b->a:stop'])
  })

  it('gives an edge one time', () => {
    expect(taken('a', ['b', 'b'], 'go')).toEqual(['a->b:go'])
  })
})

describe('markActive and markFlashed', () => {
  it('marks the active states, and keeps the objects of the nodes that did not change', () => {
    const { nodes } = machineGraph(PLAYER)
    const cache = new WeakMap()
    const first = markActive(nodes, activeStateIds(['idle']), cache)
    const idle = first.find(node => node.id === 'idle')
    expect(idle?.data.active).toBe(true)
    expect(idle?.class).toContain('spline-sc-active')
    expect(idle?.ariaLabel).toBe('idle, state, active')
    const second = markActive(nodes, activeStateIds(['loading.fetching']), cache)
    expect(second.find(node => node.id === 'idle')?.data.active).toBe(false)
    expect(second.find(node => node.id === 'loading')?.ariaLabel).toBe(
      'loading, compound state, active',
    )
    const unchanged = (list: readonly StatechartNode[]) => list.find(node => node.id === 'ejected')
    expect(unchanged(second)).toBe(unchanged(first))
    expect(markActive(nodes, activeStateIds(['loading.fetching']), cache)).toEqual(second)
  })

  it('gives a flashed edge one of two classes, so the animation starts again', () => {
    const { edges } = machineGraph(PLAYER)
    const id = edges[2]!.id
    const cache = new WeakMap()
    const a = markFlashed(edges, new Map([[id, 'a']]), cache)
    expect(a[2]?.class).toBe('spline-sc-taken spline-sc-taken-a')
    const b = markFlashed(edges, new Map([[id, 'b']]), cache)
    expect(b[2]?.class).toBe('spline-sc-taken spline-sc-taken-b')
    expect(b[3]).toBe(a[3])
  })
})

describe('fitHeaders and placeNodes', () => {
  const nodes: StatechartNode[] = machineGraph({
    initial: 'a',
    states: {
      a: { initial: 'x', states: { x: {}, y: {} } },
      b: {},
    },
  }).nodes

  it('moves the children of a group down under its header, and makes the group taller', () => {
    const layout = {
      positions: new Map([
        ['(root)#initial', { x: 0, y: 0 }],
        ['a', { x: 40, y: 0 }],
        ['a#initial', { x: 12, y: 12 }],
        ['a.x', { x: 40, y: 12 }],
        ['a.y', { x: 160, y: 12 }],
        ['b', { x: 40, y: 100 }],
      ]),
      sizes: new Map([['a', { width: 260, height: 64 }]]),
    }
    const fitted = fitHeaders(nodes, layout, { header: 30 })
    expect(fitted.positions.get('a.x')).toEqual({ x: 40, y: 42 })
    expect(fitted.positions.get('a#initial')).toEqual({ x: 12, y: 42 })
    expect(fitted.sizes.get('a')).toEqual({ width: 260, height: 94 })
    // b was under a: it moves down as much as a grew.
    expect(fitted.positions.get('b')).toEqual({ x: 40, y: 130 })
    expect(fitted.positions.get('a')).toEqual({ x: 40, y: 0 })

    const placed = placeNodes(nodes, fitted)
    const a = placed.find(node => node.id === 'a')
    expect([a?.width, a?.height]).toEqual([260, 94])
    expect(placed.find(node => node.id === 'b')?.position).toEqual({ x: 40, y: 130 })
  })

  it('adds the growth of a nested group to its parent', () => {
    const nested = machineGraph({
      initial: 'p',
      states: { p: { initial: 'q', states: { q: { states: { x: {} } }, r: {} } } },
    }).nodes
    const fitted = fitHeaders(
      nested,
      {
        positions: new Map([
          ['p', { x: 0, y: 0 }],
          ['q', { x: 12, y: 12 }],
          ['q#initial', { x: 0, y: 0 }],
          ['p.q', { x: 12, y: 12 }],
          ['p.q.x', { x: 12, y: 12 }],
          ['p.r', { x: 12, y: 100 }],
        ]),
        sizes: new Map([
          ['p', { width: 200, height: 160 }],
          ['p.q', { width: 150, height: 70 }],
        ]),
      },
      { header: 20 },
    )
    expect(fitted.sizes.get('p.q')).toEqual({ width: 150, height: 90 })
    expect(fitted.positions.get('p.q')).toEqual({ x: 12, y: 32 })
    // r is under q: the header of p and the growth of q move it.
    expect(fitted.positions.get('p.r')).toEqual({ x: 12, y: 140 })
    expect(fitted.sizes.get('p')).toEqual({ width: 200, height: 200 })
  })

  it('uses the header of 28, and the size of a node that the placement does not have', () => {
    const { nodes } = machineGraph({ states: { g: { states: { x: {} } }, z: {} } })
    const none = { positions: new Map<string, { x: number; y: number }>(), sizes: new Map() }
    const { positions, sizes } = fitHeaders(nodes, none)
    expect(sizes.get('g')).toEqual({ width: 120, height: 88 })
    expect(positions.get('g.x')).toEqual({ x: 0, y: 28 })
    const bare = nodes.map(({ width: _width, height: _height, ...node }) => node)
    expect(fitHeaders(bare, none).sizes.get('g')).toEqual({ width: 0, height: 28 })
  })

  it('adds a footer under the children of each group', () => {
    const fitted = fitHeaders(
      nodes,
      {
        positions: new Map([
          ['a', { x: 40, y: 0 }],
          ['b', { x: 40, y: 100 }],
        ]),
        sizes: new Map([['a', { width: 260, height: 64 }]]),
      },
      { header: 30, footer: 10 },
    )
    expect(fitted.sizes.get('a')).toEqual({ width: 260, height: 104 })
    expect(fitted.positions.get('b')).toEqual({ x: 40, y: 140 })
  })
})

describe('acyclicEdges', () => {
  it('turns the edges back to a state on the path, in the order that the machine enters the states', () => {
    const { nodes, edges } = machineGraph(PLAYER)
    const turned = acyclicEdges(nodes, edges)
      .filter((edge, index) => edge.source !== edges[index]!.source)
      .map(edge => edge.id)
    expect(turned).toEqual([
      'loading->idle:error: fetch',
      'ready->idle:stop',
      'ready.playback.playing->ready.playback.paused:pause',
      'ready.sound.muted->ready.sound.loud:unmute',
    ])
  })

  it('keeps a transition to its own state', () => {
    const { nodes, edges } = machineGraph({
      initial: 'a',
      states: { a: { on: { again: { target: 'a' } } } },
    })
    expect(acyclicEdges(nodes, edges)).toEqual(edges)
  })

  it('goes into a group by its marker and its regions, and from the markers first', () => {
    const graph = machineGraph({
      initial: 'b',
      on: { reset: { target: 'p' } },
      states: {
        a: { on: { next: { target: 'b' } } },
        b: { on: { next: { target: 'a' }, open: { target: 'p' } } },
        p: {
          type: 'parallel',
          states: {
            r1: { states: { x: { on: { out: { target: 'b' } } }, y: {} } },
            r2: { on: { out: { target: 'b' } } },
          },
        },
      },
    })
    const before = new Map(graph.edges.map(edge => [edge.id, edge]))
    const turned = acyclicEdges(graph.nodes, graph.edges)
      .filter(edge => edge.source !== before.get(edge.id)?.source)
      .map(edge => edge.id)
    expect(turned).toEqual(['a->b:next', 'p.r1.x->b:out', 'p.r2->b:out'])
  })

  it('keeps the edges of a flow with no cycle, and an edge that two paths reach', () => {
    const { nodes, edges } = machineGraph({
      states: {
        a: { on: { l: { target: 'b' }, r: { target: 'c' } } },
        b: { on: { n: { target: 'd' } } },
        c: { on: { n: { target: 'd' } } },
        d: {},
      },
    })
    expect(acyclicEdges(nodes, edges)).toEqual(edges)
  })
})
