import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP, SocketAddress } from "node:net";

/** True when the request carries the Vercel proxy's shared secret. */
export function fromTrustedProxy(req: IncomingMessage, proxyToken: string | undefined) {
  const token = proxyToken?.trim();
  const supplied = req.headers["x-shroud-starter-proxy"];
  return !!token && typeof supplied === "string" && Buffer.byteLength(supplied) === Buffer.byteLength(token)
    && timingSafeEqual(Buffer.from(supplied), Buffer.from(token));
}

/** The client IP asserted by the Vercel proxy: its own header first (Funnel may rewrite X-Forwarded-For). */
function proxiedIp(req: IncomingMessage, forwarded = req.headers["x-forwarded-for"]) {
  const header = req.headers["x-shroud-client-ip"];
  const candidate = typeof header === "string" ? header.trim() : typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "";
  return candidate && isIP(candidate) && !candidate.includes("%") ? candidate : null;
}

export function clientIp(req: IncomingMessage, proxyToken: string | undefined, forwarded = req.headers["x-forwarded-for"]) {
  if (!proxyToken?.trim()) return ipBucket(req.socket.remoteAddress);
  // The Funnel is public. Never fall back to its loopback socket when proxy auth is enabled.
  if (!fromTrustedProxy(req, proxyToken)) return null;
  const ip = proxiedIp(req, forwarded);
  return ip ? ipBucket(ip) : null;
}

export function ipBucket(raw: string | undefined) {
  if (!raw || !isIP(raw)) return "unknown";
  if (isIP(raw) === 4) return raw;
  const address = new SocketAddress({ address: raw.split("%")[0], family: "ipv6" }).address;
  const mapped = address.match(/^::ffff:(.+)$/)?.[1];
  if (mapped && isIP(mapped) === 4) return mapped;
  const [left, right] = address.split("::");
  const head = left ? left.split(":") : [];
  if (right !== undefined) {
    const tail = right ? right.split(":") : [];
    head.push(...Array<string>(8 - head.length - tail.length).fill("0"), ...tail);
  }
  return `${head.slice(0, 4).join(":")}::/64`;
}

export class StarterBodyTimeout extends Error {}

export async function readStarterWallet(req: IncomingMessage, timeoutMs = 5_000): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Use an absolute timer so a continuously trickling body doesn't hold the request open.
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      req.off("data", data).off("end", end).off("close", close).off("error", close);
    };
    const finish = (wallet?: unknown) => { cleanup(); resolve(wallet); };
    const close = () => finish();
    const end = () => {
      let wallet: unknown;
      try { wallet = JSON.parse(Buffer.concat(chunks).toString("utf8"))?.wallet; } catch { /* invalid JSON */ }
      finish(wallet);
    };
    const data = (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024) return finish();
      chunks.push(chunk);
    };
    const timer = setTimeout(() => { cleanup(); reject(new StarterBodyTimeout()); }, timeoutMs);
    req.on("data", data).once("end", end).once("close", close).once("error", close);
  });
}
