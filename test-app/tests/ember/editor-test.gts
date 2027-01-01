// WI-10, WI-11 and WI-12 of the plan: the editor parts (resizer, toolbar, delete, history,
// clipboard and palette), sub-flows and groups, and the keyboard with the live region.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render } from '@ember/test-helpers'
import { tracked } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import type { TOC } from '@ember/component/template-only'
import { role } from '@harnessed-ts/core'
import { ember } from '@harnessed-ts/ember'
import {
  Flow,
  Handle,
  NodeResizer,
  NodeToolbar,
  Palette,
  type Edge,
  type Node,
  type NodeProps,
} from '@spline-ts/ember'
import {
  addEdge,
  updateEdges,
  updateNodes,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from '@spline-ts/core'
import {
  drag,
  ElementProbe,
  FlowHarness,
  PaletteHarness,
  SplineHarness,
  watch,
} from '@spline-ts/test-support'
import { a11yAuditChecked } from '../helpers/a11y-audit-checked'

type TaskNode = Node<{ label: string }>

const LABEL_STYLE = 'background: #fff; color: #1a192b'

/** A node with a resizer and a toolbar, as an app writes them: only when the node is engaged. */
const EditableNode: TOC<{ Args: NodeProps<TaskNode> }> = <template>
  <Handle @type="target" @position="left" />
  <span style={{LABEL_STYLE}}>{{@data.label}}</span>
  {{#if @engaged}}
    <NodeResizer @minWidth={{60}} @minHeight={{24}} />
    <NodeToolbar @label="Actions of {{@data.label}}">
      <button type="button" {{on "click" (fn markClicked @id)}}>Run</button>
    </NodeToolbar>
  {{/if}}
  <Handle @type="source" @position="right" />
</template>

const clicked: string[] = []
const markClicked = (id: string) => clicked.push(id)

const nodeTypes = { task: EditableNode }

const task = (id: string, x: number, y: number, extra: Partial<TaskNode> = {}): TaskNode => ({
  id,
  type: 'task',
  position: { x, y },
  data: { label: `Task ${id.toUpperCase()}` },
  width: 96,
  height: 32,
  ...extra,
})

class App {
  @tracked nodes: TaskNode[]
  @tracked edges: Edge[]
  constructor(nodes: TaskNode[], edges: Edge[] = []) {
    this.nodes = nodes
    this.edges = edges
  }
  onNodesChange = (changes: NodeChange<TaskNode>[]) =>
    (this.nodes = updateNodes(this.nodes, changes))
  onEdgesChange = (changes: EdgeChange[]) => (this.edges = updateEdges(this.edges, changes))
  onConnect = (connection: Connection) => (this.edges = addEdge(connection, this.edges))
  nodeIds = () => this.nodes.map(node => node.id)
  edgeIds = () => this.edges.map(edge => edge.id)
  size = (id: string) => {
    const node = this.nodes.find(n => n.id === id)
    return { width: node?.width, height: node?.height }
  }
}

const star = () =>
  new App(
    [
      task('a', 160, 120),
      task('b', 400, 40),
      task('c', 400, 200),
      task('d', 0, 40),
      task('e', 0, 260),
    ],
    [
      { id: 'ab', source: 'a', target: 'b' },
      { id: 'ac', source: 'a', target: 'c' },
      { id: 'da', source: 'd', target: 'a' },
      { id: 'de', source: 'd', target: 'e' },
    ],
  )

module('Ember | Flow editor', function (hooks) {
  setupRenderingTest(hooks)

  test('FR-6: Delete removes a node and its 3 edges, and undo brings them back with their ids', async function () {
    const app = star()
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @edges={{app.edges}}
            @nodeTypes={{nodeTypes}}
            @onNodesChange={{app.onNodesChange}}
            @onEdgesChange={{app.onEdgesChange}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await (await flow.nodeWithId('a')).click()
    await flow.press('Delete')
    await watch(ember(), app.nodeIds).value.should.deep.equal(['b', 'c', 'd', 'e'])
    await watch(ember(), app.edgeIds).value.should.deep.equal(['de'])
    await flow.liveText.should.match(/deleted/i)
    await flow.press('z', { ctrlKey: true })
    await watch(ember(), app.nodeIds).value.should.deep.equal(['a', 'b', 'c', 'd', 'e'])
    await watch(ember(), app.edgeIds).value.should.deep.equal(['ab', 'ac', 'da', 'de'])
    await flow.press('z', { ctrlKey: true, shiftKey: true })
    await watch(ember(), app.nodeIds).value.should.deep.equal(['b', 'c', 'd', 'e'])
  })

  test('FR-6: copy and paste put 2 new nodes and 1 new edge at the pointer, with unique ids', async function () {
    const app = star()
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @edges={{app.edges}}
            @nodeTypes={{nodeTypes}}
            @onNodesChange={{app.onNodesChange}}
            @onEdgesChange={{app.onEdgesChange}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await (await flow.nodeWithId('a')).click()
    await (await flow.nodeWithId('b')).click({ shiftKey: true })
    await flow.press('c', { ctrlKey: true })
    await flow.pointerTo({ x: 600, y: 300 })
    await flow.press('v', { ctrlKey: true })
    await watch(ember(), () => app.nodes.length).value.should.equal(7)
    await watch(ember(), () => app.edges.length).value.should.equal(5)
    await flow.selectedNodeIds.should.deep.equal(['a-1', 'b-1'])
    await (await flow.nodeWithId('a-1')).position.should.deep.equal({ x: 600, y: 380 })
    await flow.edgeEnds('ab-1').should.deep.equal({ source: 'a-1:source', target: 'b-1:target' })
  })

  test('FR-2 and FR-6: the resizer mounts only on the selected node, and a drag of a corner resizes it', async function () {
    const app = star()
    const probe = new ElementProbe().install()
    try {
      await render(
        <template>
          <div style="width: 800px; height: 400px">
            <Flow
              @nodes={{app.nodes}}
              @edges={{app.edges}}
              @nodeTypes={{nodeTypes}}
              @onNodesChange={{app.onNodesChange}}
            />
          </div>
        </template>,
      )
      const flow = new FlowHarness(ember())
      await flow.state.should.equal('ready')
      await flow.resizerNodeIds.should.deep.equal([])
      await (await flow.nodeWithId('a')).click()
      await flow.resizerNodeIds.should.deep.equal(['a'])
      await flow.toolbarNodeIds.should.deep.equal(['a'])
      await (await flow.nodeWithId('c')).click()
      await flow.resizerNodeIds.should.deep.equal(['c'])
      await (await flow.nodeWithId('c')).resizeBy('bottom-right', 40, 20)
      await watch(ember(), () => app.size('c')).value.should.deep.equal({ width: 136, height: 52 })
      await flow.liveText.should.equal('Task C resized to 136 by 52.')
      await flow.press('z', { ctrlKey: true })
      await watch(ember(), () => app.size('c')).value.should.deep.equal({ width: 96, height: 32 })
      // The static nodes still have no listener.
      await (await flow.nodeWithId('c')).unhover()
      await flow.clickPane({ x: 700, y: 380 })
      await flow.nodeListeners(probe).should.equal(0)
    } finally {
      probe.uninstall()
    }
  })

  test('WI-10: a button of the toolbar works, and a drag from it does not move the node', async function () {
    const app = star()
    clicked.length = 0
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @edges={{app.edges}}
            @nodeTypes={{nodeTypes}}
            @onNodesChange={{app.onNodesChange}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await (await flow.nodeWithId('b')).click()
    await (await flow.nodeWithId('b')).clickToolbarButton('Run')
    await watch(ember(), () => [...clicked]).value.should.deep.equal(['b'])
    const run = await SplineHarness.at(ember(), role('button', { name: 'Run' })).self.boundingBox()
    const from = { x: run.x + run.width / 2, y: run.y + run.height / 2 }
    await drag(from, { x: from.x + 40, y: from.y + 40 })
    await (await flow.nodeWithId('b')).position.should.deep.equal({ x: 400, y: 40 })
    await a11yAuditChecked()
  })

  test('WI-10: an item of the palette drops a new node, with the mouse, a finger or the keyboard', async function () {
    const app = new App([task('a', 0, 0)])
    const items = [
      { type: 'task', label: 'Task', data: { label: 'New task' } },
      { type: 'output', label: 'Output', data: { label: 'Done' } },
    ]
    await render(
      <template>
        <div style="display: flex; width: 900px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @nodeTypes={{nodeTypes}}
            @onNodesChange={{app.onNodesChange}}
            as |flow|
          >
            <Palette @flow={{flow}} @items={{items}} />
          </Flow>
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    const palette = new PaletteHarness(ember())
    await flow.state.should.equal('ready')
    await palette.labels.should.deep.equal(['Task', 'Output'])
    await palette.dragItemTo('Task', await flow.panePoint({ x: 400, y: 200 }))
    await watch(ember(), () => app.nodes.length).value.should.equal(2)
    await palette.dragItemTo('Output', await flow.panePoint({ x: 600, y: 100 }), {
      pointerType: 'touch',
    })
    await watch(ember(), () => app.nodes.map(n => n.type)).value.should.deep.equal([
      'task',
      'task',
      'output',
    ])
    await palette.activate('Task')
    await watch(ember(), () => app.nodes.length).value.should.equal(4)
    await flow.press('z', { ctrlKey: true })
    await watch(ember(), () => app.nodes.length).value.should.equal(3)
    await a11yAuditChecked()
  })

  test('FR-7: a collapsed group hides its 4 children, and each edge to a child goes to the group', async function () {
    const group: TaskNode = {
      id: 'g',
      type: 'group',
      position: { x: 200, y: 20 },
      data: { label: 'Group G' },
      width: 300,
      height: 300,
    }
    const children = ['k1', 'k2', 'k3', 'k4'].map((id, i) =>
      task(id, 20 + (i % 2) * 140, 40 + Math.floor(i / 2) * 120, {
        parentId: 'g',
        extent: 'parent',
      }),
    )
    const app = new App(
      [task('out', 0, 100), group, ...children],
      [
        { id: 'e1', source: 'out', target: 'k1' },
        { id: 'e2', source: 'out', target: 'k4' },
        { id: 'inner', source: 'k1', target: 'k2' },
      ],
    )
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @edges={{app.edges}}
            @nodeTypes={{nodeTypes}}
            @onNodesChange={{app.onNodesChange}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.nodeIds.should.deep.equal(['out', 'g', 'k1', 'k2', 'k3', 'k4'])
    await (await flow.nodeWithId('g')).toggleCollapse()
    await flow.nodeIds.should.deep.equal(['out', 'g'])
    await flow.edgeIds.should.deep.equal(['e1', 'e2'])
    await flow.edgeEnds('e1').should.deep.equal({ source: 'out:source', target: 'g:target' })
    await (await flow.nodeWithId('g')).toggleCollapse()
    await flow.nodeIds.should.deep.equal(['out', 'g', 'k1', 'k2', 'k3', 'k4'])
    // A child with `extent: 'parent'` stays in its group.
    await (await flow.nodeWithId('k4')).dragBy(400, 0)
    await (
      await flow.nodeWithId('k4')
    ).position.should.deep.equal({ x: 200 + 300 - 96, y: 20 + 160 })
    await a11yAuditChecked()
  })

  test('FR-7: Ctrl+G puts the selection in a new group', async function () {
    const app = star()
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @edges={{app.edges}}
            @nodeTypes={{nodeTypes}}
            @onNodesChange={{app.onNodesChange}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await (await flow.nodeWithId('b')).click()
    await (await flow.nodeWithId('c')).click({ shiftKey: true })
    await flow.press('g', { ctrlKey: true })
    await watch(ember(), () =>
      app.nodes.map(n => `${n.id}${n.parentId ? `<${n.parentId}` : ''}`),
    ).value.should.deep.equal(['a', 'group-1', 'b<group-1', 'c<group-1', 'd', 'e'])
  })

  test('FR-13: the flow is one tab stop, and the arrow keys move the focus between the nodes', async function () {
    const app = new App([task('a', 0, 100), task('b', 300, 100), task('far', 3000, 100)])
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @nodeTypes={{nodeTypes}}
            @onNodesChange={{app.onNodesChange}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.tabStops.should.deep.equal(['a'])
    await flow.focusNode('a')
    await flow.press('ArrowRight')
    await flow.focusedNodeId.should.equal('b')
    await flow.tabStops.should.deep.equal(['b'])
    // far is out of the view: the culler did not render it. It mounts, and then it gets focus.
    await flow.nodeIds.should.deep.equal(['a', 'b'])
    await flow.press('ArrowRight')
    await flow.focusedNodeId.should.equal('far')
    await a11yAuditChecked()
  })

  test('FR-13: Shift and an arrow key move the node one grid step, and the live region tells the position', async function () {
    const app = new App([task('a', 0, 100), task('b', 300, 100)])
    const grid: [number, number] = [20, 20]
    await render(
      <template>
        <div style="width: 800px; height: 400px">
          <Flow
            @nodes={{app.nodes}}
            @nodeTypes={{nodeTypes}}
            @onNodesChange={{app.onNodesChange}}
            @snapGrid={{grid}}
          />
        </div>
      </template>,
    )
    const flow = new FlowHarness(ember())
    await flow.state.should.equal('ready')
    await flow.focusNode('a')
    await flow.press('ArrowDown', { shiftKey: true })
    await (await flow.nodeWithId('a')).position.should.deep.equal({ x: 0, y: 120 })
    await flow.liveText.should.equal('Task A moved to 0, 120.')
    await flow.press('z', { ctrlKey: true })
    await (await flow.nodeWithId('a')).position.should.deep.equal({ x: 0, y: 100 })
  })

  test('WI-10: a button with data-spline-action calls @onAction, with no listener on the node', async function () {
    const actions: string[] = []
    const onAction = (action: string, nodeId: string | null) => actions.push(`${action}:${nodeId}`)
    const ActionNode: TOC<{ Args: NodeProps<TaskNode> }> = <template>
      <span style={{LABEL_STYLE}}>{{@data.label}}</span>
      <button type="button" class="nodrag" data-spline-action="expand">Expand</button>
    </template>
    const types = { task: ActionNode }
    const app = new App([task('a', 0, 0, { width: 160 })])
    const probe = new ElementProbe().install()
    try {
      await render(
        <template>
          <div style="width: 800px; height: 400px">
            <Flow @nodes={{app.nodes}} @nodeTypes={{types}} @onAction={{onAction}} />
          </div>
        </template>,
      )
      const flow = new FlowHarness(ember())
      await flow.state.should.equal('ready')
      await (await flow.nodeWithId('a')).clickToolbarButton('Expand')
      await watch(ember(), () => [...actions]).value.should.deep.equal(['expand:a'])
      await flow.nodeListeners(probe).should.equal(0)
    } finally {
      probe.uninstall()
    }
  })
})
