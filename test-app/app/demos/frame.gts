// The frame of a demo: a Demo tab and a Code tab. The demo loads with `import()` when the frame
// scrolls into the view (decision 17), or at once with `@eager`. The Code tab shows the source
// files of the demo, which Vite reads at build time (`?raw`).
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { htmlSafe } from '@ember/template'
import { modifier } from 'ember-modifier'
import { Button } from '@ember-joinery/ember'
import type { ComponentLike } from '@glint/template'
import type { DemoInfo } from './registry.ts'
import { highlightCode } from './highlight.ts'

export interface DemoFrameSignature {
  Element: HTMLElement
  Args: {
    demo: DemoInfo
    /** Load the demo at once, not when it scrolls into the view. */
    eager?: boolean
    /** Show the title and the summary over the demo. Default true. */
    header?: boolean
  }
}

export default class DemoFrame extends Component<DemoFrameSignature> {
  @tracked tab: 'demo' | 'code' = 'demo'
  @tracked Demo: ComponentLike | null = null
  @tracked files: { name: string; code: string }[] | null = null
  @tracked file = 0
  @tracked error: string | null = null

  get showHeader(): boolean {
    return this.args.header ?? true
  }

  #load = async () => {
    if (this.Demo || this.error) return
    try {
      this.Demo = await this.args.demo.load()
    } catch (error) {
      this.error = `The demo did not load: ${String(error)}`
    }
  }

  /** Loads the demo when the frame is near the view. */
  whenVisible = modifier((element: HTMLElement) => {
    if (this.args.eager || typeof IntersectionObserver !== 'function') {
      void this.#load()
      return
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer.disconnect()
          void this.#load()
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  })

  select = async (tab: 'demo' | 'code') => {
    this.tab = tab
    if (tab === 'code' && !this.files) {
      this.files = await Promise.all(
        this.args.demo.files.map(async file => ({ name: file.name, code: await file.load() })),
      )
    }
  }

  selectFile = (index: number) => {
    this.file = index
  }

  get code(): string {
    return this.files?.[this.file]?.code ?? ''
  }

  /** The source with its syntax colours. highlightCode escapes the source, so it is safe. */
  get codeHtml() {
    return htmlSafe(highlightCode(this.code))
  }

  get isDemo(): boolean {
    return this.tab === 'demo'
  }

  get isCode(): boolean {
    return this.tab === 'code'
  }

  <template>
    <section
      class="demo-frame"
      aria-labelledby="demo-title-{{@demo.id}}"
      data-test-demo-frame={{@demo.id}}
      {{this.whenVisible}}
      ...attributes
    >
      <header class="demo-head">
        <div class="demo-heading {{unless this.showHeader 'demo-sr-only'}}">
          <h2 id="demo-title-{{@demo.id}}">{{@demo.title}}</h2>
          <p>{{@demo.summary}}</p>
        </div>
        <div class="demo-tabs" role="tablist" aria-label="{{@demo.title}} views">
          <Button
            @variant="ghost"
            @size="sm"
            type="button"
            role="tab"
            id="demo-tab-{{@demo.id}}-demo"
            aria-selected={{if this.isDemo "true" "false"}}
            aria-controls="demo-panel-{{@demo.id}}"
            data-test-demo-tab="demo"
            {{on "click" (fn this.select "demo")}}
          >Demo</Button>
          <Button
            @variant="ghost"
            @size="sm"
            type="button"
            role="tab"
            id="demo-tab-{{@demo.id}}-code"
            aria-selected={{if this.isCode "true" "false"}}
            aria-controls="demo-panel-{{@demo.id}}"
            data-test-demo-tab="code"
            {{on "click" (fn this.select "code")}}
          >Code</Button>
        </div>
      </header>
      <div
        class="demo-panel"
        id="demo-panel-{{@demo.id}}"
        role="tabpanel"
        aria-labelledby="demo-tab-{{@demo.id}}-{{this.tab}}"
      >
        {{#if this.isCode}}
          <div class="demo-code">
            {{#if this.files}}
              <div class="demo-files" role="group" aria-label="Files">
                {{#each this.files as |file index|}}
                  <Button
                    @variant="ghost"
                    @size="sm"
                    type="button"
                    aria-pressed={{if (this.isFile index) "true" "false"}}
                    {{on "click" (fn this.selectFile index)}}
                  >{{file.name}}</Button>
                {{/each}}
              </div>
              <pre tabindex="0" data-test-demo-code><code>{{this.codeHtml}}</code></pre>
            {{else}}
              <p class="demo-loading">Loading the source…</p>
            {{/if}}
          </div>
        {{/if}}
        <div class="demo-stage" hidden={{this.isCode}}>
          {{#if this.Demo}}
            <this.Demo />
          {{else if this.error}}
            <p class="demo-loading" role="alert">{{this.error}}</p>
          {{else}}
            <p class="demo-loading">Loading the demo…</p>
          {{/if}}
        </div>
      </div>
    </section>
  </template>

  isFile = (index: number) => index === this.file
}
