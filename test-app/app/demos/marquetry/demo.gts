// The AI flow demo (WI-22): a prompt makes a flow. The model streams a flow spec, and Spline adds
// each node while the stream arrives. At the end, the flow moves to a layered placement in one
// animation (`applyLayout`). With the model proxy of the build (`VITE_SPLINE_MODEL_URL`), the
// model writes the spec. With no proxy, or when it does not answer in 3 s, a recorded stream
// plays. A badge tells which mode is live.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { registerDestructor } from '@ember/destroyable'
import { waitForPromise } from '@ember/test-waiters'
import type Owner from '@ember/owner'
import { Button, Textarea } from '@ember-joinery/ember'
import { Flow, type Edge, type FitViewOptions, type FlowApi } from '@spline-ts/ember'
import {
  addEdge,
  updateEdges,
  updateNodes,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from '@spline-ts/core'
import type { Spec } from '@ember-marquetry/core'
import { MODEL_URL, SERVER_TIMEOUT } from '../backend.ts'
import StepNode from './step-node.gts'
import {
  EXAMPLES,
  applyFlowPatch,
  emptyFlowSpec,
  exampleFlow,
  layered,
  nearestExample,
  toFlow,
  type Example,
  type FlowStep,
} from './model.ts'
import { livePatches, recordedPatches, type SourceItem } from './source.ts'
import './marquetry.css'

const nodeTypes = { flowstep: StepNode }

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Takes the patches of one run, and shows the spec one time in each frame. */
class SpecView {
  readonly signal: AbortSignal
  readonly #show: (spec: Spec) => void
  #spec = emptyFlowSpec()
  #frame: number | null = null
  /** The lines that were not a patch of the flow. */
  skipped = 0

  constructor(signal: AbortSignal, show: (spec: Spec) => void) {
    this.signal = signal
    this.#show = show
  }

  take(item: SourceItem): void {
    if (this.signal.aborted) return
    if (item.type === 'skipped') {
      this.skipped++
      return
    }
    const result = applyFlowPatch(this.#spec, item.op)
    if (!result.ok) this.skipped++
    this.#spec = result.spec
    // One render for each frame: the new nodes come before the measure of the frame.
    this.#frame ??= requestAnimationFrame(() => {
      this.#frame = null
      if (!this.signal.aborted) this.#show(this.#spec)
    })
  }

  stop(): void {
    if (this.#frame !== null) cancelAnimationFrame(this.#frame)
  }
}

export type ModelMode = 'live' | 'recorded'

export interface MarquetryDemoSignature {
  Args: {
    /** The URL of the model proxy. Default: `VITE_SPLINE_MODEL_URL` of the build. */
    modelUrl?: string | null
    /** The speed of a recorded stream: 1 plays at the recorded times, 0 with no wait. */
    speed?: number
    /** The time of the layout animation, in milliseconds. Default 400. */
    layoutTime?: number
    /** The time to wait for the model proxy, in milliseconds. Default 3000. */
    timeout?: number
  }
}

export default class MarquetryDemo extends Component<MarquetryDemoSignature> {
  @tracked prompt = EXAMPLES[0]!.recording.prompt
  /** The flow of the first example, until the first run. */
  @tracked nodes: FlowStep[] = exampleFlow(EXAMPLES[0]!).nodes
  @tracked edges: Edge[] = exampleFlow(EXAMPLES[0]!).edges
  @tracked running = false
  @tracked mode: ModelMode
  @tracked status = 'An example flow. Write a prompt or pick an example, then press Run.'
  readonly examples = EXAMPLES
  /** Room at the top for the status and the buttons. A zoom of 0.7 to 1: legible on a phone. */
  fit: FitViewOptions = {
    padding: { top: '48px', left: '16px', right: '16px', bottom: '16px' },
    minZoom: 0.7,
    maxZoom: 1,
  }
  #abort: AbortController | null = null

  constructor(owner: Owner, args: MarquetryDemoSignature['Args']) {
    super(owner, args)
    this.mode = this.modelUrl ? 'live' : 'recorded'
    registerDestructor(this, () => this.#abort?.abort())
  }

  get modelUrl(): string | null {
    return this.args.modelUrl === undefined ? MODEL_URL : this.args.modelUrl
  }

  get modeText(): string {
    return this.mode === 'live' ? 'Live model' : 'Recorded stream'
  }

  get state(): string {
    return this.running ? 'running' : 'ready'
  }

  onNodesChange = (changes: NodeChange<FlowStep>[]) => {
    this.nodes = updateNodes(this.nodes, changes)
  }

  onEdgesChange = (changes: EdgeChange<Edge>[]) => {
    this.edges = updateEdges(this.edges, changes)
  }

  onConnect = (connection: Connection) => {
    this.edges = addEdge(connection, this.edges)
  }

  setPrompt = (event: Event) => {
    this.prompt = (event.target as HTMLTextAreaElement).value
  }

  pick = (example: Example) => {
    this.prompt = example.recording.prompt
  }

  run = (flow: FlowApi<FlowStep>) => {
    if (this.running) return
    void waitForPromise(this.#run(flow))
  }

  async #run(flow: FlowApi<FlowStep>): Promise<void> {
    this.#abort?.abort()
    const abort = new AbortController()
    this.#abort = abort
    this.running = true
    this.nodes = []
    this.edges = []
    flow.clearHistory()
    const view = new SpecView(abort.signal, spec => this.#show(spec))
    const prompt = this.prompt.trim() || this.examples[0]!.recording.prompt
    let note = ''
    try {
      const url = this.modelUrl
      const live = url ? await this.#playModel(url, prompt, view) : false
      if (url && !live) note = 'The model did not answer, so a recorded stream plays. '
      if (!live && !abort.signal.aborted) note += await this.#playRecording(prompt, view)
      // The last patches show in the next frame. Flow measures the new nodes before the layout.
      await nextFrame()
      await nextFrame()
      await nextFrame()
      if (!abort.signal.aborted) await this.#finish(flow, note, view.skipped)
    } finally {
      view.stop()
      if (this.#abort === abort) this.running = false
    }
  }

  #show(spec: Spec): void {
    const next = toFlow(spec, this.nodes, this.edges)
    this.nodes = next.nodes
    this.edges = next.edges
  }

  /** Plays the stream of the model. False when the model gave no flow. */
  async #playModel(url: string, prompt: string, view: SpecView): Promise<boolean> {
    this.status = 'The model writes the flow…'
    const timeout = this.args.timeout ?? SERVER_TIMEOUT
    try {
      for await (const item of livePatches(url, prompt, view.signal, { timeout })) view.take(item)
      return true
    } catch {
      // The page never shows a broken demo: with no flow from the model, a recording plays.
      return this.nodes.length > 0 || view.signal.aborted
    }
  }

  /** Plays the recording of the nearest example. Returns a note when it is of another prompt. */
  async #playRecording(prompt: string, view: SpecView): Promise<string> {
    this.mode = 'recorded'
    const { label, recording } = nearestExample(prompt)
    this.status = 'The recorded stream plays…'
    const speed = this.args.speed ?? 1
    for await (const item of recordedPatches(recording, speed, view.signal)) view.take(item)
    return recording.prompt === prompt
      ? ''
      : `The recording of the nearest example plays: “${label}”. `
  }

  /** Lays the flow out, and tells the result. */
  async #finish(flow: FlowApi<FlowStep>, note: string, skipped: number): Promise<void> {
    const duration = reducedMotion() ? 0 : (this.args.layoutTime ?? 400)
    await flow.applyLayout({ positions: layered(this.nodes, this.edges) }, { duration })
    await flow.fitView({ ...this.fit, duration })
    const lines = skipped > 0 ? ` ${skipped} lines were not a flow step.` : ''
    this.status = `${note}${this.nodes.length} nodes and ${this.edges.length} edges.${lines}`
  }

  <template>
    <div class="mq-demo" data-test-demo="marquetry" data-state={{this.state}}>
      <div class="mq-prompt">
        <label class="mq-prompt-label" for="mq-prompt">Prompt</label>
        <Textarea
          id="mq-prompt"
          rows="2"
          value={{this.prompt}}
          data-test-demo-prompt
          {{on "input" this.setPrompt}}
        />
        <div class="mq-examples" role="group" aria-label="Example prompts">
          {{#each this.examples as |example|}}
            <Button
              @size="sm"
              @variant="outline"
              data-test-demo-example
              {{on "click" (fn this.pick example)}}
            >{{example.label}}</Button>
          {{/each}}
        </div>
        <span class="demo-mode" data-test-demo-mode data-mode={{this.mode}}>{{this.modeText}}</span>
      </div>
      <div class="mq-flow">
        <Flow
          @nodes={{this.nodes}}
          @edges={{this.edges}}
          @nodeTypes={{nodeTypes}}
          @onNodesChange={{this.onNodesChange}}
          @onEdgesChange={{this.onEdgesChange}}
          @onConnect={{this.onConnect}}
          @fitView={{true}}
          @fitViewOptions={{this.fit}}
          @maxZoom={{1.5}}
          @ariaLabel="The flow of the prompt"
          as |flow|
        >
          <div class="mq-bar">
            <Button
              @size="sm"
              disabled={{this.running}}
              data-test-demo-run
              {{on "click" (fn this.run flow)}}
            >Run</Button>
            <Button
              @size="sm"
              @variant="outline"
              disabled={{if flow.canUndo false true}}
              {{on "click" flow.undo}}
            >Undo</Button>
          </div>
          <p class="mq-status" role="status" data-test-demo-status>{{this.status}}</p>
          <flow.Background @variant="dots" />
          <flow.Controls @position="bottom-left" />
        </Flow>
      </div>
    </div>
  </template>
}
