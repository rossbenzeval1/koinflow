import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  decodeTrades,
  getHistory,
  getMaxSupply,
  getTokenBalance,
  getTotalSupply,
  getTxTimes,
} from "@/lib/chain-history";
import type { HistoryEntry } from "@/lib/chain-history";
import { FEE_BPS, findPool, poolPrice, windowStats } from "@/lib/dex";
import type {
  Market,
  Pool,
  PoolStats,
  Token,
  TokenSupply,
  Trade,
} from "@/lib/dex";
import { BURN_ADDRESSES } from "@/data/burnt-supply";
import { NON_CIRCULATING } from "@/data/non-circulating";

const KOINDX_API = "https://api.koindx.com";
const TOKEN_LIST =
  "https://raw.githubusercontent.com/koindx/token-list/main/src/tokens/mainnet.json";

/** KoinDX ids `koin` and `vhp` are system names; these are their contracts. */
const SYSTEM_ADDRESSES: Record<string, string> = {
  koin: "19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK",
  vhp: "12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq",
};
const STABLES = new Set(["VUSDT", "VUSDC", "USDT", "USDC"]);

/** Tokens verified by KoinFlow itself, on top of the KoinDX curated list. */
const LOCAL_TOKENS: z.infer<typeof listedToken>[] = [
  {
    address: "1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ",
    symbol: "RLE",
    name: "RL-ENERGY",
    logoURI: "/tokens/rle.jpg",
  },
];

const apiToken = z.object({
  id: z.string(),
  symbol: z.string(),
  name: z.string(),
  decimals: z.coerce.number(),
  // Tokens without a priced pool come back as null.
  priceUSD: z.string().nullish(),
});
const apiPair = z.object({
  id: z.string(),
  token0: z.object({ id: z.string() }),
  token1: z.object({ id: z.string() }),
  reserve0: z.string(),
  reserve1: z.string(),
  reserveUSD: z.string(),
  volumeUSD: z.string(),
  volumeToken0: z.string().nullish(),
  volumeToken1: z.string().nullish(),
  txCount: z.number(),
  liquidityProviderCount: z.number(),
});
const apiProtocol = z.object({
  txCount: z.number(),
  totalVolumeUSD: z.string(),
  totalLiquidityUSD: z.string(),
  koinPriceUSD: z.string(),
});
const listedToken = z.object({
  address: z.string(),
  symbol: z.string(),
  name: z.string(),
  logoURI: z.string().optional(),
  allowance: z.boolean().optional(),
});

async function getJson(url: string) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok)
    throw new Error(`Request to ${new URL(url).host} failed (${res.status})`);
  return res.json();
}

async function koindx<T extends z.ZodTypeAny>(
  path: string,
  schema: T,
): Promise<z.infer<T>> {
  const json = await getJson(`${KOINDX_API}${path}`);
  if (!json.success) throw new Error(`KoinDX ${path} failed`);
  return schema.parse(json.result);
}

/** The API caps `pageSize` at 500, so list endpoints are read page by page using `meta.total`. */
const PAGE_SIZE = 500;
const MAX_PAGES = 20;

async function koindxAll<T extends z.ZodTypeAny>(
  path: string,
  item: T,
): Promise<z.infer<T>[]> {
  const out: z.infer<T>[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const json = await getJson(
      `${KOINDX_API}${path}?page=${page}&pageSize=${PAGE_SIZE}`,
    );
    if (!json.success) throw new Error(`KoinDX ${path} failed`);
    const rows = z.array(item).parse(json.result);
    out.push(...rows);
    const total = Number(json.meta?.total);
    if (
      rows.length < PAGE_SIZE ||
      (Number.isFinite(total) && out.length >= total)
    )
      break;
  }
  return out;
}

