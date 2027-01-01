#!/usr/bin/env node
// The touch check of the demos (decision 8, NFR-8, ADR-0001). It serves the built demo page
// (docs/site/demo, from `pnpm demo:build`) and runs each gesture of each flow demo twice: at
// 390 px with a touch screen, and at 1280 px with a mouse. A touch gesture goes through the
// Chrome DevTools Protocol (Input.dispatchTouchEvent), as a finger does.
//
//   pnpm demo:touch                 after `pnpm demo:build`; the touch step of `pnpm gate` runs it
//   pnpm demo:touch --shard 1/2     one shard of the runs, as CI does
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { readShard } from '../../scripts/gate.mjs'

const root = resolve(fileURLToPath(new URL('../../docs/site', import.meta.url)))
const BASE = '/spline/'
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

/** The flow demos and the gestures that each one has. */
export const CHECKS = {
  workflow: ['pan', 'pinch', 'drag', 'connect', 'box'],
  'org-chart': ['pan', 'pinch', 'drag', 'box'],
  // The edges of the pipeline come from its Mermaid text: it has no connect.
  pipeline: ['pan', 'pinch', 'drag', 'box'],
  'large-graph': ['pan', 'pinch'],
  listeners: ['pan', 'pinch', 'drag', 'connect', 'box'],
  packages: ['pan', 'pinch'],
  // The statechart viewer is read-only: no drag, no connect.
  switchyard: ['pan', 'pinch', 'box'],
  // The family demos (M7). The checks use the first pane of the multiplayer demo.
  dovetail: ['pan', 'pinch', 'drag', 'connect', 'box'],
  marquetry: ['pan', 'pinch', 'drag', 'connect', 'box'],
  formwright: ['pan', 'pinch', 'drag', 'connect', 'box'],
}

/**
 * The moves of a pan or a pinch, for a demo that needs fewer than the default. Each move of the
 * large graph draws 50,000 boxes and 800,000 line segments. The CI runner has no GPU, so one draw
 * takes seconds there. Three moves are the same gesture: the distance does not change.
 */
const MOVES = { 'large-graph': 3 }

/**
 * The runs of the check: each demo with a finger, then with the mouse. With a shard (`1/2`), each
 * run whose turn it is, so the two runs of the large graph go to different shards.
 */
export function runsOf(shard) {
  const runs = Object.entries(CHECKS).flatMap(([id, gestures]) =>
    ['touch', 'mouse'].map(mode => ({ id, gestures, mode })),
  )
  if (shard === undefined) return runs
  const [index, count] = readShard(shard)
  return runs.filter((_, i) => i % count === index - 1)
}

function serve() {
  const server = createServer((request, response) => {
    let path = decodeURIComponent(new URL(request.url, 'http://x').pathname)
    if (!path.startsWith(BASE)) path = BASE
    let file = join(root, path.slice(BASE.length))
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file)) {
      response.writeHead(404)
      response.end()
      return
    }
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    response.end(readFileSync(file))
  })
  return new Promise(done => server.listen(0, '127.0.0.1', () => done(server)))
}

const viewportOf = page =>
  page.evaluate(() => {
    const style = document.querySelector('[data-test-spline-viewport]')?.getAttribute('style') ?? ''
    const t =
      /translate\(\s*(-?[\d.e+-]+)px\s*,\s*(-?[\d.e+-]+)px\s*\)\s*scale\(\s*([\d.e+-]+)\s*\)/.exec(
        style,
      )
    return t ? { x: Number(t[1]), y: Number(t[2]), zoom: Number(t[3]) } : null
  })

/** An empty point of the pane: no node, no handle, no panel under it, nor `gap` px to each side. */
const emptyPoint = (page, gap = 0) =>
  page.evaluate(gap => {
    const pane = document.querySelector('[data-test-spline-pane]').getBoundingClientRect()
    for (let fy = 0.35; fy < 0.95; fy += 0.05) {
      for (let fx = 0.3; fx < 0.95; fx += 0.05) {
        const x = pane.left + pane.width * fx
        const y = pane.top + pane.height * fy
        // A finger is not a point: the browser moves a touch to a handle near it. So the
        // points 14 px around must be empty too.
        const empty = [
          [0, 0],
          [14, 0],
          [-14, 0],
          [0, 14],
          [0, -14],
          [gap, 0],
          [-gap, 0],
        ].every(([dx, dy]) =>
          document
            .elementFromPoint(x + dx, y + dy)
            ?.matches(
              '[data-test-spline-pane], .spline-viewport, .spline-edges, .spline-nodes, .spline-background, .spline-background *',
            ),
        )
        if (empty) return { x, y }
      }
    }
    return null
  }, gap)

/**
 * The first of `locator` with a part in the first pane that no panel covers, and the middle of
 * that part. After the pan and the pinch, some nodes are out of the view, or larger than it.
 */
