// A data pipeline as a DAG. The text is Mermaid: @spline-ts/io imports it, and ELK lays it out
// in a worker (@spline-ts/layout/elk). Edit the text and apply it: the nodes move to the new
// layout in an animation. A syntax error shows its line and column, and the flow does not change.
import Component from '@glimmer/component'
import { waitForPromise } from '@ember/test-waiters'
import { tracked } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { Button, Textarea } from '@ember-joinery/ember'
import { Flow, type Edge, type FlowApi, type Node } from '@spline-ts/ember'
import { updateNodes, type NodeChange } from '@spline-ts/core'
import type { LayoutResult } from '@spline-ts/layout'
import './pipeline.css'

const SOURCE = `flowchart LR
  raw[(Raw events)] --> clean[Clean]
  raw --> dedupe[Dedupe]
  clean --> join{Join users}
  dedupe --> join
  users[(Users)] --> join
  join --> daily[Daily totals]
  join --> features[Features]
  features --> train[Train model]
  daily --> report[Report]
  train --> score[Score]
  score --> report`

export interface PipelineSignature {
  Args: {
    /** `RIGHT` or `DOWN`. The default is `RIGHT`, and `DOWN` on a narrow screen. */
    direction?: 'RIGHT' | 'DOWN'
  }
}

export default class PipelineDemo extends Component<PipelineSignature> {
  @tracked text = SOURCE
  @tracked nodes: Node[] = []
  @tracked edges: Edge[] = []
  @tracked error = ''
  @tracked direction: 'RIGHT' | 'DOWN'
  @tracked ready = false
  #flow: FlowApi | null = null

  constructor(owner: unknown, args: PipelineSignature['Args']) {
    super(owner as never, args)
    // A phone is tall: the default there is top down.
    const narrow = typeof matchMedia === 'function' && matchMedia('(width <= 640px)').matches
    this.direction = args.direction ?? (narrow ? 'DOWN' : 'RIGHT')
    void waitForPromise(this.apply())
  }

  onNodesChange = (changes: NodeChange<Node>[]) => (this.nodes = updateNodes(this.nodes, changes))

  keep = (flow: FlowApi) => {
    this.#flow = flow
  }

  edit = (value: string) => {
    this.text = value
  }

  setDirection = (direction: 'RIGHT' | 'DOWN') => {
    this.direction = direction
    void waitForPromise(this.apply())
  }

  /** Imports the text, lays it out, and moves the nodes. */
  apply = async () => {
    const [{ importMermaid, ParseError }, { layout }, { elk }] = await Promise.all([
      import('@spline-ts/io'),
      import('@spline-ts/layout'),
      import('@spline-ts/layout/elk'),
    ])
    let imported
    try {
      imported = importMermaid(this.text)
    } catch (error) {
      this.error =
        error instanceof ParseError
          ? `Line ${error.line}, column ${error.column}: ${error.message}`
          : String(error)
      return
    }
    this.error = ''
    const nodes = this.#stages(imported.nodes)
    const result = await layout(nodes, imported.edges, {
      engine: elk,
      direction: this.direction,
      spacing: { node: 30, layer: 60 },
    })
    await this.#show(
      nodes,
      imported.edges.map(edge => ({ ...edge, type: 'smoothstep' })),
      result,
    )
  }

  /** The imported nodes, with a size. A node that the flow has starts at its position. */
  #stages(nodes: readonly Node[]): Node[] {
    const old = new Map(this.nodes.map(node => [node.id, node]))
    return nodes.map(node => ({
      ...node,
      type: 'stage',
      width: 150,
      height: 44,
      position: old.get(node.id)?.position ?? node.position,
    }))
  }

  /** Shows the first layout at once. A later layout moves the nodes in an animation. */
  async #show(nodes: Node[], edges: Edge[], result: LayoutResult): Promise<void> {
    const isFirst = !this.ready || !this.#flow
    this.nodes = isFirst
      ? nodes.map(node => ({ ...node, position: result.positions.get(node.id) ?? node.position }))
      : nodes
    this.edges = edges
    this.ready = true
    if (isFirst) return
    await this.#flow?.applyLayout(result)
    await this.#flow?.fitView({ duration: 300 })
  }

  isDirection = (direction: string) => this.direction === direction

  <template>
    <div class="pl-demo" data-test-demo="pipeline">
      <form class="pl-editor" aria-label="Mermaid source" {{on "submit" this.submit}}>
        <label for="pl-text">Mermaid</label>
        <Textarea
          id="pl-text"
          spellcheck="false"
          @value={{this.text}}
          @onValueChange={{this.edit}}
        />
        {{#if this.error}}
          <p class="pl-error" role="alert" data-test-pl-error>{{this.error}}</p>
        {{/if}}
        <div class="pl-actions">
          <Button @size="sm" type="submit">Apply</Button>
          <Button
            @size="sm"
            @variant="outline"
            aria-pressed={{if (this.isDirection "RIGHT") "true" "false"}}
            {{on "click" (fn this.setDirection "RIGHT")}}
          >Left to right</Button>
          <Button
            @size="sm"
            @variant="outline"
            aria-pressed={{if (this.isDirection "DOWN") "true" "false"}}
            {{on "click" (fn this.setDirection "DOWN")}}
          >Top down</Button>
        </div>
      </form>
      <div class="pl-canvas">
        {{#if this.ready}}
          <Flow
            @nodes={{this.nodes}}
            @edges={{this.edges}}
            @onNodesChange={{this.onNodesChange}}
            @fitView={{true}}
            @ariaLabel="Data pipeline"
            as |flow|
          >
            {{this.keep flow}}
            <flow.Background @variant="dots" />
            <flow.Controls />
          </Flow>
        {{/if}}
      </div>
    </div>
  </template>

  submit = (event: Event) => {
    event.preventDefault()
    void waitForPromise(this.apply())
  }
}