/** Stable, readable colour per token for icons and reserve bars. */
function colorFor(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const s = 0.75;
  const l = 0.66;
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const c =
      l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const special: Record<string, string> = { koin: "#3cc8c0", vhp: "#7cc4ff" };

/**
 * On-chain total supplies, read from each token contract's KCS-4
 * `total_supply`. Supplies move slowly, so they're cached far longer than
 * prices; a failed read is retried on the next market load.
 */
const SUPPLY_TTL = 10 * 60_000;
const SUPPLY_CONCURRENCY = 16;
const SUPPLY_TIMEOUT = 5_000;
const supplyCache = new Map<string, { at: number; raw: bigint }>();

async function loadSupplies(addresses: string[]) {
  const now = Date.now();
  const stale = addresses.filter((a) => {
    const c = supplyCache.get(a);
    return !c || now - c.at > SUPPLY_TTL;
  });
  // Bound the whole batch so a slow node never holds up prices.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SUPPLY_TIMEOUT);
  let next = 0;
  const worker = async () => {
    while (next < stale.length && !ctrl.signal.aborted) {
      const address = stale[next++];
      try {
        const raw = await getTotalSupply(address, ctrl.signal);
        supplyCache.set(address, { at: Date.now(), raw });
      } catch {
        // Keep any older value; this token shows no market cap until it reads.
      }
    }
  };
  await Promise.all(Array.from({ length: SUPPLY_CONCURRENCY }, worker));
  clearTimeout(timer);
  return new Map(
    addresses.flatMap((a) => {
      const c = supplyCache.get(a);
      return c ? [[a, c.raw] as const] : [];
    }),
  );
}

async function loadMarket(): Promise<Market> {
  const [tokens, pairs, protocol, list] = await Promise.all([
    koindxAll("/v2/tokens", apiToken),
    koindxAll("/v2/pairs", apiPair),
    koindx("/v2/protocol", apiProtocol),
    // The curated list only adds names and logos, so the market still loads without it.
    getJson(TOKEN_LIST)
      .then((j) => z.object({ tokens: z.array(listedToken) }).parse(j).tokens)
      .catch(() => []),
  ]);
  const listed = new Map([...list, ...LOCAL_TOKENS].map((t) => [t.address, t]));

  const live = pairs.filter(
    (p) => Number(p.reserve0) > 0 && Number(p.reserve1) > 0,
  );
  const used = new Set(live.flatMap((p) => [p.token0.id, p.token1.id]));

  const supplies = await loadSupplies(
    tokens
      .filter((t) => used.has(t.id))
      .map((t) => SYSTEM_ADDRESSES[t.id] ?? t.id),
  );

  const tokenMap: Record<string, Token> = {};
  for (const t of tokens) {
    if (!used.has(t.id)) continue;
    const l = listed.get(t.id);
    const address = SYSTEM_ADDRESSES[t.id] ?? t.id;
    const raw = supplies.get(address);
    const supply = raw === undefined ? null : Number(raw) / 10 ** t.decimals;
    const usd = Number(t.priceUSD) || 0;
    tokenMap[t.id] = {
      id: t.id,
      symbol: l?.symbol ?? t.symbol,
      name: l?.name ?? t.name,
      address,
      decimals: t.decimals,
      usd,
      supply,
      marketCapUsd: supply !== null && usd > 0 ? supply * usd : null,
      color: special[t.id] ?? colorFor(t.id),
      logo: l?.logoURI ?? null,
      verified: !!l,
      allowance: l?.allowance ?? true,
    };
  }

  // Quote each pool in a verified stablecoin, then KOIN, then VHP.
  const rank = (id: string) => {
    const t = tokenMap[id];
    if (t?.verified && STABLES.has(t.symbol.toUpperCase())) return 3;
    return id === "koin" ? 2 : id === "vhp" ? 1 : 0;
  };

  const pools: Pool[] = live
    .filter((p) => tokenMap[p.token0.id] && tokenMap[p.token1.id])
    .map((p) => {
      const [a, b] = [p.token0.id, p.token1.id];
      const quote = rank(a) > rank(b) ? a : b;
      const base = quote === a ? b : a;
      const reserve = (id: string) =>
        Number(id === a ? p.reserve0 : p.reserve1);
      const volume = (id: string) =>
        Number(id === a ? p.volumeToken0 : p.volumeToken1) || 0;
      // KoinDX only tracks USD volume for its whitelisted pairs and reports 0
      // for the rest, so value the traded quote amount (KOIN or a stable) at
      // its current price, falling back to the base side.
      const estimatedVolume =
        volume(quote) * tokenMap[quote].usd ||
        volume(base) * tokenMap[base].usd;
      return {
        id: p.id,
        slug: "",
        base,
        quote,
        token0: a,
        feeBps: FEE_BPS,
        baseReserve: reserve(base),
        quoteReserve: reserve(quote),
        tvlUsd: Number(p.reserveUSD) || 0,
        volumeUsd: Number(p.volumeUSD) || estimatedVolume,
        txCount: p.txCount,
        lpCount: p.liquidityProviderCount,
      };
    })
    .sort((x, y) => y.tvlUsd - x.tvlUsd || y.txCount - x.txCount);

  // Symbols aren't unique on Koinos; the deepest pool keeps the readable URL.
  const taken = new Set<string>();
  for (const p of pools) {
    const slug =
      `${tokenMap[p.base].symbol}-${tokenMap[p.quote].symbol}`.toUpperCase();
    const clean = /^[A-Z0-9_]+-[A-Z0-9_]+$/.test(slug) && !taken.has(slug);
    p.slug = clean ? slug : p.id;
    taken.add(slug);
  }

  return {
    tokens: tokenMap,
    pools,
    koinUsd: Number(protocol.koinPriceUSD) || 0,
    tvlUsd: Number(protocol.totalLiquidityUSD) || 0,
    volumeUsd: Number(protocol.totalVolumeUSD) || 0,
    txCount: protocol.txCount,
    updatedAt: Date.now(),
  };
}

// Short-lived per-instance caches for public chain data, so concurrent page
// loads share one upstream request. Nothing user-specific is stored here.
let marketCache: { at: number; data: Promise<Market> } | null = null;
const MARKET_TTL = 15_000;

function cachedMarket() {
  if (!marketCache || Date.now() - marketCache.at > MARKET_TTL) {
    const data = loadMarket();
    marketCache = { at: Date.now(), data };
    data.catch(() => {
      if (marketCache?.data === data) marketCache = null;
    });
  }
  return marketCache.data;
}

export const getMarket = createServerFn({ method: "GET" }).handler(() =>
  cachedMarket(),
);

type PoolHistory = {
  at: number;
  entries: Map<string, HistoryEntry>;
  times: Map<string, number>;
  /** Every history entry of the pool is loaded (it's young or quiet enough). */
  complete: boolean;
};
const historyCache = new Map<string, Promise<PoolHistory>>();
const HISTORY_TTL = 10_000;
const PAGE = 100;
const MAX_ENTRIES = 300;

async function withTimes(entries: HistoryEntry[], times: Map<string, number>) {
  const missing = entries
    .map((e) => e.trx?.transaction.id)
    .filter((id): id is string => !!id && !times.has(id));
  const batches = [];
  for (let i = 0; i < missing.length; i += PAGE)
    batches.push(getTxTimes(missing.slice(i, i + PAGE)));
  for (const t of await Promise.all(batches))
    t.forEach((v, k) => times.set(k, v));
}

async function loadHistory(
  poolId: string,
  prev?: PoolHistory,
): Promise<PoolHistory> {
  const entries = new Map(prev?.entries);
  const times = new Map(prev?.times);
  const latest = await getHistory(poolId, prev ? 50 : PAGE);
  const fresh = latest.filter((e) => e.seq_num && !entries.has(e.seq_num));
  let complete = prev ? prev.complete : latest.length < PAGE;
  // On first load, page back once more so longer timeframes have some history.
  if (!prev && latest.length === PAGE) {
    const last = Number(latest[latest.length - 1].seq_num);
    if (last > 0) {
      const older = await getHistory(poolId, PAGE, last - 1);
      fresh.push(...older);
      complete = older.length < PAGE;
    } else complete = true;
  }
  await withTimes(fresh, times);
  for (const e of fresh) if (e.seq_num) entries.set(e.seq_num, e);
  const keep = [...entries.keys()]
    .sort((a, b) => Number(b) - Number(a))
    .slice(0, MAX_ENTRIES);
  return {
    at: Date.now(),
    entries: new Map(keep.map((k) => [k, entries.get(k)!])),
    times,
    complete: complete && keep.length === entries.size,
  };
}

/** `maxAge` lets background scans reuse slightly older history than the trade tape. */
async function cachedHistory(poolId: string, maxAge = HISTORY_TTL) {
  const cached = historyCache.get(poolId);
  if (cached) {
    const h = await cached.catch(() => undefined);
    if (h && Date.now() - h.at < maxAge) return h;
    const next = loadHistory(poolId, h);
    historyCache.set(poolId, next);
    return next.catch((e) => {
      if (h) return h;
      throw e;
    });
  }
  const next = loadHistory(poolId);
  historyCache.set(poolId, next);
  next.catch(() => historyCache.delete(poolId));
  return next;
}

/** Recent swaps of one pool, decoded from the pair contract's on-chain history. */
export const getPoolTrades = createServerFn({ method: "GET" })
  .validator(
    z.object({ pool: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{26,40}$/) }),
  )
  .handler(async ({ data }): Promise<Trade[]> => {
    const market = await cachedMarket();
    const pool = findPool(market.pools, data.pool);
    if (!pool) throw new Error("Unknown pool");
    const h = await cachedHistory(pool.id);
    return decodeTrades([...h.entries.values()], pool, market.tokens, h.times);
  });