async function firstInView(page, locator) {
  const pane = await page.locator('[data-test-spline-pane]').first().boundingBox()
  for (let i = 0; i < (await locator.count()); i++) {
    const item = locator.nth(i)
    const box = await item.boundingBox()
    if (!box) continue
    const left = Math.max(box.x, pane.x + 8)
    const top = Math.max(box.y, pane.y + 8)
    const right = Math.min(box.x + box.width, pane.x + pane.width - 8)
    const bottom = Math.min(box.y + box.height, pane.y + pane.height - 8)
    if (right - left < 8 || bottom - top < 8) continue
    const point = { x: (left + right) / 2, y: (top + bottom) / 2 }
    if (
      await item.evaluate(
        (element, p) => element.contains(document.elementFromPoint(p.x, p.y)),
        point,
      )
    )
      return { item, point }
  }
  return null
}

const center = async locator => {
  const box = await locator.boundingBox()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** A gesture of fingers: a list of frames, each a list of points (one for each finger). */
async function touch(cdp, frames, holdMs = 0) {
  const points = frame =>
    frame.map((p, id) => ({ x: p.x, y: p.y, id, radiusX: 8, radiusY: 8, force: 1 }))
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(frames[0]) })
  if (holdMs) await new Promise(r => setTimeout(r, holdMs))
  for (const frame of frames.slice(1)) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(frame) })
    await new Promise(r => setTimeout(r, 16))
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await new Promise(r => setTimeout(r, 150))
}

const line = (a, b, steps = 8) =>
  Array.from({ length: steps + 1 }, (_, i) => [
    { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps },
  ])

async function mouseDrag(page, a, b, { shift = false, steps = 10 } = {}) {
  if (shift) await page.keyboard.down('Shift')
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps })
  await page.mouse.up()
  if (shift) await page.keyboard.up('Shift')
  await page.waitForTimeout(150)
}

/** The first flow of the page. */
const flowOf = page => page.locator('[data-test-spline-flow]').first()

const PHONE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 1,
}
const DESKTOP = { viewport: { width: 1280, height: 800 } }

/** A drag with a finger or with the mouse. */
async function drag({ page, cdp }, a, b, { steps, hold, shift } = {}) {
  if (cdp) await touch(cdp, line(a, b, steps), hold)
  else await mouseDrag(page, a, b, { shift, steps })
}

async function checkPan(run) {
  const { page, moves, expect } = run
  const before = await viewportOf(page)
  const a = await emptyPoint(page)
  await drag(run, a, { x: a.x - 60, y: a.y - 40 }, { steps: moves })
  const after = await viewportOf(page)
  expect(
    after && before && (after.x !== before.x || after.y !== before.y),
    'a drag on the pane does not pan',
  )
}

async function checkPinch({ page, cdp, moves = 8, expect }) {
  const before = await viewportOf(page)
  const c = await emptyPoint(page, 60)
  if (cdp) {
    // Two fingers that move together: the zoom goes down (a zoom at its maximum can only).
    const frames = Array.from({ length: moves + 1 }, (_, i) => [
      { x: c.x - 50 + (i * 32) / moves, y: c.y },
      { x: c.x + 50 - (i * 32) / moves, y: c.y },
    ])
    await touch(cdp, frames)
  } else {
    await page.mouse.move(c.x, c.y)
    await page.mouse.wheel(0, 300)
    await page.waitForTimeout(200)
  }
  const after = await viewportOf(page)
  expect(after && before && after.zoom < before.zoom, 'a pinch (or the wheel) does not zoom')
}

async function checkDrag(run) {
  const { page, expect } = run
  // A node of the first flow (the multiplayer demo has two flows) that is in the view.
  const found = await firstInView(page, flowOf(page).locator('[data-test-spline-node]'))
  if (!found) {
    expect(false, 'no node is in the view for a drag')
    return
  }
  const id = await found.item.getAttribute('data-id')
  const before = await found.item.getAttribute('style')
  const a = found.point
  await drag(run, a, { x: a.x + 40, y: a.y + 30 })
  const after = await flowOf(page)
    .locator(`[data-test-spline-node][data-id="${id}"]`)
    .getAttribute('style')
  expect(after !== before, 'a drag of a node does not move it')
}

/** A tap (or a click) on the fit button of Controls, when the flow has one. */
async function fitView({ page, cdp }) {
  const fit = flowOf(page).locator('[data-test-spline-controls-fit-view]')
  if ((await fit.count()) === 0) return
  const at = await center(fit)
  if (cdp) await touch(cdp, [[at]])
  else await page.mouse.click(at.x, at.y)
  await page.waitForTimeout(200)
}

