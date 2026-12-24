// Cases that the tests of the plan do not name: a cancelled connection, a group with a selected
// child, the lock and the keyboard, the second use of the canvas layer, and two flows on a page.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render, settled } from '@ember/test-helpers'
import { tracked } from '@glimmer/tracking'
import { ember } from '@harnessed-ts/ember'
import { Flow, type Edge, type Node } from '@spline-ts/ember'
import { updateNodes, type Connection } from '@spline-ts/core'
import type { NodeChange } from '@spline-ts/core'
import { FlowHarness, watch } from '@spline-ts/test-support'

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

  constructor(nodes: Node[], edges: Edge[] = []) {
    this.nodes = nodes
    this.edges = edges
  }

  onNodesChange = (changes: NodeChange<Node>[]) => {
    this.calls.push(changes)
    this.nodes = updateNodes(this.nodes, changes)
  }
  onConnect = (connection: Connection) => void this.connections.push(connection)
  positions = () => Object.fromEntries(this.nodes.map(node => [node.id, node.position]))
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
})
