// The two sources of the flow spec: the model proxy (a UI message stream of the AI SDK, which
// `aiSdkEvents` reads), and a recorded stream (the chunks of a recording, which `replayChunks`
// plays and `createSpecStream` cuts into patches). Each source gives patches. A line that is not
// a patch is counted, not dropped silently.
import { createSpecStream, replayChunks, type PatchOp } from '@ember-marquetry/core'
import { aiSdkEvents } from '@ember-marquetry/ai-sdk'
import { parseSse, readText } from '@ember-marquetry/sse'
import { withTimeout } from '../backend.ts'
import type { Recording } from './model.ts'

/** An item of a source: a patch, or a line that the source did not convert. */
export type SourceItem = { type: 'patch'; op: PatchOp } | { type: 'skipped'; reason: string }

/** The patches of a recording, at its recorded times. `speed` 0 plays with no wait. */
export async function* recordedPatches(
  recording: Recording,
  speed: number,
  signal: AbortSignal,
): AsyncGenerator<SourceItem> {
  const stream = createSpecStream({ mixed: true })
  const items = (events: ReturnType<typeof stream.push>): SourceItem[] =>
    events.flatMap((event): SourceItem[] => {
      if (event.type === 'patch') return [{ type: 'patch', op: event.op }]
      if (event.type === 'error') return [{ type: 'skipped', reason: event.message }]
      return event.text.trim() === '' ? [] : [{ type: 'skipped', reason: 'A line of text.' }]
    })
  for await (const chunk of replayChunks(recording.chunks, { speed })(signal)) {
    yield* items(stream.push(chunk))
  }
  yield* items(stream.end())
}

type LiveEvent = ReturnType<typeof aiSdkEvents> extends AsyncIterator<infer Event> ? Event : never

/** The item of an event of the model, or null for an event with no patch. An error throws. */
function itemOf(event: LiveEvent): SourceItem | null {
  if (event.type === 'error') throw new Error(event.message)
  if (event.type === 'spec') return { type: 'patch', op: event.op }
  if (event.type !== 'data' || event.name === 'spec') return null
  const { reason } = (event.data ?? {}) as { reason?: unknown }
  return { type: 'skipped', reason: typeof reason === 'string' ? reason : event.name }
}

export interface LiveOptions {
  /** The time for the first answer of the proxy, in milliseconds. */
  timeout: number
  /** The longest time between two parts of the stream, in milliseconds. Default 20 000. */
  idleTimeout?: number
}

/**
 * The patches of the model proxy at `url`. It rejects when the proxy does not answer in
 * `timeout` ms, when it answers with an error, or when the stream stops for `idleTimeout` ms.
 */
export async function* livePatches(
  url: string,
  prompt: string,
  signal: AbortSignal,
  options: LiveOptions,
): AsyncGenerator<SourceItem> {
  const response = await withTimeout(
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt }),
      signal,
    }),
    options.timeout,
    'model proxy',
  )
  if (!response.ok || !response.body)
    throw new Error(`The model proxy answered ${response.status}.`)
  const events = aiSdkEvents(parseSse(readText(response.body)), { specPart: 'spec' })
  const idle = options.idleTimeout ?? 20_000
  for (;;) {
    const next = await withTimeout(events.next(), idle, 'model stream')
    if (next.done) return
    const item = itemOf(next.value)
    if (item) yield item
  }
}
