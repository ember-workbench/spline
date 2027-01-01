// FR-1 and FR-2 of the plan (WI-4): Flow renders the nodes, the edges and the handles, and a
// static node has no listener and no modifier.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render, rerender } from '@ember/test-helpers'
import { captureRenderTree } from '@ember/debug'
import { tracked } from '@glimmer/tracking'
import type { TOC } from '@ember/component/template-only'
import { ember } from '@harnessed-ts/ember'
import { Flow, Handle, type Edge, type Node, type NodeProps } from '@spline-ts/ember'
import { Position } from '@spline-ts/core'
import { ElementProbe, FlowHarness } from '@spline-ts/test-support'

type TaskNode = Node<{ label: string }, 'task'>

const TaskNodeComponent: TOC<{ Args: NodeProps<TaskNode> }> = <template>
  <Handle @type="target" @position="left" />
  <span>{{@node.id}}: {{@node.data.label}}</span>
  <Handle @type="source" @position="right" />
</template>

const nodeTypes = { task: TaskNodeComponent }

const task = (id: string, label: string, x: number, y: number): TaskNode => ({
  id,
  type: 'task',
  position: { x, y },
  data: { label },
})

const EDGES: Edge[] = [
  { id: 'e1', source: 'a', target: 'b' },
  { id: 'e2', source: 'a', target: 'c' },
]

class Graph {
  @tracked nodes: TaskNode[] = [
    task('a', 'Alpha', 0, 0),
    task('b', 'Beta', 300, 0),
    task('c', 'Gamma', 300, 150),
  ]
}

/** Far to the right of a pane of 800 by 400 pixels. */
const FAR: TaskNode[] = [task('far', 'Far', 2_000, 0), task('farther', 'Farther', 2_500, 0)]

const CULLED_EDGES: Edge[] = [
  ...EDGES,
  { id: 'e3', source: 'b', target: 'far' },
  { id: 'e4', source: 'far', target: 'farther' },
]

/** A viewport that shows a grid of 1,000 nodes (8,000 by 2,000 flow units) in 800 by 600 pixels. */
const ZOOMED_OUT = { x: 0, y: 0, zoom: 0.1 }

/** A grid of `count` nodes of the default type, with an edge to the next node. */
function grid(count: number) {
  const nodes: Node[] = []
  const edges: Edge[] = []
  for (let i = 0; i < count; i++) {
    nodes.push({
      id: `n${i}`,
      position: { x: (i % 40) * 200, y: Math.floor(i / 40) * 80 },
      data: { label: `Node ${i}` },
    })
    if (i > 0) edges.push({ id: `e${i}`, source: `n${i - 1}`, target: `n${i}` })
  }
  return { nodes, edges }
}

