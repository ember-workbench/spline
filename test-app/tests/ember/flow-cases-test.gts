// Cases that the tests of the plan do not name: a cancelled connection, a group with a selected
// child, the lock and the keyboard, the second use of the canvas layer, and two flows on a page.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { clearRender, render, settled } from '@ember/test-helpers'
import { tracked } from '@glimmer/tracking'
import { testId } from '@harnessed-ts/core'
import { ember } from '@harnessed-ts/ember'
import { Flow, type Edge, type FlowApi, type Node } from '@spline-ts/ember'
import { updateNodes, type Connection } from '@spline-ts/core'
import type { NodeChange } from '@spline-ts/core'
import { FlowHarness, MiniMapHarness, watch } from '@spline-ts/test-support'

const box = (id: string, x: number, y: number, extra: Partial<Node> = {}): Node => ({
  id,
  position: { x, y },
  data: { label: id },
  width: 96,
  height: 32,
  ...extra,
})

/** The app of a test: it applies each change, and keeps the calls for the checks. */
class App {
  @tracked nodes: Node[]
  @tracked edges: Edge[]
  calls: NodeChange<Node>[][] = []
  connections: Connection[] = []
  api: FlowApi | null = null

  constructor(nodes: Node[], edges: Edge[] = []) {
    this.nodes = nodes
    this.edges = edges
  }

  onNodesChange = (changes: NodeChange<Node>[]) => {
    this.calls.push(changes)
    this.nodes = updateNodes(this.nodes, changes)
  }
  onConnect = (connection: Connection) => void this.connections.push(connection)
  keep = (api: FlowApi) => void (this.api = api)
  positions = () => Object.fromEntries(this.nodes.map(node => [node.id, node.position]))
  selected = () => this.nodes.filter(node => node.selected).map(node => node.id)
}

/** Keeps the id of the next pointer that goes down, and moves that pointer later. */
function heldPointer() {
  let pointerId = -1
  document.addEventListener('pointerdown', event => (pointerId = event.pointerId), {
    capture: true,
    once: true,
  })
  return async (to: { x: number; y: number }) => {
    document.dispatchEvent(
      new PointerEvent('pointermove', { pointerId, clientX: to.x, clientY: to.y, buttons: 1 }),
    )
    await new Promise(resolve => requestAnimationFrame(resolve))
    await settled()
  }
}

