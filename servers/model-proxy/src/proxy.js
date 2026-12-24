// @ts-check
// The model proxy of the Marquetry demo (WI-22, ADR-0003). It takes a prompt, asks the model for
// a flow spec, and streams the spec back as a UI message stream of the Vercel AI SDK
// (Server-Sent Events). The browser reads it with `aiSdkEvents` of @ember-marquetry/ai-sdk.
//
// The model writes one JSON patch (RFC 6902) on each line. The proxy checks each line. It sends a
// good line as a `data-spec` part, and it reports each other line as a `data-skipped` part, so no
// line goes away silently. The key of the model stays on the server.
//
// Plain ESM JavaScript with JSDoc types: Node runs it with no build, and Vercel bundles it.

/**
 * @typedef {object} ModelClient
 * @property {(prompt: string, signal: AbortSignal) => AsyncIterable<string>} stream
 *   The text of the answer of the model, in chunks.
 */

/**
 * @typedef {object} ProxyOptions
 * @property {ModelClient} model
 * @property {readonly string[]} allowedOrigins The origins of the pages that can call the proxy.
 * @property {{ limit: number, windowMs: number }} [rateLimit] Default 10 requests a minute for
 *   each address.
 * @property {() => number} [now] The clock of the rate limit. Default `Date.now`.
 * @property {number} [maxPromptLength] Default 500 characters.
 * @property {(error: unknown) => void} [onError] Gets each error of the model. Default
 *   `console.error`.
 */

/** The kinds of a node. The demo has a color and an icon for each one. */
export const KINDS = ['trigger', 'action', 'decision', 'ai', 'output']
export const MAX_NODES = 16
export const MAX_EDGES = 24

const ID = /^[a-z][a-z0-9-]{0,31}$/
const NODES = '/state/nodes/-'
const EDGES = '/state/edges/-'

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value)

/** @param {unknown} value @param {number} max */
const isText = (value, max) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max

/**
 * @typedef {{ nodes: Set<string>, edges: number }} FlowLineState
 * @typedef {{ op: 'add', path: string, value: Record<string, string> }} FlowOp
 * @typedef {{ ok: true, op: FlowOp } | { ok: false, reason: string } | { ok: null }} FlowLine
 */

/**
 * Checks one line of the model. A good line gives a patch with only the known fields. An empty
 * line or a code fence gives `ok: null` (nothing to send, nothing to report).
 *
 * @param {string} line
 * @param {FlowLineState} state The ids of the nodes so far, and the count of the edges.
 * @returns {FlowLine}
 */
export function parseFlowLine(line, state) {
  const text = line.trim()
  if (text === '' || text.startsWith('```')) return { ok: null }
  /** @type {unknown} */
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'The line is not JSON.' }
  }
  if (!isObject(value) || value.op !== 'add') return { ok: false, reason: 'Only "add" is allowed.' }
  const item = value.value
  if (!isObject(item)) return { ok: false, reason: 'The value is not an object.' }
  if (value.path === NODES) {
    if (state.nodes.size >= MAX_NODES) return { ok: false, reason: 'Too many nodes.' }
    if (typeof item.id !== 'string' || !ID.test(item.id))
      return { ok: false, reason: 'The id of the node is not valid.' }
    if (state.nodes.has(item.id)) return { ok: false, reason: 'The id of the node is not unique.' }
    if (!isText(item.label, 40) || typeof item.label !== 'string')
      return { ok: false, reason: 'The label is empty or too long.' }
    if (typeof item.kind !== 'string' || !KINDS.includes(item.kind))
      return { ok: false, reason: 'The kind of the node is not known.' }
    state.nodes.add(item.id)
    return {
      ok: true,
      op: {
        op: 'add',
        path: NODES,
        value: { id: item.id, label: item.label.trim(), kind: item.kind },
      },
    }
  }
  if (value.path === EDGES) {
    if (state.edges >= MAX_EDGES) return { ok: false, reason: 'Too many edges.' }
    const { source, target } = item
    if (
      typeof source !== 'string' ||
      typeof target !== 'string' ||
      !state.nodes.has(source) ||
      !state.nodes.has(target)
    )
      return { ok: false, reason: 'The edge names an unknown node.' }
    if (source === target) return { ok: false, reason: 'The edge goes back to its node.' }
    state.edges++
    /** @type {Record<string, string>} */
    const out = { id: `${source}-${target}`, source, target }
    if (isText(item.label, 24) && typeof item.label === 'string') out.label = item.label.trim()
    return { ok: true, op: { op: 'add', path: EDGES, value: out } }
  }
  return { ok: false, reason: 'The path is not known.' }
}

