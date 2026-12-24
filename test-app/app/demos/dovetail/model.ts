// The model of the multiplayer demo (WI-21). Two users (Ana and Ben) edit one flow. Each user
// has an own Dovetail client: a connection, and a Yjs document in the room of the flow. The
// document has two maps: `nodes` (the type, the position and the data of each node) and
// `edges`. Each pane keeps its own nodes for Spline, with the local state (the selection and the
// measured size), and writes each change of the flow to its document. A change from the other
// user comes back through the document. The awareness of the document tells the selection of
// each user, so a pane shows the nodes that the other user selected.
import { tracked } from '@glimmer/tracking'
import { Connection, DocSession } from '@dovetail-ts/core'
import {
  MemoryDocStorage,
  type JsonObject,
  type JsonValue,
  type SharedMap,
} from '@dovetail-ts/crdt'
import { yjsEngine, type YjsDocHandle } from '@dovetail-ts/crdt-yjs'
import type { ClientTransport } from '@dovetail-ts/protocol'
import { inPageServer } from '@dovetail-ts/server/browser'
import { WebSocketTransport } from '@dovetail-ts/transport-ws'
import {
  addEdge,
  updateEdges,
  updateNodes,
  type Connection as Link,
  type EdgeChange,
  type NodeChange,
} from '@spline-ts/core'
import type { Edge, Node } from '@spline-ts/ember'
import { SERVER_TIMEOUT, randomId, withTimeout } from '../backend.ts'

export interface Peer {
  name: string
  /** A dark color: the white name on it has enough contrast. */
  color: string
}

export const ANA: Peer = { name: 'Ana', color: '#1d4ed8' }
export const BEN: Peer = { name: 'Ben', color: '#b91c1c' }

export interface TaskData extends Record<string, unknown> {
  label: string
}

/** A node of the shared flow. `peer` is local: the other user that selected the node. */
export type Task = Node<TaskData, 'task'> & { peer?: Peer }

const task = (id: string, label: string, x: number, y: number): Task => ({
  id,
  type: 'task',
  position: { x, y },
  data: { label },
})

/** The first flow: a small release plan. */
export function seedNodes(): Task[] {
  return [
    task('plan', 'Plan the release', 0, 70),
    task('code', 'Write the code', 170, 0),
    task('docs', 'Write the docs', 170, 140),
    task('review', 'Review', 340, 70),
    task('ship', 'Ship it', 510, 70),
  ]
}

export function seedEdges(): Edge[] {
  return [
    { id: 'plan-code', source: 'plan', target: 'code' },
    { id: 'plan-docs', source: 'plan', target: 'docs' },
    { id: 'code-review', source: 'code', target: 'review' },
    { id: 'docs-review', source: 'docs', target: 'review' },
    { id: 'review-ship', source: 'review', target: 'ship' },
  ]
}

// --- The records in the document ----------------------------------------------------------

/** The origin of the local writes. The pane does not read its own writes back. */
const LOCAL = Symbol('spline-demo:local')

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The part of a node that the users share. */
function nodeRecord(node: Task): JsonObject {
  return {
    position: { x: node.position.x, y: node.position.y },
    label: node.data.label,
  }
}

function edgeRecord(edge: Edge): JsonObject {
  return {
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle ?? null,
    targetHandle: edge.targetHandle ?? null,
  }
}

function positionFrom(value: JsonValue | undefined): { x: number; y: number } | null {
  if (!isObject(value)) return null
  const { x, y } = value
  return typeof x === 'number' && typeof y === 'number' ? { x, y } : null
}

/** A node from a record, on the local node (its selection and its size stay). */
function nodeFrom(id: string, record: JsonObject, local: Task | undefined): Task | null {
  const { label } = record
  const position = positionFrom(record['position'])
  if (!position || typeof label !== 'string') return null
  const { x, y } = position
  if (local?.position.x === x && local.position.y === y && local.data.label === label) return local
  return { ...(local ?? task(id, label, x, y)), position, data: { label } }
}

const textOrNull = (value: JsonValue | undefined) => (typeof value === 'string' ? value : null)

/** True when two edges have the same nodes and the same handles. */
const sameEnds = (a: Edge, b: Edge) =>
  JSON.stringify(edgeRecord(a)) === JSON.stringify(edgeRecord(b))

function edgeFrom(id: string, record: JsonObject, local: Edge | undefined): Edge | null {
  const { source, target } = record
  if (typeof source !== 'string' || typeof target !== 'string') return null
  const edge: Edge = {
    ...local,
    id,
    source,
    target,
    sourceHandle: textOrNull(record['sourceHandle']),
    targetHandle: textOrNull(record['targetHandle']),
  }
  return local && sameEnds(local, edge) ? local : edge
}

