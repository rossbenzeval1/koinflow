import { KURT_WHALES, RLE_WHALES } from "@/data/whales";
import { candleStart } from "@/lib/dex";
import type { Pool, TimeframeId, Token, Trade } from "@/lib/dex";
import { tierFor, tradeUsd } from "@/lib/trader-tier";

/** RL-ENERGY contract. */
export const RLE_ADDRESS = "1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ";
/** KURT contract. */
export const KURT_ADDRESS = "1MvN1jAGQfF4CPAbfQJCztM38ArNSLe9Mq";

/** A single swap moving at least this share of the pool's base reserve is a whale swap. */
export const WHALE_SWAP_SHARE = 0.02;

const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

const clean = (list: string[]) => [
  ...new Set(list.map((a) => a.trim()).filter((a) => KOINOS_ADDRESS.test(a))),
];

/**
 * Tokens with whale tracking, keyed by contract, each with its pinned whale
 * wallets from `src/data/whales.ts` (placeholders dropped). Whale tracking is
 * switched on for pools containing any of them.
 */
export const WHALE_WATCHLISTS: Record<string, string[]> = {
  [RLE_ADDRESS]: clean(RLE_WHALES),
  [KURT_ADDRESS]: clean(KURT_WHALES),
};

/** The tracked token in this pair (base first), or null when neither is tracked. */
export function trackedToken(base: Token, quote: Token): Token | null {
  if (base.address in WHALE_WATCHLISTS) return base;
  if (quote.address in WHALE_WATCHLISTS) return quote;
  return null;
}

export function tracksWhales(base: Token, quote: Token) {
  return trackedToken(base, quote) !== null;
}

/** Pinned whale wallets for a pair, from its tracked token's watchlist. */
export function watchedWhales(base: Token, quote: Token): string[] {
  const t = trackedToken(base, quote);
  return t ? WHALE_WATCHLISTS[t.address] : [];
}

export type WhaleReason = "watchlist" | "volume" | "size";

export type Whale = {
  account: string;
  reasons: WhaleReason[];
  swaps: number;
  /** Base token bought and sold across the loaded swaps. */
  bought: number;
  sold: number;
  /** Largest single swap, in base token. */
  biggest: number;
  /** Total USD swapped, or null when neither token has a USD price. */
  volumeUsd: number | null;
  lastTime: number | null;
  lastSide: Trade["side"] | null;
};

/**
 * Every whale in the loaded pool history: pinned wallets, wallets in the
 * Whale tier (≥ $10k swapped here) and wallets that made a single swap of at
 * least {@link WHALE_SWAP_SHARE} of the pool's base reserve. Sorted with the
 * most active first; pinned wallets without recent swaps go last.
 */
export function findWhales(
  trades: Trade[],
  pool: Pool,
  base: Token,
  quote: Token,
  watched: string[] = watchedWhales(base, quote),
): Whale[] {
  const priced = trades.every((t) => tradeUsd(t, base, quote) !== null);
  const sizeCutoff = pool.baseReserve * WHALE_SWAP_SHARE;
  const byAccount = new Map<string, Whale>();
  const entry = (account: string) => {
    let w = byAccount.get(account);
    if (!w) {
      w = {
        account,
        reasons: [],
        swaps: 0,
        bought: 0,
        sold: 0,
        biggest: 0,
        volumeUsd: priced ? 0 : null,
        lastTime: null,
        lastSide: null,
      };
      byAccount.set(account, w);
    }
    return w;
  };
  for (const t of trades) {
    const w = entry(t.account);
    w.swaps += 1;
    if (t.side === "buy") w.bought += t.amount;
    else w.sold += t.amount;
    w.biggest = Math.max(w.biggest, t.amount);
    if (w.volumeUsd !== null) w.volumeUsd += tradeUsd(t, base, quote) ?? 0;
    if (w.lastTime === null || t.time > w.lastTime) {
      w.lastTime = t.time;
      w.lastSide = t.side;
    }
  }
  const pinned = new Set(watched);
  for (const a of pinned) entry(a);

  const out: Whale[] = [];
  for (const w of byAccount.values()) {
    if (pinned.has(w.account)) w.reasons.push("watchlist");
    if (w.volumeUsd !== null && tierFor(w.volumeUsd).id === "whale")
      w.reasons.push("volume");
    if (sizeCutoff > 0 && w.biggest >= sizeCutoff) w.reasons.push("size");
    if (w.reasons.length) out.push(w);
  }
  return out.sort(
    (a, b) =>
      (b.volumeUsd ?? 0) - (a.volumeUsd ?? 0) ||
      b.bought + b.sold - (a.bought + a.sold) ||
      (b.lastTime ?? 0) - (a.lastTime ?? 0),
  );
}

export type WhaleMarker = {
  time: number;
  side: Trade["side"];
  amount: number;
  swaps: number;
};

/** Whale swaps grouped per candle and side, for chart markers. */
export function whaleMarkers(
  trades: Trade[],
  whales: Set<string>,
  timeframe: TimeframeId,
): WhaleMarker[] {
  const groups = new Map<string, WhaleMarker>();
  for (const t of trades) {
    if (!whales.has(t.account)) continue;
    const time = candleStart(t.time, timeframe);
    const key = `${time}:${t.side}`;
    const g = groups.get(key) ?? { time, side: t.side, amount: 0, swaps: 0 };
    g.amount += t.amount;
    g.swaps += 1;
    groups.set(key, g);
  }
  return [...groups.values()].sort(
    (a, b) => a.time - b.time || a.side.localeCompare(b.side),
  );
}
