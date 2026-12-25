import DemoFrame from '../../demos/frame.gts'
import { DEMOS } from '../../demos/registry.ts'
import WorkbenchFooter from '../../components/workbench-footer.gts'
import '../../styles/workbench-footer.css'

const SITE = 'https://joegaudet.com/spline/'

<template>
  {{! The bar of the Workbench sites (BRAND.md sections 2 and 13). A demo in a frame has none. }}
  <nav class="demo-bar" aria-label="Site">
    <a class="demo-brand" href={{SITE}}>
      <img src="{{SITE}}logo.svg" alt="" width="28" height="28" />
      Spline
    </a>
    <ul>
      <li><a href="{{SITE}}guide/">Guide</a></li>
      <li><a href="{{SITE}}stories/">Stories</a></li>
      <li><a href="https://github.com/joegaudet/spline">GitHub</a></li>
    </ul>
  </nav>
  <main class="demo-gallery">
    <h1>Spline demos</h1>
    {{#each DEMOS as |demo index|}}
      <DemoFrame @demo={{demo}} @eager={{if index false true}} />
    {{/each}}
  </main>
  <WorkbenchFooter />
</template>
