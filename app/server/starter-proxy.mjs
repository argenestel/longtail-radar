import { isIP } from 'node:net'

export function vercelProxyHeaders(req) {
  // Only Vercel's deployed edge may assert this header. Never mount the function behind a generic proxy.
  const vercelEdge = process.env.VERCEL === '1' && ['production', 'preview'].includes(process.env.VERCEL_ENV)
  const token = process.env.STARTER_PROXY_TOKEN?.trim()
  const forwarded = req.headers['x-vercel-forwarded-for']
  const ip = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : undefined
  if (!vercelEdge || !token || !ip || !isIP(ip) || ip.includes('%')) return
  // Funnel may rewrite X-Forwarded-For with its peer (Vercel's) address, so carry the client IP in our own header too.
  return { 'x-shroud-starter-proxy': token, 'x-forwarded-for': ip, 'x-shroud-client-ip': ip }
}

export function proxyStarter(method, path) {
  return async (req, res) => {
    const deadline = Date.now() + 20_000
    res.setHeader('cache-control', 'no-store')
    const proxyHeaders = vercelProxyHeaders(req)
    if (!proxyHeaders) return res.status(403).json({ eligible: false, reason: 'forbidden' })
    if (req.method !== method) {
      res.setHeader('allow', method)
      return res.status(405).json({ eligible: false, reason: 'method_not_allowed' })
    }
    let body
    if (method === 'POST') {
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        return res.status(415).json({ eligible: false, reason: 'invalid_body' })
      }
      try {
        if (Number(req.headers['content-length']) > 1024) throw new Error('Body too large')
        const input = req.body
        const raw = typeof input === 'string' || Buffer.isBuffer(input) ? input : JSON.stringify(input ?? null)
        if (Buffer.byteLength(raw) > 1024) throw new Error('Body too large')
        const { wallet } = JSON.parse(raw.toString())
        if (typeof wallet !== 'string') throw new Error('Invalid wallet')
        // A future Turnstile check belongs here, before forwarding a claim.
        body = JSON.stringify({ wallet })
      } catch {
        return res.status(400).json({ eligible: false, reason: 'invalid_body' })
      }
    }
    try {
      const headers = {
        'content-type': 'application/json', ...proxyHeaders,
        'x-shroud-starter-deadline': String(deadline),
      }
      const url = new URL(path, process.env.SHROUD_API || 'https://shroud-api.tail1be00b.ts.net')
      if (method === 'GET') url.search = new URL(req.url, 'http://local').search
      const disconnected = new AbortController()
      const abort = () => disconnected.abort()
      res.once('close', abort)
      try {
        if (res.destroyed) return
        const result = await fetch(url, { method, headers, body, redirect: 'error', signal: AbortSignal.any([disconnected.signal, AbortSignal.timeout(24_000)]) })
        const data = await result.json()
        return res.status(result.status).json(data)
      } finally { res.off('close', abort) }
    } catch {
      if (!res.destroyed) return res.status(503).json({ eligible: false, reason: 'unavailable' })
    }
  }
}
