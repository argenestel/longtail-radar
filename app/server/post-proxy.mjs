import { vercelProxyHeaders } from './starter-proxy.mjs'

const MAX_BODY = 2048

/** Forwards a small JSON POST to the operator with the proxy headers that carry the client's IP bucket. */
export async function proxyPost(req, res, path, unavailable) {
  res.setHeader('cache-control', 'no-store')
  const proxyHeaders = vercelProxyHeaders(req)
  if (!proxyHeaders) return res.status(403).json({ error: 'forbidden' })
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST')
    return res.status(405).json({ error: 'method not allowed' })
  }
  // Browsers send Origin on POST (fetch and sendBeacon): refuse other sites spending this visitor's rate budget.
  const origin = req.headers.origin
  if (origin) {
    let host = ''
    try { host = new URL(origin).host } catch { /* Malformed origin. */ }
    if (host !== req.headers.host) return res.status(403).json({ error: 'forbidden' })
  }

  if (Number(req.headers['content-length']) > MAX_BODY) return res.status(413).json({ error: 'body too large' })
  let body
  try {
    // sendBeacon sends a string as text/plain. Vercel also parses application/json for us.
    const input = req.body
    body = typeof input === 'string' || Buffer.isBuffer(input) ? String(input) : JSON.stringify(input ?? null)
    const parsed = JSON.parse(body)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
  } catch {
    return res.status(400).json({ error: 'invalid body' })
  }
  if (Buffer.byteLength(body) > MAX_BODY) return res.status(413).json({ error: 'body too large' })

  const disconnected = new AbortController()
  const abort = () => disconnected.abort()
  res.once('close', abort)
  try {
    if (res.destroyed) return
    const url = new URL(path, process.env.SHROUD_API || 'https://shroud-api.tail1be00b.ts.net')
    const result = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...proxyHeaders,
      },
      body,
      redirect: 'error',
      signal: AbortSignal.any([disconnected.signal, AbortSignal.timeout(10_000)]),
    })
    if (result.status === 204) return res.status(204).end()
    const retryAfter = result.headers.get('retry-after')
    if (retryAfter) res.setHeader('retry-after', retryAfter)
    const text = await result.text()
    let reply
    try { reply = JSON.parse(text) } catch { reply = { error: result.ok ? 'invalid reply' : unavailable } }
    return res.status(result.ok || result.status < 500 ? result.status : 503).json(reply)
  } catch {
    if (!res.destroyed) return res.status(503).json({ error: unavailable })
  } finally {
    res.off('close', abort)
  }
}
