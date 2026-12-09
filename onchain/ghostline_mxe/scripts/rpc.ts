import { Commitment, Connection, ConnectionConfig } from "@solana/web3.js";

const FALLBACK_FOR_MS = 60_000;

/**
 * A Connection that sends calls to `primary` and, when it rate-limits (429) or is unreachable, retries the
 * same call on RPC_FALLBACK_URL, then keeps using the fallback for a minute before trying the primary again. Calls the
 * primary refuses as unsupported by its plan go to the fallback one at a time.
 * Subscriptions (logs, signatures) go to RPC_WS_URL when set: some providers serve HTTP well but not logsSubscribe.
 */
export function connectionWithFallback(
  primary: string,
  config: Commitment | ConnectionConfig = "confirmed",
  fallback = process.env.RPC_FALLBACK_URL,
): Connection {
  const ws = process.env.RPC_WS_URL;
  const base: ConnectionConfig = { ...(typeof config === "string" ? { commitment: config } : config), ...(ws ? { wsEndpoint: ws } : {}) };
  if (!fallback || fallback === primary) return new Connection(primary, base);
  let fallbackUntil = 0;
  const fetchWithFallback: typeof fetch = async (input, init) => {
    if (Date.now() < fallbackUntil) return fetch(fallback, init);
    try {
      const response = await fetch(input, init);
      // A method the primary's plan doesn't offer (e.g. getProgramAccounts on a free tier) goes to the fallback,
      // for this call only.
      if (response.status === 400 || response.status === 403) {
        const body = await response.clone().text().catch(() => "");
        if (/not available|not supported|-32601|method not found/i.test(body)) return fetch(fallback, init);
        return response;
      }
      if (response.status !== 429) return response;
    } catch (e) {
      if (init?.signal?.aborted) throw e;
    }
    if (Date.now() >= fallbackUntil) console.warn(`[rpc] ${new URL(primary).host} rate-limited or down; using fallback for ${FALLBACK_FOR_MS / 1000}s`);
    fallbackUntil = Date.now() + FALLBACK_FOR_MS;
    return fetch(fallback, init);
  };
  return new Connection(primary, { ...base, fetch: fetchWithFallback as ConnectionConfig["fetch"] });
}
