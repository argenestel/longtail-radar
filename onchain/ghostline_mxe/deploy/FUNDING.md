# Devnet funding

The existing `ADMIN_KEYPAIR` funds starter grants, the keeper and oracle, and bots. Run only one operator against this funder. The operator needs `flock` (util-linux) and holds `DATA_DIR/funding.json.lock` until exit; a second process sharing the directory fails at startup. Do not delete the lockfile while an operator may be running. Keep `DATA_DIR/funding.json` across deploys and restarts: it records lifetime grants and unresolved transfers. An expired starter transaction with no RPC history still counts against lifetime and original-day caps, even after its spend reservation is released.

| Environment variable | Default |
| --- | --- |
| `STARTER_SOL` | On-chain rent quotes (trader, faucet claim, GhostStop, two SPL token accounts and the wallet minimum), plus 50 base fees and 25% margin. Falls back to 0.02 SOL. |
| `STARTER_PER_DAY` | 40 grants across all IPs; `0` disables grants. Each IPv4 address or IPv6 /64 can receive up to three grants. Both caps reset at midnight UTC. |
| `FUNDER_RESERVE_SOL` | 1 SOL. A transfer plus its fee must leave this reserve intact. |
| `KEEPER_MIN_SOL` / `KEEPER_TARGET_SOL` | 2 / 5 SOL |
| `ORACLE_MIN_SOL` / `ORACLE_TARGET_SOL` | 0.3 / 1 SOL |
| `STARTER_PROXY_TOKEN` | Required for Vercel/Funnel deployments. Set the same high-entropy value in the operator and Vercel server-side environments. Never use a `VITE_` variable for this token. |

Deploy the starter functions only behind the Vercel edge, with Vercel system environment variables enabled (`VERCEL` and `VERCEL_ENV`). They forward the platform-observed IP using `X-Forwarded-For`. With a token configured, the operator returns `403` if either the token or the forwarded IP is invalid; starter routes never send wildcard CORS. Leave the token unset only for a standalone local operator, which uses the socket IP. The Vercel functions use the existing Funnel URL by default; `SHROUD_API` can override it server-side.

Service balance checks run every three minutes. `/api/health` reports balances in SOL, a `low` list and the last funding check time; disabled roles have `null` balances. The funder state includes the reserve and available SOL after unresolved transfers; `starter.remainingDailyGrants` includes reservations. Monitor this endpoint and top up the funder manually before it dips below reserve.

Offline smoke test from `onchain/ghostline_mxe`: `npx ts-node scripts/funding.test.ts`.
