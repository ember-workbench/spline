#!/usr/bin/env node
// `pnpm gate`: every check that CI runs. CI (ci.yml) runs the same steps with this script, in parts
// (`PARTS`): one job for each part, and one job for each shard of a part in `SHARDS`.
//
//   volta run --node 24.11.1 pnpm gate      # all the steps
//   pnpm gate --from lint                   # from one step to the end
//   pnpm gate --part site                   # the steps of one part, as a job of CI
//   pnpm gate --part touch --shard 1/2      # one shard of a part
//
// Each step must pass. The script stops at the first step that fails and prints a summary.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

export const STEPS = [
  ['format', 'pnpm format:check'],
  ['build', 'pnpm build'],
  ['lint', 'pnpm lint'],
  ['typecheck', 'pnpm typecheck'],
  ['unit', 'pnpm test'],
  ['ember', 'pnpm test:ember'],
  ['guide', 'pnpm test:guide'],
  // The guide, the demo and the stories, as pages.yml builds them, and the check of the links.
  ['site', 'pnpm site:gate'],
  // Each gesture of each demo of the site step, with a finger and with the mouse.
  ['touch', 'pnpm demo:touch'],
]

/**
 * The parts of the gate in CI. Each step is in one part: the union of the parts is the whole gate
 * (gate.test.mjs checks it, and that ci.yml runs each part and each shard).
 */
export const PARTS = Object.freeze({
  checks: ['format', 'build', 'lint', 'typecheck', 'unit'],
  browser: ['ember', 'guide'],
  site: ['site'],
  touch: ['touch'],
})

/** The parts that CI splits, and the count of their shards. */
export const SHARDS = Object.freeze({ touch: 2 })

/**
 * What a part needs from a step of another part: each job starts from a clean checkout. It is not
 * a check, so it is not a step.
 */
export const PREPARE = Object.freeze({
  browser: 'pnpm build',
  site: 'pnpm build',
  touch: 'pnpm build && pnpm demo:build',
})

/** `1/2` as [1, 2]. */
export function readShard(text) {
  const [, index, count] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text ?? '')?.map(Number) ?? []
  if (!index || index > count) throw new Error(`--shard must be <n>/<count>, not ${text}`)
  return [index, count]
}

/** The steps of a part, with the shard in the command of a part that CI splits. */
export function stepsOf(part, shard) {
  if (!Object.hasOwn(PARTS, part))
    throw new Error(`gate: no part ${part}; the parts are ${Object.keys(PARTS).join(', ')}`)
  const steps = STEPS.filter(([name]) => PARTS[part].includes(name))
  if (shard === undefined) return steps
  if (!Object.hasOwn(SHARDS, part)) throw new Error(`gate: the part ${part} has no shards`)
  readShard(shard)
  return steps.map(([name, command]) => [name, `${command} --shard ${shard}`])
}

/** The steps from the step `from` to the end. All the steps without it. */
export function stepsFrom(from) {
  if (from === undefined) return STEPS
  const index = STEPS.findIndex(([name]) => name === from)
  if (index === -1)
    throw new Error(`gate: no step ${from}; the steps are ${STEPS.map(([n]) => n).join(', ')}`)
  return STEPS.slice(index)
}

/** ESLint and the Ember builds need Node 24 (AGENTS.md). */
export const NODE_MAJOR = 24

function main() {
  const major = Number(process.versions.node.split('.')[0])
  if (major < NODE_MAJOR) {
    console.error(
      `gate: Node ${process.versions.node}; use Node ${NODE_MAJOR}: volta run --node 24.11.1 pnpm gate`,
    )
    process.exit(1)
  }
  const { values } = parseArgs({
    options: { from: { type: 'string' }, part: { type: 'string' }, shard: { type: 'string' } },
  })
  if (values.part === undefined && values.shard !== undefined)
    throw new Error('gate: --shard needs --part')
  if (values.part !== undefined && values.from !== undefined)
    throw new Error('gate: give --part or --from, not the two')
  const steps =
    values.part === undefined ? [...stepsFrom(values.from)] : stepsOf(values.part, values.shard)
  const prepare = PREPARE[values.part]
  if (prepare) steps.unshift(['prepare', prepare])
  const results = []
  for (const [name, command] of steps) {
    console.log(`\n== gate: ${name} (${command})`)
    const started = Date.now()
    const { status } = spawnSync(command, { shell: true, stdio: 'inherit' })
    results.push({ name, ok: status === 0, seconds: Math.round((Date.now() - started) / 1000) })
    if (status !== 0) break
  }
  console.log('\n== gate summary')
  for (const { name, ok, seconds } of results)
    console.log(`${ok ? 'pass' : 'FAIL'}  ${name} (${seconds}s)`)
  const failed = results.some(result => !result.ok)
  if (!failed) console.log('gate: all steps pass')
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