module('Ember | Flow cases', function (hooks) {
  setupRenderingTest(hooks)

  test('Escape ends a connection, also when the pointer moves again before the release', async function () {
    const app = new App([box('a', 0, 0), box('b', 0, 200)])
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} @onConnect={{app.onConnect}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    const source = await (await flow.nodeWithId('a')).handleOf('source')
    const target = await (await flow.nodeWithId('b')).handleOf('target')
    const move = heldPointer()
    await source.dragTo(target, { release: false })
    await flow.hasConnectionLine.should.equal(true)
    await flow.press('Escape')
    await flow.hasConnectionLine.should.equal(false)
    await move(await flow.toPage({ x: 48, y: 199 }))
    await flow.hasConnectionLine.should.equal(false)
    await flow.releasePointer()
    await watch(ember(), () => app.connections).value.should.deep.equal([])
  })

  const family = () =>
    new App([
      box('g', 100, 40, { type: 'group', width: 200, height: 200, selected: true }),
      box('k', 20, 60, { parentId: 'g', selected: true }),
      box('deep', 5, 50, { parentId: 'k', selected: true }),
      box('other', 400, 40),
    ])

  test('a drag of a group and its selected child moves the child one time', async function () {
    const app = family()
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} @onNodesChange={{app.onNodesChange}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await (await flow.nodeWithId('k')).dragBy(40, 20)
    await watch(ember(), app.positions).value.should.deep.equal({
      g: { x: 140, y: 60 },
      k: { x: 20, y: 60 },
      deep: { x: 5, y: 50 },
      other: { x: 400, y: 40 },
    })
  })

  test('Shift and an arrow key move a group and its selected child one time', async function () {
    const app = family()
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} @onNodesChange={{app.onNodesChange}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.focusNode('g')
    await flow.press('ArrowRight', { shiftKey: true })
    await watch(ember(), app.positions).value.should.deep.equal({
      g: { x: 110, y: 40 },
      k: { x: 20, y: 60 },
      deep: { x: 5, y: 50 },
      other: { x: 400, y: 40 },
    })
  })

  test('the children of a group follow it during a drag, and Escape puts them back', async function () {
    const app = new App([
      box('g', 100, 40, { type: 'group', width: 200, height: 200 }),
      box('k', 20, 60, { parentId: 'g' }),
      box('out', 400, 300),
    ])
    app.edges = [{ id: 'k-out', source: 'k', target: 'out' }]
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} @edges={{app.edges}} @onNodesChange={{app.onNodesChange}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    const group = await flow.nodeWithId('g')
    const child = await flow.nodeWithId('k')
    await child.position.should.deep.equal({ x: 120, y: 100 })
    await group.dragBy(40, 20, { release: false })
    await group.position.should.deep.equal({ x: 140, y: 60 })
    await child.position.should.deep.equal({ x: 160, y: 120 })
    await flow.edgeEnds('k-out').should.deep.equal({ source: 'k:source', target: 'out:target' })
    await flow.press('Escape')
    await child.position.should.deep.equal({ x: 120, y: 100 })
    await flow.releasePointer()
    await group.dragBy(40, 20)
    await child.position.should.deep.equal({ x: 160, y: 120 })
    await watch(ember(), app.positions).value.should.deep.equal({
      g: { x: 140, y: 60 },
      k: { x: 20, y: 60 },
      out: { x: 400, y: 300 },
    })
  })

  test('the keyboard selects nothing in a flow with no selection', async function () {
    const app = new App([box('a', 0, 0), box('b', 200, 0)])
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @elementsSelectable={{false}}
            @onNodesChange={{app.onNodesChange}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.focusNode('a')
    await flow.press('Enter')
    await watch(ember(), app.selected).value.should.deep.equal([])
    await flow.press('a', { ctrlKey: true })
    await watch(ember(), app.selected).value.should.deep.equal([])
  })

  test('Alt and a key stay with the browser', async function () {
    const app = new App([box('a', 0, 0), box('b', 200, 0)])
    const unused: string[] = []
    const onKeyDown = (event: KeyboardEvent) => void unused.push(event.key)
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} @onKeyDown={{onKeyDown}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.focusNode('a')
    await flow.press('ArrowRight', { altKey: true })
    await flow.focusedNodeId.should.equal('a')
    await watch(ember(), () => unused).value.should.deep.equal(['ArrowRight'])
  })

  test('a type with the name of a property of each object uses the default component', async function () {
    const app = new App(
      [box('a', 0, 0, { type: 'constructor' }), box('b', 0, 200, { type: 'toString' })],
      [{ id: 'a-b', source: 'a', target: 'b', type: 'valueOf' }],
    )
    const none = {}
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} @edges={{app.edges}} @nodeTypes={{none}} @edgeTypes={{none}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.nodeTexts.should.deep.equal(['a', 'b'])
    await flow.edgeEnds('a-b').should.deep.equal({ source: 'a:source', target: 'b:target' })
  })

  test('the canvas layer draws the nodes each time that it comes back', async function () {
    const app = new App([box('a', 0, 0), box('b', 200, 0), box('c', 400, 0)])
    app.edges = [{ id: 'a-b', source: 'a', target: 'b' }]
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} @edges={{app.edges}} @lodThreshold={{0.5}} as |flow|>
            {{app.keep flow}}
          </Flow>
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    for (let time = 0; time < 3; time++) {
      await app.api!.zoomTo(0.3)
      await flow.lodState.should.equal('on')
      await flow.lodBoxes.should.equal(3)
      await flow.lodEdges.should.equal(1)
      await app.api!.zoomTo(1)
      await flow.lodState.should.equal('off')
    }
  })

  test('a drag on the minimap leaves no listener on the page when the flow goes away', async function () {
    const app = new App([box('a', 0, 0), box('b', 200, 0)])
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} as |flow|><flow.MiniMap @pannable={{true}} /></Flow>
        </div>
      </template>,
    )
    await new FlowHarness(ember()).state.should.equal('ready')
    const live = new Set<unknown>()
    const { addEventListener: add, removeEventListener: remove } = window
    window.addEventListener = ((type: string, listener: never, options: never) => {
      if (type.startsWith('pointer')) live.add(listener)
      add.call(window, type, listener, options)
    }) as typeof add
    window.removeEventListener = ((type: string, listener: never, options: never) => {
      live.delete(listener)
      remove.call(window, type, listener, options)
    }) as typeof remove
    try {
      await new MiniMapHarness(ember()).dragBy(10, 0, { release: false })
      await watch(ember(), () => live.size).value.should.equal(2)
      await clearRender()
      await watch(ember(), () => live.size).value.should.equal(0)
    } finally {
      window.addEventListener = add
      window.removeEventListener = remove
    }
  })

  test('a layout animation ends with no change when the flow goes away', async function () {
    const app = new App([box('a', 0, 0), box('b', 200, 0)])
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{app.nodes}} @onNodesChange={{app.onNodesChange}} as |flow|>
            {{app.keep flow}}
          </Flow>
        </div>
      </template>,
    )
    await new FlowHarness(ember()).state.should.equal('ready')
    app.calls = []
    const moved = app.api!.applyLayout(
      { positions: new Map([['a', { x: 50, y: 50 }]]) },
      { duration: 200 },
    )
    await clearRender()
    await moved
    await watch(ember(), () => app.calls).value.should.deep.equal([])
  })

  test('the live region tells what a drag and a connection did', async function () {
    const app = new App([box('a', 0, 0), box('b', 200, 100), box('c', 0, 200)])
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @onNodesChange={{app.onNodesChange}}
            @onConnect={{app.onConnect}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await (await flow.nodeWithId('a')).dragBy(30, 10)
    await flow.liveText.should.equal('a moved to 30, 10.')
    await (await flow.nodeWithId('b')).click({ shiftKey: true })
    await (await flow.nodeWithId('a')).dragBy(10, 0)
    await flow.liveText.should.equal('2 nodes moved.')
    const source = await (await flow.nodeWithId('a')).handleOf('source')
    await source.dragTo(await (await flow.nodeWithId('c')).handleOf('target'))
    await flow.liveText.should.equal('a connected to c.')
  })

  test('a drop on a handle of another flow does not connect', async function () {
    const first = new App([box('a', 0, 0), box('b', 0, 300)])
    const second = new App([box('a', 0, 0), box('b', 0, 100)])
    await render(
      <template>
        <div style="width: 300px; height: 380px; float: left">
          <Flow @nodes={{first.nodes}} @onConnect={{first.onConnect}} data-test-left />
        </div>
        <div style="width: 300px; height: 380px; float: left">
          <Flow @nodes={{second.nodes}} @onConnect={{second.onConnect}} data-test-right />
        </div>
      </template>,
    )
    const left = FlowHarness.at(ember(), testId('left'))
    const right = FlowHarness.at(ember(), testId('right'))
    await left.state.should.equal('ready')
    await right.state.should.equal('ready')
    const source = await (await left.nodeWithId('a')).handleOf('source')
    const target = await (await right.nodeWithId('b')).handleOf('target')
    await source.dragTo(target)
    await watch(ember(), () => [
      ...first.connections,
      ...second.connections,
    ]).value.should.deep.equal([])
  })
})
