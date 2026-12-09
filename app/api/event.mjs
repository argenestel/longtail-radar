import { proxyPost } from '../server/post-proxy.mjs'

export default function event(req, res) {
  return proxyPost(req, res, '/api/event', 'analytics unavailable')
}
