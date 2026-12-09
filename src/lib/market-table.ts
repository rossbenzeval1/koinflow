import { poolPrice } from '@/lib/dex'
import type { Pool, PoolStats, Token, WindowId } from '@/lib/dex'

export type SortKey =
  | 'pair'
  | 'price'
  | 'mcap'
  | 'tvl'
  | 'volume'
  | 'swaps'
  | 'volumeAll'
  | 'swapsAll'
  | `change:${WindowId}`

export type SortDir = 'asc' | 'desc'
export type Sort = { key: SortKey; dir: SortDir }

export type QuoteFilter = 'all' | 'koin' | 'vhp' | 'stable'

export const QUOTE_FILTERS: { id: QuoteFilter; label: string }[] = [
  { id: 'all', label: 'All quotes' },
  { id: 'koin', label: 'KOIN pairs' },
  { id: 'vhp', label: 'VHP pairs' },
  { id: 'stable', label: 'Stablecoin pairs' },
]

export const MIN_TVL_OPTIONS = [0, 100, 1_000, 10_000, 100_000] as const

export type MarketFilters = {
  query: string
  watchOnly: boolean
  favorites: string[]
  quote: QuoteFilter
  minTvl: number
  verifiedOnly: boolean
  /** Only pools with at least one swap in the selected window. */
  activeOnly: boolean
  window: WindowId
}

export const DEFAULT_SORT: Sort = { key: 'tvl', dir: 'desc' }

const STABLES = new Set(['VUSDT', 'VUSDC', 'USDT', 'USDC'])

export function isStable(t: Token) {
  return t.verified && STABLES.has(t.symbol.toUpperCase())
}

function matchesQuote(p: Pool, tokens: Record<string, Token>, q: QuoteFilter) {
  if (q === 'all') return true
  if (q === 'stable') return isStable(tokens[p.quote])
  return p.quote === q
}

/** USD price of the base token, falling back to the pool price × quote USD. */
export function baseUsd(p: Pool, tokens: Record<string, Token>) {
  return tokens[p.base].usd || poolPrice(p) * tokens[p.quote].usd
}

/** Value a pool sorts by; null sorts last in either direction. */
export function sortValue(
  key: SortKey,
  p: Pool,
  tokens: Record<string, Token>,
  stats: PoolStats | undefined,
  window: WindowId,
): number | string | null {
  const w = stats?.windows[window]
  switch (key) {
    case 'pair':
      return `${tokens[p.base].symbol}/${tokens[p.quote].symbol}`.toLowerCase()
    case 'price':
      return baseUsd(p, tokens) || null
    case 'mcap':
      return tokens[p.base].marketCapUsd
    case 'tvl':
      return p.tvlUsd
    case 'volume':
      return w ? w.volumeUsd : null
    case 'swaps':
      return w ? w.buys + w.sells : null
    case 'volumeAll':
      return p.volumeUsd
    case 'swapsAll':
      return p.txCount
    default: {
      const id = key.slice('change:'.length) as WindowId
      return stats?.windows[id].change ?? null
    }
  }
}

export function filterAndSort(
  pools: Pool[],
  tokens: Record<string, Token>,
  stats: Map<string, PoolStats> | null,
  f: MarketFilters,
  sort: Sort,
): Pool[] {
  const q = f.query.trim().toLowerCase()
  const rows = pools.filter((p) => {
    if (f.watchOnly && !f.favorites.includes(p.id)) return false
    if (!matchesQuote(p, tokens, f.quote)) return false
    if (p.tvlUsd < f.minTvl) return false
    if (f.verifiedOnly && !tokens[p.base].verified) return false
    if (f.activeOnly) {
      // Before stats load, keep everything rather than flash an empty table.
      if (stats) {
        const w = stats.get(p.id)?.windows[f.window]
        if (!w || w.buys + w.sells === 0) return false
      }
    }
    if (
      q &&
      ![tokens[p.base], tokens[p.quote]].some(
        (t) =>
          t.symbol.toLowerCase().includes(q) ||
          t.name.toLowerCase().includes(q) ||
          t.address.toLowerCase() === q,
      ) &&
      p.id.toLowerCase() !== q
    )
      return false
    return true
  })
  const sign = sort.dir === 'asc' ? 1 : -1
  const keyed = rows.map((p) => ({
    p,
    v: sortValue(sort.key, p, tokens, stats?.get(p.id), f.window),
  }))
  keyed.sort((a, b) => {
    if (a.v === null || b.v === null) {
      if (a.v !== b.v) return a.v === null ? 1 : -1
    } else if (a.v !== b.v) {
      const d =
        typeof a.v === 'string' || typeof b.v === 'string'
          ? String(a.v).localeCompare(String(b.v))
          : a.v - b.v
      if (d) return d * sign
    }
    // Ties fall back to the deepest pool first.
    return b.p.tvlUsd - a.p.tvlUsd
  })
  return keyed.map((k) => k.p)
}

/** Text columns start ascending, numeric ones descending. */
export function defaultDir(key: SortKey): SortDir {
  return key === 'pair' ? 'asc' : 'desc'
}