/**
 * Rolling-window stats are computed for every pool that has ever traded, so
 * Top movers and the Markets table cover the whole market. The scan is
 * bounded by a deadline so a slow node never stalls the Markets page; reads
 * still running carry on warming the history cache, and the pools they cover
 * are filled in by the next refresh.
 */
const STATS_CONCURRENCY = 16;
const STATS_DEADLINE = 8_000;
const STATS_TTL = 60_000;
/** A scan cut short by the deadline is retried sooner. */
const STATS_PARTIAL_TTL = 10_000;

type StatsSnapshot = {
  pools: PoolStats[];
  /** Pools whose history hadn't loaded by the deadline. */
  pending: number;
};
let statsCache: {
  at: number;
  ttl: number;
  data: Promise<StatsSnapshot>;
} | null = null;

/** Block times by transaction id, shared by stats scans; they never change. */
const txTimes = new Map<string, number>();
const DAY_MS = 24 * 60 * 60_000;
const PROBE_CONCURRENCY = 32;
/**
 * Newest entries read per active pool for stats. History entries are ~10 KB
 * each, so most pools are covered with a short read and only pools with more
 * swaps than this in a day fall back to the full history.
 */
const LIGHT_PAGE = 8;
/** Last short read per pool, reused while its newest entry is unchanged. */
const lightCache = new Map<
  string,
  { latest: string; entries: HistoryEntry[] }