/** Writes the records of `items` to `map`, and deletes the records of the items that went. */
function writeAll<T extends { id: string }>(
  map: SharedMap,
  items: readonly T[],
  record: (item: T) => JsonObject,
): void {
  const ids = new Set(items.map(item => item.id))
  for (const item of items) {
    const next = record(item)
    if (JSON.stringify(map.get(item.id)) !== JSON.stringify(next)) map.set(item.id, next, LOCAL)
  }
  for (const [id] of map.entries()) if (!ids.has(id)) map.delete(id, LOCAL)
}

/** The local items, updated from the records of `map`, in the local order. */
function readAll<T extends { id: string }>(
  map: SharedMap,
  local: readonly T[],
  from: (id: string, record: JsonObject, local: T | undefined) => T | null,
): T[] {
  const records = new Map(map.entries())
  const byId = new Map(local.map(item => [item.id, item]))
  const out: T[] = []
  const order = [...local.map(item => item.id), ...[...records.keys()].filter(id => !byId.has(id))]
  for (const id of order) {
    const record = records.get(id)
    if (!isObject(record)) continue
    const item = from(id, record, byId.get(id))
    if (item) out.push(item)
  }
  return out
}

/** The name and the color of a user from the awareness, or null. */
function peerFrom(user: JsonValue | undefined): Peer | null {
  if (!isObject(user)) return null
  const { name, color } = user
  return typeof name === 'string' && typeof color === 'string' ? { name, color } : null
}

// --- One user ----------------------------------------------------------------------------

/** One user of the demo: a Dovetail client, and the flow that this user sees and edits. */
export class FlowPane {
  @tracked nodes: Task[] = []
  @tracked edges: Edge[] = []
  @tracked synced = false
  readonly user: Peer
  readonly connection: Connection
  readonly handle: YjsDocHandle
  readonly session: DocSession
  readonly #nodes: SharedMap
  readonly #edges: SharedMap
  /** The node ids that the other user selected. */
  #peers = new Map<string, Peer>()
  #stops: (() => void)[] = []

  constructor(user: Peer, transport: () => ClientTransport, room: string) {
    this.user = user
    this.connection = new Connection({
      transport,
      getToken: () => `${user.name.toLowerCase()}-${randomId(6)}`,
      joinUserRoom: false,
      backoff: { base: 200, max: 2000 },
    })
    this.handle = yjsEngine().create()
    this.session = new DocSession({
      connection: this.connection,
      room,
      doc: 'flow',
      handle: this.handle,
      storage: new MemoryDocStorage(),
    })
    this.#nodes = this.handle.map('nodes')
    this.#edges = this.handle.map('edges')
  }

