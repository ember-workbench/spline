// Tests for the bench harness (WI-2; Lattice ADR 0008). They run bench/run.mjs against the
// self-test page in headless Chromium. Timing checks are loose, because node --test runs test
// files in parallel.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { after, describe, it } from 'node:test'

import { median, regressions } from './run.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE = pathToFileURL(join(HERE, 'fixtures/self-test.html')).href
const out = mkdtempSync(join(tmpdir(), 'spline-bench-'))
after(() => rmSync(out, { recursive: true, force: true }))

const bench = (...args) => {
  const dir = mkdtempSync(join(out, 'run-'))
  const run = spawnSync(process.execPath, [join(HERE, 'run.mjs'), '--out', dir, ...args], {
    encoding: 'utf8',
  })
  const files = readdirSync(dir)
  const result = files.length ? JSON.parse(readFileSync(join(dir, files[0]), 'utf8')) : undefined
  return { status: run.status, output: run.stdout + run.stderr, result }
}

describe('median', () => {
  it('takes the middle value of an odd list, and the mean of the two middle values', () => {
    assert.equal(median([5, 1, 3, 2, 4]), 3)
    assert.equal(median([4, 1, 3, 2]), 2.5)
  })
})

describe('regressions', () => {
  const base = { busy: { wallMs: 100, longTasks: 0, frames: 10, heapBytes: 1000 } }
  const at = (changes, name = 'busy') => ({ [name]: { ...base.busy, ...changes } })

  it('fails a lower-is-better metric that grows more than the threshold', () => {
    assert.deepEqual(regressions(at({ wallMs: 105 }), base, 0.1), [])
    const found = regressions(at({ wallMs: 115 }), base, 0.1)
    assert.equal(found.length, 1)
    assert.equal(found[0].scenario, 'busy')
    assert.equal(found[0].metric, 'wallMs')
  })

  it('fails a long task where the baseline had none', () => {
    assert.equal(regressions(at({ longTasks: 1 }), base, 0.1)[0]?.metric, 'longTasks')
  })

  it('does not gate frames, and skips scenarios that the baseline does not have', () => {
    assert.deepEqual(regressions(at({ frames: 1 }), base, 0.1), [])
    assert.deepEqual(regressions(at({ wallMs: 999 }, 'new'), base, 0.1), [])
  })
})

describe('bench/run.mjs on the self-test page', () => {
  it('runs each scenario 5 times and writes the medians', () => {
    const { status, output, result } = bench('--url', PAGE, '--throttle', '1')
    assert.equal(status, 0, output)
    assert.equal(result.runs, 5)
    assert.equal(result.throttle, 1)
    assert.deepEqual(Object.keys(result.scenarios).sort(), ['busy', 'frames', 'prepared'])
    const { busy, frames, prepared } = result.scenarios
    assert.ok(prepared.wallMs < 150, `prepare() ran before the measure (${prepared.wallMs} ms)`)
    assert.ok(busy.wallMs >= 60, `busy took ${busy.wallMs} ms`)
    assert.ok(busy.longTasks >= 1, 'the busy loop is a long task')
    assert.ok(frames.frames >= 10, `frames saw ${frames.frames} frames`)
    assert.ok(busy.heapBytes > 0)
  })

  it('gives ratios against a second URL', () => {
    const { status, output, result } = bench(
      '--url',
      `${PAGE}?scale=2`,
      '--compare',
      PAGE,
      '--throttle',
      '1',
    )
    assert.equal(status, 0, output)
    const ratio = result.ratios.busy.wallMs
    assert.ok(ratio > 1.4 && ratio < 3, `busy ratio ${ratio}`)
    assert.match(output, /busy/)
  })

  it('exits 1 when a metric regresses more than 10% against the baseline', () => {
    const baseline = join(out, 'baseline-small.json')
    writeFileSync(
      baseline,
      JSON.stringify({
        scenarios: {
          busy: { wallMs: 1, longTasks: 5, frames: 0, heapBytes: 1e12 },
          frames: { wallMs: 1e6, longTasks: 5, frames: 0, heapBytes: 1e12 },
        },
      }),
    )
    const { status, output } = bench('--url', PAGE, '--throttle', '1', '--baseline', baseline)
    assert.equal(status, 1, output)
    assert.match(output, /busy.*wallMs/)
    assert.doesNotMatch(output, /frames.*wallMs/)
  })

  it('compares ratios with the baseline when both have them', () => {
    const baseline = join(out, 'baseline-ratios.json')
    // The page against itself gives ratios near 1. So busy regresses against its ratio of 0, and
    // frames does not. The medians of the baseline would give the opposite.
    const big = { wallMs: 1e6, longTasks: 100, frames: 0, heapBytes: 1e12 }
    writeFileSync(
      baseline,
      JSON.stringify({
        ratios: { busy: { ...big, wallMs: 0 }, frames: big },
        scenarios: { busy: big, frames: { ...big, wallMs: 0 } },
      }),
    )
    const { status, output } = bench(
      '--url',
      PAGE,
      '--compare',
      PAGE,
      '--throttle',
      '1',
      '--baseline',
      baseline,
    )
    assert.equal(status, 1, output)
    assert.match(output, /REGRESSION busy wallMs/)
    assert.doesNotMatch(output, /REGRESSION frames/)
  })
})
