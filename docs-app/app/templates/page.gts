import { Page } from 'kolay/components'
import { headingAnchors } from '../heading-anchors.ts'
import { codeCopy } from '../code-copy.ts'

<template>
  <Page>
    <:pending>
      <p class='guide-loading' role='status'>Loading…</p>
    </:pending>
    <:error as |error|>
      <div class='guide-error' role='alert'>{{String error}}</div>
    </:error>
    <:success as |Prose|>
      <article class='guide-prose' {{headingAnchors}} {{codeCopy}}><Prose /></article>
    </:success>
  </Page>
</template>