module('Ember | Flow', function (hooks) {
  setupRenderingTest(hooks)

  test('FR-1: renders the nodes with their component, and the edges between the handles', async function () {
    const graph = new Graph()
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{graph.nodes}} @edges={{EDGES}} @nodeTypes={{nodeTypes}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.nodeIds.should.deep.equal(['a', 'b', 'c'])
    await flow.nodeTexts.should.deep.equal(['a: Alpha', 'b: Beta', 'c: Gamma'])
    await flow.edgeIds.should.deep.equal(['e1', 'e2'])
    await flow.edgeEnds('e1').should.deep.equal({ source: 'a:source', target: 'b:target' })
    await flow.edgeEnds('e2').should.deep.equal({ source: 'a:source', target: 'c:target' })
  })

  test('moves a node and its edges when @nodes changes', async function () {
    const graph = new Graph()
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{graph.nodes}} @edges={{EDGES}} @nodeTypes={{nodeTypes}} />
        </div>
      </template>,
    )
    graph.nodes = graph.nodes.map(node =>
      node.id === 'c' ? { ...node, position: { x: 400, y: 250 } } : node,
    )
    await rerender()
    const flow = new FlowHarness(ember())
    await (await flow.nodeWithId('c')).position.should.deep.equal({ x: 400, y: 250 })
    await flow.edgeEnds('e2').should.deep.equal({ source: 'a:source', target: 'c:target' })
    await flow.edgeEnds('e1').should.deep.equal({ source: 'a:source', target: 'b:target' })
  })

  test('DEC-8: renders again only the node that changed', async function () {
    // Each node shows how many times its component read `@node`: once for each render.
    const renders = new Map<string, number>()
    const count = (node: TaskNode) => {
      const runs = (renders.get(node.id) ?? 0) + 1
      renders.set(node.id, runs)
      return `${node.id}=${runs}`
    }
    const CountedNode: TOC<{ Args: NodeProps<TaskNode> }> = <template>
      <Handle @type="target" @position="left" />{{count @node}}<Handle
        @type="source"
        @position="right"
      />
    </template>
    const counted = { task: CountedNode }
    const graph = new Graph()
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{graph.nodes}} @edges={{EDGES}} @nodeTypes={{counted}} />
        </div>
      </template>,
    )
    // One render for each node: the measure does not render a node again.
    const flow = new FlowHarness(ember())
    await flow.nodeTexts.should.deep.equal(['a=1', 'b=1', 'c=1'])
    graph.nodes = graph.nodes.map(node =>
      node.id === 'c' ? { ...node, position: { x: 400, y: 250 } } : node,
    )
    await rerender()
    await flow.nodeTexts.should.deep.equal(['a=1', 'b=1', 'c=2'])
  })

  test('gives a default node its label, a target on the top side and a source on the bottom side', async function () {
    const nodes: Node[] = [
      { id: 'x', position: { x: 0, y: 0 }, data: { label: 'X' } },
      { id: 'n', position: { x: 0, y: 100 }, data: { label: 7 } },
      {
        id: 'r',
        position: { x: 200, y: 0 },
        data: {},
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
      },
    ]
    await render(
      <template>
        <div style="width: 400px; height: 200px"><Flow @nodes={{nodes}} /></div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.nodeTexts.should.deep.equal(['X', '7', ''])
    await (await flow.nodeWithId('x')).handleSides.should.deep.equal(['top', 'bottom'])
    await (await flow.nodeWithId('r')).handleSides.should.deep.equal(['left', 'right'])
  })

  test('gives a node component the size that the node layer measured', async function () {
    const SizedNode: TOC<{ Args: NodeProps<TaskNode> }> = <template>
      <div style="width: 120px; height: 30px">{{@width}}x{{@height}}</div>
    </template>
    const sized = { task: SizedNode }
    const nodes = [task('a', 'Alpha', 0, 0)]
    await render(
      <template>
        <div style="width: 400px; height: 200px">
          <Flow @nodes={{nodes}} @nodeTypes={{sized}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.nodeTexts.should.deep.equal(['120x30'])
  })

  test('shows a node of a type with no component as a default node', async function () {
    const nodes: Node[] = [
      { id: 'x', type: 'unknown', position: { x: 0, y: 0 }, data: { label: 'X' } },
    ]
    await render(
      <template>
        <div style="width: 400px; height: 200px"><Flow @nodes={{nodes}} /></div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.nodeTexts.should.deep.equal(['X'])
  })

  test('culls: renders only the nodes and the edges that meet the view of the pane', async function () {
    const graph = new Graph()
    const nodes = [...graph.nodes, ...FAR]
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{nodes}} @edges={{CULLED_EDGES}} @nodeTypes={{nodeTypes}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.nodeIds.should.deep.equal(['a', 'b', 'c'])
    await flow.edgeIds.should.deep.equal(['e1', 'e2', 'e3'])
  })

  test('culls: an edge to a node out of the view ends at the handle of a node of its type', async function () {
    const graph = new Graph()
    const nodes = [...graph.nodes, ...FAR]
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow @nodes={{nodes}} @edges={{CULLED_EDGES}} @nodeTypes={{nodeTypes}} />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    // e1 ends at the target of 'b' (300, 0). 'far' (2,000, 0) is not rendered: e3 ends where the
    // target of 'b' is, 1,700 flow units to the right.
    const target = await (await flow.edgeWithId('e1')).targetPoint()
    await flow.edgeEnds('e3').should.deep.equal({ source: 'b:source', target: null })
    await (
      await flow.edgeWithId('e3')
    ).targetPoint.should.deep.equal({
      x: target.x + 1_700,
      y: target.y,
    })
  })

  test('FR-2: the nodes of a 1,000-node flow have 0 listeners and 0 modifiers', async function (assert) {
    const { nodes, edges } = grid(1_000)
    const probe = new ElementProbe().install()
    try {
      await render(
        <template>
          <div style="width: 800px; height: 600px">
            <Flow @nodes={{nodes}} @edges={{edges}} @defaultViewport={{ZOOMED_OUT}} />
          </div>
        </template>,
      )
      const flow = new FlowHarness(ember())
      await flow.state.should.equal('ready')
      await flow.nodeCount.should.equal(1_000)
      await flow.nodeListeners(probe).should.equal(0)
      // Not a `should` check: its report to QUnit has the arguments in it. The render tree of 1,000
      // nodes makes a message of 1.9 MB, and the browser does not answer testem in time.
      assert.strictEqual(await flow.nodeModifiers(probe, captureRenderTree(this.owner)), 0)
    } finally {
      probe.uninstall()
    }
  })
})
