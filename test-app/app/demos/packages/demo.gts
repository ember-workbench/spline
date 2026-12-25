// The packages of Spline, drawn by Spline: each package is a node, and each dependency an edge.
// A node links to the README of its package.
import type { TOC } from '@ember/component/template-only'
import { Flow, Handle, type Edge, type Node, type NodeProps } from '@spline-ts/ember'
import './packages.css'

type Pkg = Node<{ name: string; kind: string; text: string }, 'pkg'>

const PkgNode: TOC<{ Args: NodeProps<Pkg> }> = <template>
  <Handle @type="target" @position="top" />
  <a
    class="pk-link nodrag"
    href="https://github.com/ember-workbench/spline/tree/main/packages/{{@data.name}}"
    target="_top"
  >
    <span class="pk-name">@spline-ts/{{@data.name}}</span>
    <span class="pk-kind">{{@data.kind}}</span>
    <span class="pk-text">{{@data.text}}</span>
  </a>
  <Handle @type="source" @position="bottom" />
</template>

const nodeTypes = { pkg: PkgNode }

const pkg = (name: string, x: number, y: number, about: Omit<Pkg['data'], 'name'>): Pkg => ({
  id: name,
  type: 'pkg',
  position: { x, y },
  data: { name, ...about },
  draggable: false,
})

const nodes: Pkg[] = [
  pkg('charts', 0, 0, { kind: 'Ember addon', text: 'Sankey, treemap, chord, Gantt, scatter' }),
  pkg('ember', 260, 0, { kind: 'Ember addon', text: 'Flow, the editor, Background, MiniMap' }),
  pkg('test-support', 520, 0, { kind: 'TypeScript', text: 'Harnesses for each component' }),
  pkg('webgl', 0, 170, { kind: 'TypeScript', text: 'The canvas layer: boxes, lines, points' }),
  pkg('core', 260, 170, { kind: 'TypeScript', text: 'The port of @xyflow/system' }),
  pkg('layout', 520, 170, { kind: 'TypeScript', text: 'ELK, d3-dag, tree and force' }),
  pkg('io', 780, 170, { kind: 'TypeScript', text: 'Mermaid, DOT, JSON Canvas, SVG' }),
]

const dep = (source: string, target: string): Edge => ({
  id: `${source}-${target}`,
  source,
  target,
})

const edges: Edge[] = [
  dep('charts', 'core'),
  dep('charts', 'webgl'),
  dep('charts', 'ember'),
  dep('ember', 'core'),
  dep('ember', 'webgl'),
  dep('layout', 'core'),
  dep('io', 'core'),
]

const PackagesDemo: TOC<object> = <template>
  <div class="pk-demo" data-test-demo="packages">
    <Flow
      @nodes={{nodes}}
      @edges={{edges}}
      @nodeTypes={{nodeTypes}}
      @fitView={{true}}
      @nodesConnectable={{false}}
      @ariaLabel="The packages of Spline"
    />
  </div>
</template>

export default PackagesDemo
