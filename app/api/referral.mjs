import { proxyPost } from '../server/post-proxy.mjs'

export default function referral(req, res) {
  return proxyPost(req, res, '/api/referral', 'referrals unavailable')
}