/**
 * A fixed-window rate limit for each key. It is in the memory of one instance.
 *
 * @param {number} limit
 * @param {number} windowMs
 * @param {() => number} now
 */
function rateLimiter(limit, windowMs, now) {
  /** @type {Map<string, { start: number, count: number }>} */
  const windows = new Map()
  return {
    /** The seconds to wait, or 0 when the request can go. @param {string} key */
    take(key) {
      const time = now()
      let entry = windows.get(key)
      if (!entry || time - entry.start > windowMs) {
        if (windows.size > 10_000) windows.clear()
        entry = { start: time, count: 0 }
        windows.set(key, entry)
      }
      if (entry.count >= limit)
        return Math.max(1, Math.ceil((entry.start + windowMs - time) / 1000))
      entry.count++
      return 0
    },
  }
}

/** @param {Request} request */
function clientAddress(request) {
  const forwarded = request.headers.get('x-forwarded-for')
  return forwarded?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown'
}

/** @param {unknown} part */
const sse = part => `data: ${typeof part === 'string' ? part : JSON.stringify(part)}\n\n`

/**
 * Makes the handler of `POST /api/flow`: a Web `Request` in, a streamed `Response` out.
 *
 * @param {ProxyOptions} options
 * @returns {(request: Request) => Promise<Response>}
 */
export function createFlowHandler(options) {
  const allowed = new Set(options.allowedOrigins)
  const limit = options.rateLimit ?? { limit: 10, windowMs: 60_000 }
  const limiter = rateLimiter(limit.limit, limit.windowMs, options.now ?? Date.now)
  const maxPrompt = options.maxPromptLength ?? 500
  const onError = options.onError ?? (error => globalThis.console.error('model-proxy:', error))

  return async request => {
    const origin = request.headers.get('origin') ?? ''
    if (!allowed.has(origin)) return new Response('Origin not allowed.', { status: 403 })
    const cors = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '600',
      vary: 'origin',
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (request.method !== 'POST')
      return new Response('Use POST.', {
        status: 405,
        headers: { ...cors, allow: 'POST, OPTIONS' },
      })

    const wait = limiter.take(clientAddress(request))
    if (wait > 0)
      return new Response('Too many requests.', {
        status: 429,
        headers: { ...cors, 'retry-after': String(wait) },
      })

    /** @type {unknown} */
    let body
    try {
      body = await request.json()
    } catch {
      body = null
    }
    const prompt = isObject(body) && typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (prompt === '' || prompt.length > maxPrompt)
      return new Response(`Send { "prompt": "..." } with 1 to ${maxPrompt} characters.`, {
        status: 400,
        headers: cors,
      })

    const encoder = new TextEncoder()
    const abort = new AbortController()
    const stream = new ReadableStream({
      async start(controller) {
        /** @param {unknown} part */
        const send = part => controller.enqueue(encoder.encode(sse(part)))
        /** @type {FlowLineState} */
        const state = { nodes: new Set(), edges: 0 }
        let buffer = ''
        let lineNumber = 0
        /** @param {string} text */
        const line = text => {
          lineNumber++
          const result = parseFlowLine(text, state)
          if (result.ok === true) send({ type: 'data-spec', id: 'flow', data: result.op })
          else if (result.ok === false)
            send({ type: 'data-skipped', data: { line: lineNumber, reason: result.reason } })
        }
        send({ type: 'start' })
        try {
          for await (const chunk of options.model.stream(prompt, abort.signal)) {
            buffer += chunk
            let end
            while ((end = buffer.indexOf('\n')) >= 0) {
              line(buffer.slice(0, end))
              buffer = buffer.slice(end + 1)
            }
          }
          if (buffer.trim() !== '') line(buffer)
          send({ type: 'finish' })
        } catch (error) {
          // The page went away: the stream is closed, and the model did not fail.
          if (abort.signal.aborted) return
          onError(error)
          send({ type: 'error', errorText: 'The model did not answer.' })
        }
        send('[DONE]')
        controller.close()
      },
      cancel() {
        abort.abort()
      },
    })
    return new Response(stream, {
      status: 200,
      headers: {
        ...cors,
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        'x-vercel-ai-ui-message-stream': 'v1',
      },
    })
  }
}

/** The origins of `SPLINE_ALLOWED_ORIGINS`: a comma-separated list. @param {string | undefined} value */
export function parseOrigins(value) {
  return (value ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
}
