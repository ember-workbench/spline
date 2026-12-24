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

/** @param {unknown} value @param {number} max @returns {value is string} */
const isText = (value, max) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max

/**
 * @typedef {{ nodes: Set<string>, edges: number }} FlowLineState
 * @typedef {{ op: 'add', path: string, value: Record<string, string> }} FlowOp
 * @typedef {{ ok: true, op: FlowOp } | { ok: false, reason: string } | { ok: null }} FlowLine
 */

/** @param {string} reason @returns {FlowLine} */
const skipped = reason => ({ ok: false, reason })

/** @param {unknown} value @returns {value is string} */
const isNodeId = value => typeof value === 'string' && ID.test(value)

/** @param {unknown} value @returns {value is string} */
const isKind = value => typeof value === 'string' && KINDS.includes(value)

/** @param {unknown} value @param {FlowLineState} state @returns {value is string} */
const isKnownNode = (value, state) => typeof value === 'string' && state.nodes.has(value)

/** @param {Record<string, unknown>} item @param {FlowLineState} state @returns {FlowLine} */
function nodeLine(item, state) {
  if (state.nodes.size >= MAX_NODES) return skipped('Too many nodes.')
  const { id, label, kind } = item
  if (!isNodeId(id)) return skipped('The id of the node is not valid.')
  if (state.nodes.has(id)) return skipped('The id of the node is not unique.')
  if (!isText(label, 40)) return skipped('The label is empty or too long.')
  if (!isKind(kind)) return skipped('The kind of the node is not known.')
  state.nodes.add(id)
  return { ok: true, op: { op: 'add', path: NODES, value: { id, label: label.trim(), kind } } }
}

/** @param {Record<string, unknown>} item @param {FlowLineState} state @returns {FlowLine} */
function edgeLine(item, state) {
  if (state.edges >= MAX_EDGES) return skipped('Too many edges.')
  const { source, target, label } = item
  if (!isKnownNode(source, state) || !isKnownNode(target, state))
    return skipped('The edge names an unknown node.')
  if (source === target) return skipped('The edge goes back to its node.')
  state.edges++
  /** @type {Record<string, string>} */
  const value = { id: `${source}-${target}`, source, target }
  if (isText(label, 24)) value.label = label.trim()
  return { ok: true, op: { op: 'add', path: EDGES, value } }
}

/** The JSON value of a text, or `undefined` when the text is not JSON. @param {string} text */
function parseJson(text) {
  try {
    return /** @type {unknown} */ (JSON.parse(text))
  } catch {
    return undefined
  }
}

/** @param {unknown} patch @param {FlowLineState} state @returns {FlowLine} */
function patchLine(patch, state) {
  if (!isObject(patch) || patch.op !== 'add') return skipped('Only "add" is allowed.')
  if (!isObject(patch.value)) return skipped('The value is not an object.')
  if (patch.path === NODES) return nodeLine(patch.value, state)
  if (patch.path === EDGES) return edgeLine(patch.value, state)
  return skipped('The path is not known.')
}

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
  const patch = parseJson(text)
  return patch === undefined ? skipped('The line is not JSON.') : patchLine(patch, state)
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
 * The lines of a text that comes in chunks. The last line can have no line end; the text after
 * the last line end counts only when it is not blank.
 *
 * @param {AsyncIterable<string>} chunks
 */
async function* linesOf(chunks) {
  let buffer = ''
  for await (const chunk of chunks) {
    buffer += chunk
    let end
    while ((end = buffer.indexOf('\n')) >= 0) {
      yield buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
    }
  }
  if (buffer.trim() !== '') yield buffer
}

/**
 * The parts of the UI message stream for the text of the model.
 *
 * @param {AsyncIterable<string>} chunks
 */
async function* partsOf(chunks) {
  /** @type {FlowLineState} */
  const state = { nodes: new Set(), edges: 0 }
  let line = 0
  for await (const text of linesOf(chunks)) {
    line++
    const result = parseFlowLine(text, state)
    if (result.ok === true) yield { type: 'data-spec', id: 'flow', data: result.op }
    else if (result.ok === false)
      yield { type: 'data-skipped', data: { line, reason: result.reason } }
  }
}

/**
 * The body of a good answer: the parts of the model as Server-Sent Events. When the page goes
 * away, the stream stops the model.
 *
 * @param {ModelClient} model
 * @param {string} prompt
 * @param {(error: unknown) => void} onError
 */
function flowStream(model, prompt, onError) {
  const encoder = new TextEncoder()
  const abort = new AbortController()
  return new ReadableStream({
    async start(controller) {
      /** @param {unknown} part */
      const send = part => controller.enqueue(encoder.encode(sse(part)))
      send({ type: 'start' })
      try {
        for await (const part of partsOf(model.stream(prompt, abort.signal))) send(part)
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
}

/** @param {string} origin */
const corsHeaders = origin => ({
  'access-control-allow-origin': origin,
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
  vary: 'origin',
})

/**
 * The answer to a request that is not a `POST`, or `null` for a `POST`.
 *
 * @param {string} method
 * @param {Record<string, string>} cors
 */
function answerMethod(method, cors) {
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (method === 'POST') return null
  return new Response('Use POST.', { status: 405, headers: { ...cors, allow: 'POST, OPTIONS' } })
}

/** The trimmed prompt of a request, or '' when the body has none. @param {Request} request */
async function promptOf(request) {
  /** @type {unknown} */
  let body
  try {
    body = await request.json()
  } catch {
    return ''
  }
  return isObject(body) && typeof body.prompt === 'string' ? body.prompt.trim() : ''
}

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

  /** @param {Request} request @param {Record<string, string>} cors */
  const answerPrompt = async (request, cors) => {
    const prompt = await promptOf(request)
    if (prompt === '' || prompt.length > maxPrompt)
      return new Response(`Send { "prompt": "..." } with 1 to ${maxPrompt} characters.`, {
        status: 400,
        headers: cors,
      })
    return new Response(flowStream(options.model, prompt, onError), {
      status: 200,
      headers: {
        ...cors,
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        'x-vercel-ai-ui-message-stream': 'v1',
      },
    })
  }

  return async request => {
    const origin = request.headers.get('origin') ?? ''
    if (!allowed.has(origin)) return new Response('Origin not allowed.', { status: 403 })
    const cors = corsHeaders(origin)
    const answer = answerMethod(request.method, cors)
    if (answer) return answer
    const wait = limiter.take(clientAddress(request))
    if (wait > 0)
      return new Response('Too many requests.', {
        status: 429,
        headers: { ...cors, 'retry-after': String(wait) },
      })
    return answerPrompt(request, cors)
  }
}

/** The origins of `SPLINE_ALLOWED_ORIGINS`: a comma-separated list. @param {string | undefined} value */
export function parseOrigins(value) {
  return (value ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
}