  /** Puts the first flow in the document. The other pane gets it through the server. */
  seed(nodes: readonly Task[], edges: readonly Edge[]): void {
    this.handle.doc.transact(() => {
      writeAll(this.#nodes, nodes, nodeRecord)
      writeAll(this.#edges, edges, edgeRecord)
    }, LOCAL)
    this.#pull()
  }

  /** Joins the room of the flow. It resolves when this client has the document of the server. */
  async start(): Promise<void> {
    const pull = (_keys: string[], origin: unknown) => {
      if (origin !== LOCAL) this.#pull()
    }
    this.#stops.push(
      this.#nodes.onChange(pull),
      this.#edges.onChange(pull),
      this.handle.awareness.onChange(() => this.#readPeers()),
      this.session.onSyncChange(synced => (this.synced = synced)),
    )
    this.#sendSelection()
    await this.session.start()
    const synced = new Promise<void>(resolve => {
      if (this.session.synced) resolve()
      const stop = this.session.onSyncChange(done => {
        if (!done) return
        stop()
        resolve()
      })
    })
    this.connection.connect()
    await synced
  }

  onNodesChange = (changes: NodeChange<Task>[]) => {
    this.nodes = updateNodes(this.nodes, changes)
    writeAll(this.#nodes, this.nodes, nodeRecord)
    if (changes.some(change => change.type === 'select')) this.#sendSelection()
  }

  onEdgesChange = (changes: EdgeChange<Edge>[]) => {
    this.edges = updateEdges(this.edges, changes)
    writeAll(this.#edges, this.edges, edgeRecord)
  }

  onConnect = (link: Link) => {
    this.edges = addEdge(
      { ...link, id: `${link.source}-${link.target}-${randomId(4)}` },
      this.edges,
    )
    writeAll(this.#edges, this.edges, edgeRecord)
  }

  /** Reads the flow of the document, after a change of the other user. */
  #pull(): void {
    this.nodes = this.#withPeers(readAll(this.#nodes, this.nodes, nodeFrom))
    this.edges = readAll(this.#edges, this.edges, edgeFrom)
  }

  #sendSelection(): void {
    const selected = this.nodes.filter(node => node.selected).map(node => node.id)
    this.handle.awareness.setLocalState({
      user: { name: this.user.name, color: this.user.color },
      selected,
    })
  }

  /** Reads the selection of the other users from the awareness. */
  #readPeers(): void {
    const { awareness } = this.handle
    const peers = new Map<string, Peer>()
    for (const [clientId, state] of awareness.getStates()) {
      const user = clientId === awareness.clientId ? null : peerFrom(state['user'])
      const selected = state['selected']
      if (!user || !Array.isArray(selected)) continue
      for (const id of selected) if (typeof id === 'string') peers.set(id, user)
    }
    this.#peers = peers
    this.nodes = this.#withPeers(this.nodes)
  }

  /** The nodes with the `peer` of the other users. A node changes only when its peer changes. */
  #withPeers(nodes: Task[]): Task[] {
    return nodes.map(node => {
      const peer = this.#peers.get(node.id)
      if (peer?.name === node.peer?.name) return node
      if (peer) return { ...node, peer }
      const { peer: _gone, ...rest } = node
      return rest
    })
  }

  async destroy(): Promise<void> {
    for (const stop of this.#stops.splice(0)) stop()
    await this.session.destroy()
    this.connection.close()
    // The awareness of y-protocols has an interval timer.
    this.handle.yAwareness.destroy()
  }
}

// --- The demo ----------------------------------------------------------------------------

/** `live`: the sync server of the build. `in-page`: the fallback, a server in this page. */
export type SyncMode = 'connecting' | 'live' | 'in-page'

export interface MultiplayerOptions {
  /** The WebSocket URL of the sync server, or null for the in-page server. */
  syncUrl: string | null
  /** The time to wait for the sync server. Default `SERVER_TIMEOUT` (3 s). */
  timeout?: number
  /** The room of the flow. Default: a new room. */
  room?: string
}

/** The two users of the demo, on the sync server or on the in-page server. */
export class Multiplayer {
  @tracked mode: SyncMode = 'connecting'
  @tracked panes: FlowPane[] = []
  readonly room: string
  #destroyed = false
  #closeServer: (() => void) | null = null
  /** The panes that are not closed: also the panes that connect. */
  #open: FlowPane[] = []

  constructor(readonly options: MultiplayerOptions) {
    this.room = options.room ?? `flow:${randomId()}`
  }

  /** Connects the two panes. It never rejects: with no sync server, it uses the in-page one. */
  async start(): Promise<void> {
    // Start after the render that made the demo: the panes change tracked state.
    await Promise.resolve()
    const { syncUrl } = this.options
    if (syncUrl && (await this.#startLive(syncUrl))) return
    if (!this.#destroyed) await this.#startInPage()
  }

  /** Connects to the sync server. False when it does not answer: then no pane is open. */
  async #startLive(url: string): Promise<boolean> {
    const panes = this.#panes(() => new WebSocketTransport({ url }))
    try {
      await withTimeout(this.#join(panes), this.options.timeout ?? SERVER_TIMEOUT, 'sync server')
      this.#show(panes, 'live')
      return true
    } catch {
      await this.#closePanes()
      return false
    }
  }

  async #startInPage(): Promise<void> {
    const room = this.room
    const page = inPageServer<{ id: string }>({
      allowAnonymous: true,
      authenticate: token => ({ id: token ?? randomId() }),
      authorize: (user, asked) => user !== null && asked === room,
    })
    this.#closeServer = () => page.server.close()
    const panes = this.#panes(page.connect)
    await this.#join(panes)
    this.#show(panes, 'in-page')
  }

  #show(panes: FlowPane[], mode: SyncMode): void {
    if (this.#destroyed) return
    this.panes = panes
    this.mode = mode
  }

  #panes(transport: () => ClientTransport): FlowPane[] {
    const ana = new FlowPane(ANA, transport, this.room)
    const ben = new FlowPane(BEN, transport, this.room)
    // Ana puts the first flow in the new room. Ben gets it through the server.
    ana.seed(seedNodes(), seedEdges())
    this.#open.push(ana, ben)
    return [ana, ben]
  }

  async #join(panes: FlowPane[]): Promise<void> {
    const [ana, ben] = panes
    await ana!.start()
    await ben!.start()
  }

  async #closePanes(): Promise<void> {
    await Promise.all(this.#open.splice(0).map(pane => pane.destroy()))
  }

  async destroy(): Promise<void> {
    this.#destroyed = true
    await this.#closePanes()
    this.#closeServer?.()
  }
}
