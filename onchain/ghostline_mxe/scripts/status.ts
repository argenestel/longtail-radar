// Devnet status: mark freshness, private stops (status, checks), proofs.
// Usage: RPC_URL=... yarn ts-node scripts/status.ts
import { BN } from "@anchor-lang/core";
import { FIRE_TTL_SLOTS, getConfigAddress, getGhostlineProgram, getGhostStops, getMarketAddress, getPaperPerpsProgram, getProvider } from "./client";

const STATUS: Record<number, string> = { 1: "Armed", 2: "Checking", 3: "Fired", 4: "Executed", 5: "Canceled", 6: "Retired" };
const usd = (micro: { toNumber(): number }) => `$${(micro.toNumber() / 1e6).toFixed(2)}`;

(async () => {
  const p = getProvider();
  const g = getGhostlineProgram(p);
  const v = getPaperPerpsProgram(p);
  const market = getMarketAddress(v.programId);
  const [m, slot, stops, cfg] = await Promise.all([
    v.account.market.fetch(market),
    p.connection.getSlot(),
    getGhostStops(g, market),
    g.account.config.fetch(getConfigAddress(g.programId)),
  ]);
  console.log(`mark ${usd(m.markPrice)} age ${slot - m.markUpdatedSlot.toNumber()} slots; proofs ${cfg.proofCount.toString()}`);
  const currentSlot = new BN(slot);
  for (const { publicKey, account: s } of stops) {
    const fireDeadline = s.lastCheckSlot.addn(FIRE_TTL_SLOTS);
    const expired = (s.status === 3 && currentSlot.gt(fireDeadline))
      || (s.status === 6 && !s.firedSlot.isZero() && s.retiredSlot.gt(fireDeadline));
    console.log(
      publicKey.toBase58().slice(0, 6),
      expired ? `${STATUS[s.status]} · fired, not filled (expired)` : STATUS[s.status],
      `armed ${s.armedIsLong ? "long" : "short"} epoch ${s.armedEpoch.toString()}`,
      `checks ${s.checks}`,
      `band ${usd(s.lowCheckedMark)}-${usd(s.highCheckedMark)}`,
      `firedSlot ${s.firedSlot.toString()}`,
      `retiredSlot ${s.retiredSlot.toString()}`
    );
    console.log(
      `  ctIsLong ${Buffer.from(s.ctIsLong).toString("hex")}`,
      `ctBind ${Buffer.from(s.ctBind).toString("hex")}`,
      `ctHash ${Buffer.from(s.ctHash).toString("hex")}`
    );
  }
})();
