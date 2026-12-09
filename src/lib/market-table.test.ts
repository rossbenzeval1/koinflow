import { describe, expect, it } from 'vitest'

import { WINDOWS, moversFrom, windowStats } from './dex'
import type { Pool, PoolStats, Token, Trade } from './dex'
import { filterAndSort } from './market-table'
import type { MarketFilters } from './market-table'

const NOW = Date.parse('2026-12-09T12:00:00Z')
const ago = (min: number) => NOW - min * 60_000

const trade = (
  min: number,
  mid: number,
  side: 'buy' | 'sell' = 'buy',
  amount = 10,
): Trade => ({
  id: `${min}`,
  tx: `${min}`,
  time: ago(min),
  side,
  price: mid,
  mid,
  amount,
  account: 'a',
})

describe('window stats', () => {
  it('measures volume, swaps and change from the last swap before each window', () => {
    const trades = [
      trade(2000, 1), // before 24h
      trade(300, 2, 'sell'), // in 24h and 6h
      trade(30, 4), // in 1h
      trade(2, 5, 'sell'), // in 5m
    ]
    const w = windowStats(trades, 5, 2, NOW, false)
    expect(w['5m']).toMatchObject({ buys: 0, sells: 1, volumeUsd: 20 })
    expect(w['5m'].change).toBeCloseTo(25)
    expect(w['1h']).toMatchObject({ buys: 1, sells: 1, volumeUsd: 40 })
    expect(w['1h'].change).toBeCloseTo(150)
    expect(w['6h'].change).toBeCloseTo(400)
    expect(w['24h']).toMatchObject({ buys: 1, sells: 2, partial: false })
    expect(w['24h'].change).toBeCloseTo(400)
  })

  it('reports unknown change and lower-bound volume when history is too short', () => {
    const w = windowStats([trade(30, 2), trade(10, 3)], 3, 1, NOW, false)
    expect(w['24h'].change).toBeNull()
    expect(w['24h'].partial).toBe(true)
    expect(w['5m']).toMatchObject({ change: 0, partial: false, buys: 0 })
  })

  it('uses the first swap as the open when the full history is loaded', () => {
    const w = windowStats([trade(30, 2), trade(10, 3)], 3, 1, NOW, true)
    expect(w['24h'].change).toBeCloseTo(50)
    expect(w['24h'].partial).toBe(false)
  })

  it('feeds movers only from pools that traded in 24h', () => {
    const stats: PoolStats[] = [
      { pool: 'a', windows: windowStats([trade(5000, 1)], 1, 1, NOW, true) },
      {
        pool: 'b',
        windows: windowStats([trade(5000, 1), trade(10, 2)], 2, 1, NOW, true),
      },
    ]
    expect(moversFrom(stats).map((m) => m.pool)).toEqual(['b'])
  })
})

const token = (id: string, symbol: string, verified = true): Token => ({
  id,
  symbol,
  name: symbol,
  address: id,
  decimals: 8,
  usd: 1,
  supply: null,
  marketCapUsd: null,
  color: '#000',
  logo: null,
  verified,
  allowance: true,
})
const tokens = {
  koin: token('koin', 'KOIN'),
  usdt: token('usdt', 'VUSDT'),
  aaa: token('aaa', 'AAA', false),
  bbb: token('bbb', 'BBB'),
}
const pool = (id: string, base: string, quote: string, tvl: number): Pool => ({
  id,
  slug: id,
  base,
  quote,
  token0: base,
  feeBps: 25,
  baseReserve: 1,
  quoteReserve: 1,
  tvlUsd: tvl,
  volumeUsd: 0,
  txCount: 1,
  lpCount: 1,
})
const pools = [
  pool('p1', 'koin', 'usdt', 1000),
  pool('p2', 'aaa', 'koin', 50),
  pool('p3', 'bbb', 'koin', 500),
]
const filters: MarketFilters = {
  query: '',
  watchOnly: false,
  favorites: [],
  quote: 'all',
  minTvl: 0,
  verifiedOnly: false,
  activeOnly: false,
  window: '24h',
}
const statsMap = new Map<string, PoolStats>([
  ['p1', { pool: 'p1', windows: windowStats([trade(10, 1)], 1, 1, NOW, true) }],
  [
    'p2',
    {
      pool: 'p2',
      windows: windowStats([trade(2000, 1), trade(10, 3)], 3, 1, NOW, true),
    },
  ],
])

describe('markets table', () => {
  const ids = (ps: Pool[]) => ps.map((p) => p.id)

  it('filters by quote, liquidity, verification and activity', () => {
    const run = (f: Partial<MarketFilters>) =>
      ids(
        filterAndSort(
          pools,
          tokens,
          statsMap,
          { ...filters, ...f },
          {
            key: 'tvl',
            dir: 'desc',
          },
        ),
      )
    expect(run({ quote: 'koin' })).toEqual(['p3', 'p2'])
    expect(run({ quote: 'stable' })).toEqual(['p1'])
    expect(run({ minTvl: 100 })).toEqual(['p1', 'p3'])
    expect(run({ verifiedOnly: true })).toEqual(['p1', 'p3'])
    expect(run({ activeOnly: true })).toEqual(['p1', 'p2'])
    expect(run({ query: 'bb' })).toEqual(['p3'])
  })

  it('sorts by window change with unknown values last in both directions', () => {
    const sort = (dir: 'asc' | 'desc') =>
      ids(
        filterAndSort(pools, tokens, statsMap, filters, {
          key: 'change:24h',
          dir,
        }),
      )
    expect(sort('desc')).toEqual(['p2', 'p1', 'p3'])
    expect(sort('asc')).toEqual(['p1', 'p2', 'p3'])
  })

  it('has a window per column', () => {
    expect(WINDOWS.map((w) => w.id)).toEqual(['5m', '1h', '6h', '24h'])
  })
})
