// A pane for the tests of the pane controller, with no Ember: the elements that Flow renders, a
// FlowState, and a host that writes each call to a log. One CSS pixel is one page pixel, unless
// `scale` is given.
import type { Connection, EdgeBase, NodeBase, Position } from '@spline-ts/core'
import { FlowState } from '../src/flow-state.ts'
import { PaneController, type PaneControllerHost } from '../src/pane-controller.ts'

export const WIDTH = 800
export const HEIGHT = 400

type Host = PaneControllerHost<NodeBase, EdgeBase>

export interface PaneOptions {
  nodes: NodeBase[]
  edges?: EdgeBase[]
  host?: Partial<Pick<Host, keyof Host>>
  /** The page pixels of one CSS pixel of the pane. Default 1. */
  scale?: number
  /** Another class with the interface of PaneController. */
  Controller?: typeof PaneController
}

/** A node with a size, and a target handle (left) and a source handle (right). */
export const placed = (id: string, x: number, y: number, extra: Partial<NodeBase> = {}) => {
  const width = extra.width ?? 100
  const height = extra.height ?? 40
  const node: NodeBase = {
    id,
    data: {},
    position: { x, y },
    width,
    height,
    measured: { width, height },
    handles: [
      { type: 'target', position: 'left' as Position, x: 0, y: height / 2, width: 1, height: 1 },
      {
        type: 'source',
        position: 'right' as Position,
        x: width,
        y: height / 2,
        width: 1,
        height: 1,
      },
    ],
    ...extra,
  }
  return node
}

/** The animation frames that wait. `frame()` of the pane runs them. */
let frames = new Map<number, () => void>()
let nextFrame = 1

/** Gives jsdom the parts of a browser that the controller uses. */
export function installBrowser(): void {
  frames = new Map()
  globalThis.requestAnimationFrame = callback => {
    frames.set(nextFrame, () => callback(0))
    return nextFrame++
  }
  globalThis.cancelAnimationFrame = id => void frames.delete(id)
  globalThis.CSS = { escape: (text: string) => text } as typeof CSS
}

const div = (className: string, parent: Element, data: Record<string, string> = {}) => {
  const element = document.createElement('div')
  element.className = className
  for (const [name, value] of Object.entries(data)) element.setAttribute(`data-${name}`, value)
  parent.append(element)
  return element
}

export function makePane(options: PaneOptions) {
  const { nodes, edges = [], scale = 1, Controller = PaneController } = options
  const log: string[] = []
  const pane = div('spline-pane', document.body)
  pane.tabIndex = 0
  Object.defineProperty(pane, 'offsetWidth', { value: WIDTH })
  pane.getBoundingClientRect = () => new DOMRect(10, 20, WIDTH * scale, HEIGHT * scale)
  const layer = div('spline-nodes', pane)
  for (const node of nodes) {
    const element = div('spline-node', layer, { id: node.id })
    element.tabIndex = -1
    div('spline-handle target connectable', element)
    div('spline-handle source connectable', element)
    div('button nodrag', element)
    div('action', element, { 'spline-action': 'run' })
    const resizer = div('spline-resizer', element, { 'min-width': '20', 'max-height': '90' })
    for (const control of ['top-left', 'right', 'bottom', 'bottom-right'])
      div(control, resizer, { 'spline-resize': control })
  }
  for (const edge of edges) {
    div('spline-edge', pane, { id: edge.id })
    div('end-source', pane, { 'spline-edge-end': 'source', 'edge-id': edge.id })
    div('end-target', pane, { 'spline-edge-end': 'target', 'edge-id': edge.id })
  }

  const state = new FlowState<NodeBase, EdgeBase>()
  state.setPaneSize(WIDTH, HEIGHT)
  state.setNodes(nodes)
  state.setEdges(edges)
  const write = (name: string, ...values: unknown[]) =>
    void log.push(`${name} ${values.map(value => JSON.stringify(value)).join(' ')}`)
  const host: Host = {
    state,
    nodesDraggable: true,
    nodesConnectable: true,
    elementsSelectable: true,
    snapGrid: null,
    helperLines: false,
    connectionRadius: 20,
    onNodesChange: changes => write('nodes', changes),
    onEdgesChange: changes => write('edges', changes),
    onConnect: connection => write('connect', connection),
    onReconnect: (edge, connection) => write('reconnect', edge.id, connection),
    isValidConnection: (_connection: Connection) => true,
    pausePan: paused => write('pan', !paused),
    onKeyDown: event => write('key', event.key),
    record: () => write('record'),
    onAction: (action, nodeId) => write('action', action, nodeId),
    announce: (kind, ids) => write('announce', kind, ids),
    ...options.host,
  }
  const controller = new Controller(pane, host)

  /** The element under the pointer for the connection. */
  let below: Element | null = null
  document.elementFromPoint = () => below
  const find = (selector: string) => {
    const element = pane.querySelector<HTMLElement>(selector)
    if (!element) throw new Error(`no ${selector}`)
    return element
  }
  const pointer = (type: string, target: EventTarget, x: number, y: number, init = {}) => {
    const event = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: x,
      clientY: y,
      ...init,
    })
    target.dispatchEvent(event)
    return event
  }
  return {
    pane,
    state,
    host,
    log,
    controller,
    find,
    /** The node element of `id`, or a part of it. */
    node: (id: string, part = '') => find(`.spline-node[data-id="${id}"] ${part}`.trim()),
    down: (target: Element, x: number, y: number, init?: PointerEventInit) =>
      pointer('pointerdown', target, x, y, init),
    move: (x: number, y: number, init?: PointerEventInit) =>
      pointer('pointermove', document, x, y, init),
    up: (x: number, y: number, init?: PointerEventInit) =>
      pointer('pointerup', document, x, y, init),
    pointer,
    key: (key: string, target: EventTarget = document) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })),
    hoverHandle: (element: Element | null) => (below = element),
    /** Runs the animation frames that wait. */
    frame() {
      const now = [...frames.values()]
      frames.clear()
      for (const run of now) run()
    },
    /** Takes the log. */
    take: () => log.splice(0),
    remove() {
      controller.destroy()
      pane.remove()
    },
  }
}