/** The centers of the handles of a type in the first flow, in the view. */
async function handlesInView(page, type) {
  const pane = await page.locator('[data-test-spline-pane]').first().boundingBox()
  const handles = flowOf(page).locator(`[data-test-spline-node] .spline-handle.${type}.connectable`)
  const centers = await Promise.all((await handles.all()).map(center))
  return centers.filter(
    p =>
      p.x > pane.x + 4 &&
      p.y > pane.y + 4 &&
      p.x < pane.x + pane.width - 4 &&
      p.y < pane.y + pane.height - 4,
  )
}

async function checkConnect(run) {
  const { page, expect } = run
  // Start from the whole flow: the pinch can leave few handles in the view.
  await fitView(run)
  const countEdges = () => page.locator('[data-test-spline-edge]').count()
  const edges = await countEdges()
  const from = (await handlesInView(page, 'source')).slice(0, 4)
  const to = (await handlesInView(page, 'target')).reverse()
  const pairs = from
    .flatMap(a => to.map(b => [a, b]))
    .filter(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y) >= 30)
  let connected = false
  // Try pairs until one connection is valid (the demos can refuse a pair).
  for (const [a, b] of pairs) {
    await drag(run, a, b, { steps: 10 })
    connected = (await countEdges()) > edges
    if (connected) break
  }
  expect(connected, 'a drag from a handle to a handle does not connect')
}

/** A box around one node: from an empty point above and left of it, to below and right of it. */
const boxCorners = page =>
  page.evaluate(() => {
    const empty = (x, y) =>
      document
        .elementFromPoint(x, y)
        ?.matches(
          '[data-test-spline-pane], .spline-viewport, .spline-edges, .spline-nodes, .spline-background, .spline-background *',
        )
    const pane = document.querySelector('[data-test-spline-pane]').getBoundingClientRect()
    const inside = p => p.x > pane.left && p.y > pane.top && p.x < pane.right && p.y < pane.bottom
    for (const node of document.querySelectorAll('[data-test-spline-node]')) {
      const box = node.getBoundingClientRect()
      const a = { x: box.left - 14, y: box.top - 14 }
      const b = { x: box.right + 14, y: box.bottom + 14 }
      if (inside(a) && inside(b) && empty(a.x, a.y)) return { a, b }
    }
    return null
  })

async function checkBox(run) {
  const { page, cdp, expect } = run
  const corners = await boxCorners(page)
  expect(corners, 'no node has empty space around it for a selection box')
  if (corners) await drag(run, corners.a, corners.b, { hold: 650, shift: true })
  const selected = await page.locator('[data-test-spline-node].selected').count()
  expect(
    selected > 0,
    `a selection box (${cdp ? 'long press' : 'Shift and a drag'}) selects no node`,
  )
}

const GESTURES = {
  pan: checkPan,
  pinch: checkPinch,
  drag: checkDrag,
  connect: checkConnect,
  box: checkBox,
}

/** Checks one gesture of a demo on a new page. Returns the failures. */
async function checkDemo(browser, url, { id, gesture, mode }) {
  const phone = mode === 'touch'
  const context = await browser.newContext(phone ? PHONE : DESKTOP)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`${url}demo/#/demo/${id}`)
  await page.waitForSelector('[data-test-spline-flow][data-state="ready"]', { timeout: 30_000 })
  await page.waitForTimeout(400)
  const cdp = phone ? await context.newCDPSession(page) : null
  const failures = []
  const expect = (ok, what) => {
    if (!ok) failures.push(`${id} ${mode}: ${what}`)
  }

  await GESTURES[gesture]({ page, cdp, moves: MOVES[id], expect })
  for (const error of errors) failures.push(`${id} ${mode}: page error: ${error}`)
  await context.close()
  return failures
}

async function main() {
  const { values } = parseArgs({ options: { shard: { type: 'string' } } })
  const runs = runsOf(values.shard)
  if (!existsSync(join(root, 'demo', 'index.html'))) {
    console.error('demo:touch: no docs/site/demo/index.html; run pnpm demo:build first')
    process.exit(1)
  }
  const server = await serve()
  const url = `http://127.0.0.1:${server.address().port}${BASE}`
  const browser = await chromium.launch()
  const failures = []
  try {
    for (const { id, gestures, mode } of runs) {
      // Each gesture on a new page: a gesture does not change the start of the next one.
      const found = []
      for (const gesture of gestures)
        found.push(...(await checkDemo(browser, url, { id, gesture, mode })))
      failures.push(...found)
      console.log(`${found.length ? 'FAIL' : 'pass'}  ${id} (${mode}: ${gestures.join(', ')})`)
    }
  } finally {
    await browser.close()
    server.close()
  }
  for (const failure of failures) console.error(`  ${failure}`)
  console.log(
    `demo:touch: ${runs.length - new Set(failures.map(f => f.split(':')[0])).size} of ${runs.length} runs pass`,
  )
  process.exit(failures.length ? 1 : 0)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