>();

/** Runs `fn` over `items` with at most `n` in flight; failures are skipped. */
async function eachLimit<T>(
  items: T[],
  n: number,
  fn: (t: T) => Promise<void>,
) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: n }, worker));
}

/**
 * Newest history entry of every pool. One small read per pool, so the whole
 * market is covered well inside the deadline.
 */
async function probeLatest(pools: Pool[]) {
  const latest = new Map<string, string>();
  // Pools that couldn't be read stay unknown and get a full read instead.
  await eachLimit(pools, PROBE_CONCURRENCY, async (pool) => {
    const [e] = await getHistory(pool.id, 1);
    latest.set(pool.id, e?.trx?.transaction.id ?? "");
  });
  const ids = [...latest.values()].filter(Boolean).map((id) => ({
    trx: { transaction: { id }, receipt: {} },
  }));
  if (txTimes.size > 50_000) txTimes.clear();
  await withTimes(ids, txTimes).catch(() => undefined);
  return latest;
}

async function loadStats(): Promise<StatsSnapshot> {
  const market = await cachedMarket();
  const started = Date.now();
  const traded = market.pools.filter((p) => p.txCount > 0);
  const statsOf = (pool: Pool, trades: Trade[], complete: boolean) => {
    const price = poolPrice(pool);
    const baseUsd =
      market.tokens[pool.base].usd || price * market.tokens[pool.quote].usd;
    return {
      pool: pool.id,
      windows: windowStats(trades, price, baseUsd, Date.now(), complete),
    };
  };
  // 1. Find the pools that traded in the last day, so history reads go to
  //    them (however small they are) instead of running out of time on the
  //    busiest pools of all time.
  const latest = await probeLatest(traded);
  const now = Date.now();
  const out = new Map<string, PoolStats>();
  const active: Pool[] = [];
  for (const pool of traded) {
    const id = latest.get(pool.id);
    const at = txTimes.get(id ?? "");
    if (id === "" || (at !== undefined && at < now - DAY_MS)) {
      // Nothing on-chain for a day: no swaps in any window, price unchanged.
      out.set(pool.id, statsOf(pool, [], true));
    } else active.push(pool);
  }

  let pendingPools = new Set(active.map((p) => p.id));
  const work = (async () => {
    // 2. A short read of the newest entries covers most active pools.
    await eachLimit(
      active.filter((p) => latest.get(p.id)),
      PROBE_CONCURRENCY,
      async (pool) => {
        const id = latest.get(pool.id)!;
        if (lightCache.get(pool.id)?.latest === id) return;
        const entries = await getHistory(pool.id, LIGHT_PAGE);
        lightCache.set(pool.id, { latest: id, entries });
      },
    );
    const lights = active.flatMap((p) => {
      const l = lightCache.get(p.id);
      return l && l.latest === latest.get(p.id) ? [{ pool: p, l }] : [];
    });
    await withTimes(
      lights.flatMap(({ l }) => l.entries),
      txTimes,
    ).catch(() => undefined);
    const deeper: Pool[] = [];
    for (const pool of active) {
      const l = lightCache.get(pool.id);
      if (l && l.latest === latest.get(pool.id)) {
        const trades = decodeTrades(l.entries, pool, market.tokens, txTimes);
        const complete = l.entries.length < LIGHT_PAGE;
        // Enough when it reaches back past the 24h window (or the first swap).
        if (complete || trades.some((t) => t.time < Date.now() - DAY_MS)) {
          out.set(pool.id, statsOf(pool, trades, complete));
          continue;
        }
      }
      deeper.push(pool);
    }
    // 3. Pools with more swaps than that in a day need their full history.
    //    Until it loads, the short read still gives volume and swap counts.
    for (const pool of deeper) {
      const l = lightCache.get(pool.id);
      if (l && l.latest === latest.get(pool.id))
        out.set(
          pool.id,
          statsOf(
            pool,
            decodeTrades(l.entries, pool, market.tokens, txTimes),
            false,
          ),
        );
    }
    pendingPools = new Set(deeper.map((p) => p.id));
    await eachLimit(deeper, STATS_CONCURRENCY, async (pool) => {
      const h = await cachedHistory(pool.id, STATS_TTL);
      out.set(
        pool.id,
        statsOf(
          pool,
          decodeTrades([...h.entries.values()], pool, market.tokens, h.times),
          h.complete,
        ),
      );
      pendingPools.delete(pool.id);
    });
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work.catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(
        resolve,
        Math.max(1_000, STATS_DEADLINE - (Date.now() - started)),
      );
    }),
  ]);
  clearTimeout(timer);
  return { pools: [...out.values()], pending: pendingPools.size };
}

