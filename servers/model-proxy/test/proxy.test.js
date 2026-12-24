// The model proxy with a fake model client. No test calls a model or the network.
//
//   node --test servers/model-proxy/test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFlowHandler, parseFlowLine } from '../src/proxy.js'

const ORIGIN = 'https://joegaudet.com'

/** A fake model: it gives the chunks of `text`, `size` characters each. */
function fakeModel(text, size = 7) {
  const calls = []
  return {
    calls,
    async *stream(prompt) {
      calls.push(prompt)
      for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size)
    },
  }
}

const post = (body, headers = {}) =>
  new Request('https://proxy.example/api/flow', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  })

/** The JSON parts of a Server-Sent Events body, and the `[DONE]` marker as a string. */
async function partsOf(response) {
  const text = await response.text()
  return text
    .split('\n\n')
    .filter(block => block.startsWith('data: '))
    .map(block => block.slice('data: '.length))
    .map(data => (data === '[DONE]' ? data : JSON.parse(data)))
}

const node = (id, label, kind = 'action') =>
  JSON.stringify({ op: 'add', path: '/state/nodes/-', value: { id, label, kind } })
const edge = (source, target) =>
  JSON.stringify({ op: 'add', path: '/state/edges/-', value: { source, target } })

test('streams each line of the model as a data-spec part of the AI SDK stream', async () => {
  const model = fakeModel(
    [node('start', 'New order', 'trigger'), node('pay', 'Charge card'), edge('start', 'pay')].join(
      '\n',
    ),
  )
  const handler = createFlowHandler({ model, allowedOrigins: [ORIGIN] })
  const response = await handler(post({ prompt: 'An order flow' }))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/event-stream')
  assert.equal(response.headers.get('x-vercel-ai-ui-message-stream'), 'v1')
  assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN)
  const parts = await partsOf(response)
  assert.equal(parts[0].type, 'start')
  assert.deepEqual(
    parts.filter(part => part.type === 'data-spec').map(part => part.data),
    [
      {
        op: 'add',
        path: '/state/nodes/-',
        value: { id: 'start', label: 'New order', kind: 'trigger' },
      },
      {
        op: 'add',
        path: '/state/nodes/-',
        value: { id: 'pay', label: 'Charge card', kind: 'action' },
      },
      {
        op: 'add',
        path: '/state/edges/-',
        value: { id: 'start-pay', source: 'start', target: 'pay' },
      },
    ],
  )
  assert.deepEqual(parts.slice(-2), [{ type: 'finish' }, '[DONE]'])
  assert.deepEqual(model.calls, ['An order flow'])
})

test('reports a line that it does not send, and continues', async () => {
  const model = fakeModel(
    [
      'Here is the flow:',
      node('a', 'A'),
      '{"op":"remove","path":"/state/nodes/0"}',
      edge('a', 'zz'),
      node('b', 'B'),
    ].join('\n'),
  )
  const handler = createFlowHandler({ model, allowedOrigins: [ORIGIN] })
  const parts = await partsOf(await handler(post({ prompt: 'x' })))
  assert.deepEqual(
    parts.filter(part => part.type === 'data-spec').map(part => part.data.value.id),
    ['a', 'b'],
  )
  assert.deepEqual(
    parts.filter(part => part.type === 'data-skipped').map(part => part.data.line),
    [1, 3, 4],
  )
})

test('refuses an origin that is not in the list', async () => {
  const handler = createFlowHandler({ model: fakeModel(''), allowedOrigins: [ORIGIN] })
  const response = await handler(post({ prompt: 'x' }, { origin: 'https://evil.example' }))
  assert.equal(response.status, 403)
})

test('answers the preflight of an allowed origin', async () => {
  const handler = createFlowHandler({ model: fakeModel(''), allowedOrigins: [ORIGIN] })
  const response = await handler(
    new Request('https://proxy.example/api/flow', {
      method: 'OPTIONS',
      headers: { origin: ORIGIN },
    }),
  )
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('access-control-allow-methods'), 'POST, OPTIONS')
})

test('refuses a prompt that is empty or too long', async () => {
  const handler = createFlowHandler({ model: fakeModel(''), allowedOrigins: [ORIGIN] })
  assert.equal((await handler(post({ prompt: '  ' }))).status, 400)
  assert.equal((await handler(post({ prompt: 'x'.repeat(501) }))).status, 400)
  assert.equal((await handler(post({ other: 1 }))).status, 400)
})

test('limits the requests of one address in a window', async () => {
  let now = 0
  const handler = createFlowHandler({
    model: fakeModel(node('a', 'A')),
    allowedOrigins: [ORIGIN],
    rateLimit: { limit: 2, windowMs: 60_000 },
    now: () => now,
  })
  const from = { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }
  assert.equal((await handler(post({ prompt: 'a' }, from))).status, 200)
  assert.equal((await handler(post({ prompt: 'b' }, from))).status, 200)
  const limited = await handler(post({ prompt: 'c' }, from))
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '60')
  assert.equal(
    (await handler(post({ prompt: 'd' }, { 'x-forwarded-for': '198.51.100.2' }))).status,
    200,
  )
  now = 60_001
  assert.equal((await handler(post({ prompt: 'e' }, from))).status, 200)
})

test('sends an error part when the model fails', async () => {
  const model = {
    async *stream() {
      yield node('a', 'A') + '\n'
      throw new Error('overloaded')
    },
  }
  const handler = createFlowHandler({ model, allowedOrigins: [ORIGIN], onError: () => {} })
  const parts = await partsOf(await handler(post({ prompt: 'x' })))
  assert.deepEqual(parts.slice(-2), [
    { type: 'error', errorText: 'The model did not answer.' },
    '[DONE]',
  ])
})

test('does not report a page that goes away as an error of the model', async () => {
  const errors = []
  let stopped
  const done = new Promise(resolve => (stopped = resolve))
  const model = {
    async *stream(_prompt, signal) {
      try {
        yield node('a', 'A') + '\n'
        await new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('aborted'))),
        )
      } finally {
        stopped()
      }
    },
  }
  const handler = createFlowHandler({
    model,
    allowedOrigins: [ORIGIN],
    onError: error => errors.push(error),
  })
  const response = await handler(post({ prompt: 'x' }))
  await response.body.cancel()
  await done
  await new Promise(resolve => setTimeout(resolve))
  assert.deepEqual(errors, [])
})

test('parseFlowLine keeps only the known fields, and checks the limits', () => {
  const state = { nodes: new Set(), edges: 0 }
  assert.deepEqual(parseFlowLine(node('a', 'A', 'ai'), state), {
    ok: true,
    op: { op: 'add', path: '/state/nodes/-', value: { id: 'a', label: 'A', kind: 'ai' } },
  })
  assert.equal(parseFlowLine(node('a', 'Again'), state).ok, false)
  assert.equal(parseFlowLine(node('Bad Id', 'B'), state).ok, false)
  assert.equal(parseFlowLine(node('c', 'C', 'robot'), state).ok, false)
  assert.equal(parseFlowLine(node('d', 'x'.repeat(41)), state).ok, false)
  assert.equal(parseFlowLine('```', state).ok, null)
  assert.equal(parseFlowLine('', state).ok, null)
  for (let i = 0; i < 15; i++) parseFlowLine(node(`n${i}`, 'N'), state)
  assert.equal(parseFlowLine(node('extra', 'E'), state).ok, false)
})
