/**
 * Devnet growth loops: weekly seasons, points and referrals, computed from the indexed fill journal. Points have no
 * value. Wallets are trader-account authorities; bot wallets (the registry) are never ranked or referred.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fillStart, notional, type FillRec } from "./apiData";

const WEEK = 7 * 24 * 3_600_000;
const DAY = 24 * 3_600_000;

/** Monday 00:00 UTC of the week containing `time`. */
export function weekStart(time: number) {
  const day = new Date(time).getUTCDay(); // 0 = Sunday
  const midnight = Math.floor(time / DAY) * DAY;
  return midnight - ((day + 6) % 7) * DAY;
}

/** ISO-8601 week label such as 2026-W49, for the week starting at `start` (a Monday). */
export function weekLabel(start: number) {
  const thursday = new Date(start + 3 * DAY);
  const year = thursday.getUTCFullYear();
  const firstThursday = Date.UTC(year, 0, 4);
  const week = 1 + Math.round((weekStart(thursday.getTime()) - weekStart(firstThursday)) / WEEK);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Start of an ISO week label, or null for a malformed one. */
export function parseWeek(label: string) {
  const match = /^(\d{4})-W(\d{2})$/.exec(label);
  if (!match) return null;
  const [year, week] = [Number(match[1]), Number(match[2])];
  if (week < 1 || week > 53) return null;
  const start = weekStart(Date.UTC(year, 0, 4)) + (week - 1) * WEEK;
  return weekLabel(start) === label ? start : null;
}

export type Owners = ReadonlyMap<string, string>; // trader account → wallet
export type Position = { wallet: string; lots: number; entry: number; mark: number };
export type SeasonRow = { wallet: string; volume: number; pnl: number; trades: number; points: number };

/** People-only ranking over fills in [from, to). Open positions add unrealized PnL when `positions` is given. */
export function seasonRows(fills: readonly FillRec[], from: number, to: number, owners: Owners, bots: ReadonlySet<string>,
  points: ReadonlyMap<string, number>, positions: readonly Position[] = []) {
  const rows = new Map<string, SeasonRow>();
  const row = (wallet: string) => {
    let entry = rows.get(wallet);
    if (!entry) rows.set(wallet, entry = { wallet, volume: 0, pnl: 0, trades: 0, points: points.get(wallet) ?? 0 });
    return entry;
  };
  for (let i = fillStart(fills as FillRec[], from); i < fills.length && fills[i].t < to; i++) {
    const fill = fills[i];
    const wallet = owners.get(fill.trader);
    if (!wallet || bots.has(wallet)) continue;
    const entry = row(wallet);
    entry.volume += notional(fill);
    entry.pnl += (fill.pnl ?? 0) / 1e6;
    entry.trades++;
  }
  for (const { wallet, lots, entry, mark } of positions) {
    if (!lots || !mark || bots.has(wallet) || !rows.has(wallet)) continue;
    row(wallet).pnl += ((mark - entry) * lots) / 1_000 / 1e6;
  }
  return [...rows.values()];
}

export function ranked(rows: readonly SeasonRow[], by: "volume" | "pnl", limit = 100) {
  return [...rows].sort((a, b) => b[by] - a[by] || b.volume - a.volume || a.wallet.localeCompare(b.wallet)).slice(0, limit);
}

export type PointsBreakdown = { volume: number; privateStops: number; referrals: number; total: number };

/**
 * floor(volume / $100) + 25 per private stop armed + 100 per executed private stop, plus 10% of each referee's own
 * points (one level, rounded down). Referees count only once they have a fill.
 */
export function pointsTable(fills: readonly FillRec[], owners: Owners, bots: ReadonlySet<string>, referrerOf: ReadonlyMap<string, string>,
  armedBy: ReadonlyMap<string, number> = new Map()) {
  const volume = new Map<string, number>();
  const stops = new Map<string, number>();
  for (const fill of fills) {
    const wallet = owners.get(fill.trader);
    if (!wallet || bots.has(wallet)) continue;
    volume.set(wallet, (volume.get(wallet) ?? 0) + notional(fill));
    if (fill.via === "private-stop") stops.set(wallet, (stops.get(wallet) ?? 0) + 1);
  }
  const own = new Map<string, PointsBreakdown>();
  for (const wallet of new Set([...volume.keys(), ...armedBy.keys()])) {
    if (bots.has(wallet)) continue;
    const privateStops = 25 * (armedBy.get(wallet) ?? 0) + 100 * (stops.get(wallet) ?? 0);
    const base = Math.floor((volume.get(wallet) ?? 0) / 100);
    own.set(wallet, { volume: base, privateStops, referrals: 0, total: base + privateStops });
  }
  const table = new Map(own);
  for (const [referee, referrer] of referrerOf) {
    const earned = own.get(referee);
    if (!earned || referee === referrer || bots.has(referrer)) continue;
    const bonus = Math.floor(earned.total / 10);
    const current = table.get(referrer) ?? { volume: 0, privateStops: 0, referrals: 0, total: 0 };
    table.set(referrer, { ...current, referrals: current.referrals + bonus, total: current.total + bonus });
  }
  return table;
}

export const referralCode = (wallet: string) => wallet.slice(0, 8);

/** The single known wallet whose address starts with `code`; ambiguous or unknown codes resolve to null. */
export function resolveCode(code: string, wallets: Iterable<string>) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{8}$/.test(code)) return null;
  let found: string | null = null;
  for (const wallet of wallets) {
    if (!wallet.startsWith(code) || wallet === found) continue;
    if (found) return null;
    found = wallet;
  }
  return found;
}

