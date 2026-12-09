import { getComputationAccAddress, getArciumProgram } from "@arcium-hq/client";
import { getGhostlineProgram, getGhostStops, getProvider } from "./client";
(async () => {
  const p = getProvider(); const g = getGhostlineProgram(p);
  const all = await getGhostStops(g);
  const slot = await p.connection.getSlot();
  for (const { publicKey, account: s } of all) {
    console.log(publicKey.toBase58(), "status", s.status, "checks", s.checks, "pendingOffset", s.pendingOffset.toString(), "pendingSince", s.pendingSinceSlot.toString(), "now", slot);
    if (s.status === 2) {
      const comp = getComputationAccAddress(456, s.pendingOffset);
      console.log(" computation", comp.toBase58());
      const sigs = await p.connection.getSignaturesForAddress(comp, { limit: 10 });
      for (const x of sigs) console.log("  ", x.signature, x.err ? JSON.stringify(x.err) : "ok");
      const ai = await p.connection.getAccountInfo(comp);
      console.log(" comp account exists", !!ai);
      if (ai) { try { console.log(JSON.stringify(await getArciumProgram(p).account.computationAccount.fetch(comp))?.slice(0, 600)); } catch (e) { console.log(String(e)) } }
    }
  }
})();
