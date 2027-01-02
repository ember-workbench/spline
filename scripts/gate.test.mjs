import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CHECKS, runsOf } from '../test-app/touch/check.mjs'
import { PARTS, readShard, SHARDS, STEPS, stepsFrom, stepsOf } from './gate.mjs'

const CI = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
/** The jobs of ci.yml, as the text of each one. */
const JOBS = CI.slice(CI.indexOf('\njobs:\n') + 7).split(/^ {2}(?=[a-z-]+:$)/m)

test('the gate runs each check of CI, format first and the touch check of the demos last', () => {
  assert.deepEqual(
    STEPS.map(([name]) => name),
    ['format', 'build', 'lint', 'typecheck', 'unit', 'ember', 'guide', 'site', 'touch'],
  )
})

test('the site step builds what pages.yml builds, so a PR proves the docs site', () => {
  const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts
  const pages = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8')
  assert.match(pages, /build: pnpm build:pages/)
  const site = scripts['site:gate']
  for (const command of ['pnpm guide:build', 'pnpm site:build', 'pnpm site:check']) {
    assert.ok(scripts['build:pages'].split(' && ').includes(command), `build:pages runs ${command}`)
    assert.ok(site?.includes(command), `site:gate runs ${command}`)
  }
})

test('each step is a script of the root package.json', () => {
  const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts
  for (const [, command] of STEPS) assert.ok(scripts[command.replace('pnpm ', '')], command)
})

test('CI runs the gate and no other check', () => {
  const runs = [...CI.matchAll(/^\s+(?:- )?run: (.+)$/gm)].map(match => match[1])
  assert.deepEqual(
    runs.filter(run => /^pnpm (?!install|gate)/.test(run)),
    [],
    'CI runs a pnpm check that the gate does not run',
  )
})

test('stepsFrom starts at a step, and refuses a step that does not exist', () => {
  assert.deepEqual(
    stepsFrom('guide').map(([name]) => name),
    ['guide', 'site', 'touch'],
  )
  assert.throws(() => stepsFrom('nope'), /no step nope/)
})

test('each step of the gate is in one part, so CI leaves no check out', () => {
  assert.deepEqual(Object.values(PARTS).flat().sort(), STEPS.map(([name]) => name).sort())
})

test('ci.yml runs each part of the gate, and each shard of a part, one time', () => {
  const plain = [...CI.matchAll(/^\s+- run: pnpm gate --part ([a-z]+)$/gm)].map(m => m[1])
  const sharded = JOBS.flatMap(job => {
    const part = /^\s+- run: pnpm gate --part ([a-z]+) --shard \$\{\{ matrix\.shard \}\}$/m.exec(
      job,
    )
    if (!part) return []
    return /^\s+shard: \[(.*)\]$/m
      .exec(job)[1]
      .split(', ')
      .map(shard => `${part[1]} ${shard}`)
  })
  const wanted = Object.keys(PARTS).flatMap(part =>
    SHARDS[part]
      ? Array.from({ length: SHARDS[part] }, (_, i) => `${part} ${i + 1}/${SHARDS[part]}`)
      : [part],
  )
  assert.deepEqual([...plain, ...sharded].sort(), wanted.sort())
})

test('the job gate needs each job that runs a part, and runs after a failure', () => {
  const names = JOBS.filter(job => job.includes('pnpm gate --part')).map(job => job.split(':')[0])
  const gate = JOBS.find(job => job.startsWith('gate:'))
  assert.match(gate, /^ {4}name: gate$/m)
  assert.deepEqual(/needs: \[(.*)\]/.exec(gate)[1].split(', ').sort(), names.sort())
  assert.match(gate, /^ {4}if: always\(\) && github\.event\.pull_request\.draft != true$/m)
  assert.ok(gate.includes(`length == ${names.length} and all(.[]; .result == "success")`))
})

test('a shard goes into the command of its step, and a part with no shards refuses one', () => {
  assert.deepEqual(stepsOf('touch', '2/2'), [['touch', 'pnpm demo:touch --shard 2/2']])
  assert.deepEqual(stepsOf('site'), [['site', 'pnpm site:gate']])
  assert.throws(() => stepsOf('site', '1/2'), /site has no shards/)
  assert.throws(() => stepsOf('nope'), /no part nope/)
  for (const bad of ['0/2', '3/2', '2', undefined])
    assert.throws(() => readShard(bad), /--shard must be/)
})

test('the shards of the touch check run each demo with a finger and with the mouse, one time', () => {
  const all = Object.keys(CHECKS).flatMap(id => [`${id} touch`, `${id} mouse`])
  const names = runs => runs.map(({ id, mode }) => `${id} ${mode}`)
  const shards = Array.from({ length: SHARDS.touch }, (_, i) =>
    names(runsOf(`${i + 1}/${SHARDS.touch}`)),
  )
  assert.deepEqual(names(runsOf()), all)
  assert.deepEqual(shards.flat().sort(), [...all].sort())
  for (const shard of shards) assert.ok(shard.length > 0)
})