type ReferralFile = Record<string, { referrer: string; at: number }>;

/** Referee → referrer, first write wins, kept in DATA_DIR/referrals.json and rewritten atomically. Bounded in size. */
export function createReferrals(dataDir: string, clock = Date.now, maxEntries = 20_000) {
  const path = join(dataDir, "referrals.json");
  let data: ReferralFile = {};
  try { if (existsSync(path)) data = JSON.parse(readFileSync(path, "utf8")); } catch { data = {}; }
  const save = () => {
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, path);
  };
  return {
    /** Returns why a referral was not stored, or null when it was. */
    record(referee: string, referrer: string | null, bots: ReadonlySet<string>) {
      if (!referrer) return "unknown_code";
      if (referee === referrer) return "self";
      if (bots.has(referee) || bots.has(referrer)) return "bot";
      if (data[referee]) return "already_referred";
      if (Object.keys(data).length >= maxEntries) return "full";
      data[referee] = { referrer, at: clock() };
      save();
      return null;
    },
    referrerOf() { return new Map(Object.entries(data).map(([referee, { referrer }]) => [referee, referrer])); },
  };
}

/** Referral summary for a wallet: referees whose wallets have traded, and their volume. */
export function referralStats(wallet: string, referrerOf: ReadonlyMap<string, string>, volumeOf: ReadonlyMap<string, number>) {
  let referees = 0, tradedReferees = 0, refereeVolume = 0;
  for (const [referee, referrer] of referrerOf) {
    if (referrer !== wallet) continue;
    referees++;
    const volume = volumeOf.get(referee) ?? 0;
    if (volume > 0) { tradedReferees++; refereeVolume += volume; }
  }
  return { code: referralCode(wallet), referees, tradedReferees, refereeVolume };
}

/** Top referrers by traded referees, then their volume. */
export function topReferrers(referrerOf: ReadonlyMap<string, string>, volumeOf: ReadonlyMap<string, number>, limit = 20) {
  const wallets = new Set(referrerOf.values());
  return [...wallets].map((wallet) => ({ wallet, ...referralStats(wallet, referrerOf, volumeOf) }))
    .filter((row) => row.tradedReferees > 0)
    .sort((a, b) => b.tradedReferees - a.tradedReferees || b.refereeVolume - a.refereeVolume)
    .slice(0, limit);
}

/**
 * Private stops seen on-chain (stop account and arming slot → owner wallet), kept across restarts so closed stops still
 * count. A stop account is reused when re-armed, so the key includes its created slot.
 */
export function createStopLedger(dataDir: string) {
  const path = join(dataDir, "stops-seen.json");
  let seen: Record<string, string> = {};
  try { if (existsSync(path)) seen = JSON.parse(readFileSync(path, "utf8")); } catch { seen = {}; }
  return {
    observe(stops: readonly { address: string; owner: string }[]) {
      let added = false;
      for (const { address, owner } of stops) if (!seen[address]) { seen[address] = owner; added = true; }
      if (!added) return;
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, JSON.stringify(seen));
      renameSync(tmp, path);
    },
    armedBy() {
      const counts = new Map<string, number>();
      for (const owner of Object.values(seen)) counts.set(owner, (counts.get(owner) ?? 0) + 1);
      return counts;
    },
  };
}