function cachedStats() {
  if (!statsCache || Date.now() - statsCache.at > statsCache.ttl) {
    const data = loadStats();
    const entry = { at: Date.now(), ttl: STATS_TTL, data };
    statsCache = entry;
    data.then(
      (s) => {
        if (s.pending > 0) entry.ttl = STATS_PARTIAL_TTL;
      },
      () => {
        if (statsCache === entry) statsCache = null;
      },
    );
  }
  return statsCache.data;
}

/** 5m/1h/6h/24h volume, swaps and price change per pool, from on-chain swaps. */
export const getPoolStats = createServerFn({ method: "GET" }).handler(() =>
  cachedStats(),
);

/**
 * Total, circulating and max supply for one token, read straight from its
 * contract. Circulating leaves out the token contract's own balance and any
 * wallets listed in `src/data/non-circulating.ts`. Cached per instance, since
 * supplies move slowly.
 */
const tokenSupplyCache = new Map<
  string,
  { at: number; data: Promise<TokenSupply> }
>();
const TOKEN_SUPPLY_TTL = 5 * 60_000;
const UNCAPPED = new Set(["koin", "vhp"]);
const isAddress = (a: string) => /^1[1-9A-HJ-NP-Za-km-z]{25,39}$/.test(a);

async function loadTokenSupply(token: Token): Promise<TokenSupply> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8_000);
  try {
    const burn = BURN_ADDRESSES[token.address];
    const holders = [
      { address: token.address, label: "Token contract" },
      ...(burn && isAddress(burn) && burn !== token.address
        ? [{ address: burn, label: "Burn address" }]
        : []),
      ...(NON_CIRCULATING[token.address] ?? []).filter(
        (w) => isAddress(w.address) && w.address !== token.address,
      ),
    ];
    const scale = 10 ** token.decimals;
    const [total, max, balances] = await Promise.all([
      getTotalSupply(token.address, ctrl.signal).then(
        (v) => Number(v) / scale,
        () => token.supply,
      ),
      UNCAPPED.has(token.id)
        ? Promise.resolve(null)
        : getMaxSupply(token.address, ctrl.signal).catch(() => null),
      Promise.all(
        holders.map((h) =>
          getTokenBalance(token.address, h.address, ctrl.signal).then(
            (v) => Number(v) / scale,
            () => null,
          ),
        ),
      ),
    ]);
    const excluded = holders.flatMap((h, i) => {
      const amount = balances[i];
      return amount ? [{ ...h, amount }] : [];
    });
    // An unread excluded balance would overstate circulating supply, so leave it unknown.
    const complete = balances.every((b) => b !== null);
    const locked = excluded.reduce((sum, e) => sum + e.amount, 0);
    return {
      token: token.id,
      total,
      circulating:
        total !== null && complete ? Math.max(0, total - locked) : null,
      max: max === null ? null : Number(max) / scale,
      maxKind: UNCAPPED.has(token.id)
        ? "uncapped"
        : max !== null
          ? "onchain"
          : "none",
      burnt: burn
        ? {
            address: burn,
            amount:
              balances[holders.findIndex((h) => h.address === burn)] ?? null,
          }
        : null,
      excluded,
    };
  } finally {
    clearTimeout(timer);
  }
}

export const getTokenSupply = createServerFn({ method: "GET" })
  .validator(
    z.object({
      token: z.string().regex(/^(koin|vhp|1[1-9A-HJ-NP-Za-km-z]{25,39})$/),
    }),
  )
  .handler(async ({ data }): Promise<TokenSupply> => {
    const market = await cachedMarket();
    const token = market.tokens[data.token];
    if (!token) throw new Error("Unknown token");
    const hit = tokenSupplyCache.get(token.id);
    if (hit && Date.now() - hit.at < TOKEN_SUPPLY_TTL) return hit.data;
    const entry = { at: Date.now(), data: loadTokenSupply(token) };
    tokenSupplyCache.set(token.id, entry);
    entry.data.catch(() => {
      if (tokenSupplyCache.get(token.id) === entry)
        tokenSupplyCache.delete(token.id);
    });
    return entry.data;
  });
