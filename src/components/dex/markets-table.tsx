import { Link, useNavigate } from '@tanstack/react-router'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BadgeCheck,
  RotateCcw,
  Search,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { Change } from '@/components/dex/change'
import { FavoriteButton } from '@/components/dex/favorite-button'
import { PairIcon } from '@/components/dex/token-icon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { WINDOWS, poolPrice } from '@/lib/dex'
import type { Market, Pool, WindowId, WindowStat } from '@/lib/dex'
import { formatAmount, formatPrice, formatUsd } from '@/lib/format'
import {
  DEFAULT_SORT,
  MIN_TVL_OPTIONS,
  QUOTE_FILTERS,
  baseUsd,
  defaultDir,
  filterAndSort,
} from '@/lib/market-table'
import type { QuoteFilter, Sort, SortKey } from '@/lib/market-table'
import type { PoolStatsState } from '@/lib/use-pool-stats'
import { useWallet } from '@/lib/wallet'
import { useWatchlist } from '@/lib/watchlist'
import { cn } from '@/lib/utils'

const PAGE = 50
const STORAGE_KEY = 'koinflow:markets-view'

type View = {
  window: WindowId
  sort: Sort
  quote: QuoteFilter
  minTvl: number
  verifiedOnly: boolean
  activeOnly: boolean
}

const DEFAULT_VIEW: View = {
  window: '24h',
  sort: DEFAULT_SORT,
  quote: 'all',
  minTvl: 0,
  verifiedOnly: false,
  activeOnly: false,
}

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'tvl', label: 'Liquidity' },
  { key: 'volume', label: 'Volume (window)' },
  { key: 'swaps', label: 'Swaps (window)' },
  { key: 'change:5m', label: '5M change' },
  { key: 'change:1h', label: '1H change' },
  { key: 'change:6h', label: '6H change' },
  { key: 'change:24h', label: '24H change' },
  { key: 'mcap', label: 'Market cap' },
  { key: 'price', label: 'Price (USD)' },
  { key: 'volumeAll', label: 'Volume (all time)' },
  { key: 'swapsAll', label: 'Swaps (all time)' },
  { key: 'pair', label: 'Pair name' },
]

/** Saved view settings, checked field by field so stale storage can't break the page. */
function readView(): View {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (!raw || typeof raw !== 'object') return DEFAULT_VIEW
    const v = { ...DEFAULT_VIEW }
    if (WINDOWS.some((w) => w.id === raw.window)) v.window = raw.window
    if (
      SORT_OPTIONS.some((o) => o.key === raw.sort?.key) &&
      (raw.sort.dir === 'asc' || raw.sort.dir === 'desc')
    )
      v.sort = { key: raw.sort.key, dir: raw.sort.dir }
    if (QUOTE_FILTERS.some((q) => q.id === raw.quote)) v.quote = raw.quote
    if ((MIN_TVL_OPTIONS as readonly number[]).includes(raw.minTvl))
      v.minTvl = raw.minTvl
    v.verifiedOnly = raw.verifiedOnly === true
    v.activeOnly = raw.activeOnly === true
    return v
  } catch {
    return DEFAULT_VIEW
  }
}

const windowLabel = (id: WindowId) => WINDOWS.find((w) => w.id === id)!.label

export function MarketsTable({
  market,
  dirs,
  stats,
}: {
  market: Market
  dirs: Record<string, 1 | -1>
  stats: PoolStatsState
}) {
  const { tokens, pools } = market
  const navigate = useNavigate()
  const watchlist = useWatchlist()
  const wallet = useWallet()
  const [watchOnly, setWatchOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [view, setView] = useState<View>(DEFAULT_VIEW)

  // localStorage only exists in the browser, so the saved view loads after hydration.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setView(readView())
  }, [])

  const update = (patch: Partial<View>) => {
    setView((v) => {
      const next = { ...v, ...patch }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Private mode or full storage: the view just isn't remembered.
      }
      return next
    })
    setLimit(PAGE)
  }
  const sortBy = (key: SortKey) =>
    update({
      sort:
        view.sort.key === key
          ? { key, dir: view.sort.dir === 'asc' ? 'desc' : 'asc' }
          : { key, dir: defaultDir(key) },
    })

  const rows = filterAndSort(
    pools,
    tokens,
    stats.byPool,
    {
      query,
      watchOnly,
      favorites: watchlist.favorites,
      quote: view.quote,
      minTvl: view.minTvl,
      verifiedOnly: view.verifiedOnly,
      activeOnly: view.activeOnly,
      window: view.window,
    },
    view.sort,
  )
  const filtered =
    view.quote !== 'all' ||
    view.minTvl > 0 ||
    view.verifiedOnly ||
    view.activeOnly
  const W = windowLabel(view.window)

  const header = (key: SortKey, label: React.ReactNode, right = true) => (
    <SortHeader
      sortKey={key}
      sort={view.sort}
      onSort={sortBy}
      label={label}
      right={right}
    />
  )

  return (
    <section
      aria-labelledby="markets-heading"
      className="mx-auto max-w-content px-4 py-12"
    >
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2
            id="markets-heading"
            className="font-display text-2xl font-semibold"
          >
            Markets
          </h2>
          <p className="text-sm text-muted-foreground">
            Every KoinDX pool with liquidity on Koinos mainnet. Prices refresh
            every 15 seconds; 5M–24H stats come from on-chain swaps.
          </p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(PAGE)
            }}
            placeholder="Search token, name or address"
            className="w-full pl-8 sm:w-64"
            aria-label="Search markets"
          />
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-card p-3">
        <div
          role="group"
          aria-label="Markets list"
          className="flex rounded-md border p-0.5"
        >
          {[false, true].map((w) => (
            <button
              key={String(w)}
              type="button"
              aria-pressed={watchOnly === w}
              onClick={() => {
                setWatchOnly(w)
                setLimit(PAGE)
              }}
              className={cn(
                'rounded px-2.5 py-1 text-xs text-muted-foreground transition-colors motion-reduce:transition-none',
                watchOnly === w && 'bg-secondary text-foreground',
              )}
            >
              {w
                ? `Watchlist${watchlist.ready ? ` (${watchlist.favorites.length})` : ''}`
                : 'All markets'}
            </button>
          ))}
        </div>

        <div
          role="group"
          aria-label="Stats window"
          className="flex items-center gap-1.5"
        >
          <span className="text-xs text-muted-foreground">Window</span>
          <div className="flex rounded-md border p-0.5">
            {WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                aria-pressed={view.window === w.id}
                onClick={() => update({ window: w.id })}
                className={cn(
                  'num rounded px-2 py-1 text-xs text-muted-foreground transition-colors motion-reduce:transition-none',
                  view.window === w.id && 'bg-primary text-primary-foreground',
                )}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>

        <Select
          value={view.quote}
          onValueChange={(v) => update({ quote: v as QuoteFilter })}
        >
          <SelectTrigger size="sm" aria-label="Quote token">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {QUOTE_FILTERS.map((q) => (
              <SelectItem key={q.id} value={q.id}>
                {q.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={String(view.minTvl)}
          onValueChange={(v) => update({ minTvl: Number(v) })}
        >
          <SelectTrigger size="sm" aria-label="Minimum liquidity">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MIN_TVL_OPTIONS.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n === 0 ? 'Any liquidity' : `Liquidity ≥ ${formatUsd(n)}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-2">
          <Switch
            id="verified-only"
            size="sm"
            checked={view.verifiedOnly}
            onCheckedChange={(c) => update({ verifiedOnly: c })}
          />
          <Label htmlFor="verified-only" className="text-xs font-normal">
            Verified only
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            id="active-only"
            size="sm"
            checked={view.activeOnly}
            onCheckedChange={(c) => update({ activeOnly: c })}
          />
          <Label htmlFor="active-only" className="text-xs font-normal">
            Traded in last {W}
          </Label>
        </div>

        <div className="flex items-center gap-1 lg:ml-auto">
          <Select
            value={view.sort.key}
            onValueChange={(v) =>
              update({
                sort: { key: v as SortKey, dir: defaultDir(v as SortKey) },
              })
            }
          >
            <SelectTrigger size="sm" aria-label="Sort by">
              <span className="text-muted-foreground">Sort:</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((o) => (
                <SelectItem key={o.key} value={o.key}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="icon"
            variant="outline"
            className="size-8"
            aria-label={
              view.sort.dir === 'asc'
                ? 'Sorted ascending, switch to descending'
                : 'Sorted descending, switch to ascending'
            }
            onClick={() =>
              update({
                sort: {
                  ...view.sort,
                  dir: view.sort.dir === 'asc' ? 'desc' : 'asc',
                },
              })
            }
          >
            {view.sort.dir === 'asc' ? <ArrowUp /> : <ArrowDown />}
          </Button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
        <span role="status" className="num">
          {rows.length === pools.length
            ? `${pools.length} pools`
            : `${rows.length} of ${pools.length} pools`}
        </span>
        <StatsStatus stats={stats} />
        {(filtered || view.sort.key !== DEFAULT_SORT.key) && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => update({ ...DEFAULT_VIEW, window: view.window })}
          >
            <RotateCcw /> Reset filters
          </Button>
        )}
        <span className="flex flex-wrap items-center gap-2 sm:ml-auto">
          Favorites follow your Kondor wallet.
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={watchlist.busy || wallet.connecting}
            onClick={() => void watchlist.unlock()}
          >
            {watchlist.busy
              ? 'Syncing…'
              : !wallet.address
                ? 'Connect Kondor'
                : watchlist.error
                  ? 'Retry watchlist'
                  : watchlist.ready
                    ? 'Refresh watchlist'
                    : 'Verify wallet & load watchlist'}
          </Button>
        </span>
      </div>
      {wallet.address && watchlist.status && (
        <p
          role={watchlist.error ? 'alert' : 'status'}
          className="mb-3 text-sm text-muted-foreground"
        >
          {watchlist.status}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[1120px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-3 pl-4 pr-1 text-right font-medium">#</th>
              <th className="px-2 py-3 font-medium">
                <span className="sr-only">Watchlist</span>
              </th>
              {header('pair', 'Pair', false)}
              {header('price', 'Price')}
              {WINDOWS.map((w) => (
                <SortHeader
                  key={w.id}
                  sortKey={`change:${w.id}`}
                  sort={view.sort}
                  onSort={sortBy}
                  label={w.label}
                  highlight={view.window === w.id}
                  title={`Price change over the last ${w.label}`}
                />
              ))}
              {header('volume', `Volume ${W}`)}
              {header('swaps', `Swaps ${W}`)}
              {header('tvl', 'Liquidity')}
              {header(
                'mcap',
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="cursor-help underline decoration-dotted underline-offset-4">
                      Market cap
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    Base token's on-chain total supply × its USD price
                  </TooltipContent>
                </Tooltip>,
              )}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((p, i) => (
              <MarketRow
                key={p.id}
                rank={i + 1}
                pool={p}
                market={market}
                dir={dirs[p.id]}
                stats={stats}
                window={view.window}
                onOpen={() =>
                  navigate({ to: '/trade/$pair', params: { pair: p.slug } })
                }
              />
            ))}
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={13}
                  className="px-4 py-10 text-center text-muted-foreground"
                >
                  {watchOnly && !watchlist.ready
                    ? watchlist.busy
                      ? 'Loading your watchlist…'
                      : 'Connect and verify your Kondor wallet to load your favorite pairs.'
                    : watchOnly && !query && !filtered
                      ? 'Your watchlist is empty. Star a pair in All markets to add it.'
                      : query
                        ? `No ${watchOnly ? 'favorite pairs' : 'markets'} match “${query}” with these filters.`
                        : 'No markets match these filters.'}
                  {filtered && (
                    <div className="mt-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          update({ ...DEFAULT_VIEW, window: view.window })
                        }
                      >
                        Clear filters
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" onClick={() => setLimit(rows.length)}>
            Show all {rows.length} pools
          </Button>
        </div>
      )}
    </section>
  )
}

function StatsStatus({ stats }: { stats: PoolStatsState }) {
  if (stats.error && !stats.list)
    return (
      <span role="alert" className="flex items-center gap-2">
        Couldn’t load 5M–24H stats from the Koinos node.
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          onClick={stats.retry}
        >
          Retry
        </Button>
      </span>
    )
  if (!stats.list) return <span>Loading 5M–24H stats from on-chain swaps…</span>
  if (stats.pending > 0)
    return <span>Reading swap history for {stats.pending} more pools…</span>
  return null
}

function SortHeader({
  sortKey,
  sort,
  onSort,
  label,
  right = true,
  highlight,
  title,
}: {
  sortKey: SortKey
  sort: Sort
  onSort: (k: SortKey) => void
  label: React.ReactNode
  right?: boolean
  highlight?: boolean
  title?: string
}) {
  const active = sort.key === sortKey
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th
      aria-sort={
        active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'
      }
      className={cn(
        'px-3 py-2 font-medium',
        right && 'text-right',
        highlight && 'bg-primary/8 text-foreground',
      )}
    >
      <button
        type="button"
        title={title}
        onClick={() => onSort(sortKey)}
        className={cn(
          'inline-flex items-center gap-1 rounded px-1 py-1 transition-colors hover:text-foreground motion-reduce:transition-none',
          right && 'flex-row-reverse',
          active && 'text-foreground',
        )}
      >
        {label}
        <Icon
          className={cn('size-3 shrink-0', !active && 'opacity-40')}
          aria-hidden
        />
      </button>
    </th>
  )
}

function MarketRow({
  rank,
  pool: p,
  market,
  dir,
  stats,
  window,
  onOpen,
}: {
  rank: number
  pool: Pool
  market: Market
  dir: 1 | -1 | undefined
  stats: PoolStatsState
  window: WindowId
  onOpen: () => void
}) {
  const { tokens } = market
  const base = tokens[p.base]
  const quote = tokens[p.quote]
  const price = poolPrice(p)
  const usd = baseUsd(p, tokens)
  const s = stats.byPool?.get(p.id)
  // Skeletons only on the first load; pools the server is still reading show
  // "—" until a later refresh fills them in.
  const loading = !stats.list
  const w = s?.windows[window]

  return (
    <tr
      onClick={onOpen}
      className="cursor-pointer border-b transition-colors last:border-0 hover:bg-secondary/50 motion-reduce:transition-none"
    >
      <td className="num py-3 pl-4 pr-1 text-right text-xs text-muted-foreground">
        {rank}
      </td>
      <td className="px-2 py-3">
        <FavoriteButton pool={p.id} label={`${base.symbol}/${quote.symbol}`} />
      </td>
      <td className="px-3 py-3">
        <Link
          to="/trade/$pair"
          params={{ pair: p.slug }}
          className="flex items-center gap-3"
        >
          <PairIcon base={base} quote={quote} />
          <span className="min-w-0">
            <span className="flex items-center gap-1 font-display font-semibold">
              {base.symbol}
              <span className="text-muted-foreground">/{quote.symbol}</span>
              {base.verified && (
                <BadgeCheck
                  className="size-3.5 text-primary"
                  aria-label="Listed by KoinDX"
                />
              )}
            </span>
            <span className="block max-w-48 truncate text-xs text-muted-foreground">
              {base.name} · {p.feeBps / 100}% fee
            </span>
          </span>
        </Link>
      </td>
      <td className="px-3 py-3 text-right">
        <span
          key={price}
          className={cn(
            'num block rounded px-1',
            dir === 1 && 'flash-up',
            dir === -1 && 'flash-down',
          )}
        >
          {formatPrice(price)}{' '}
          <span className="text-xs text-muted-foreground">{quote.symbol}</span>
        </span>
        <span className="num block px-1 text-xs text-muted-foreground">
          {usd ? formatUsd(usd, false) : '—'}
        </span>
      </td>
      {WINDOWS.map((win) => (
        <td
          key={win.id}
          className={cn(
            'px-3 py-3 text-right',
            win.id === window && 'bg-primary/5',
          )}
        >
          <ChangeCell stat={s?.windows[win.id]} loading={loading} />
        </td>
      ))}
      <td className="px-3 py-3 text-right">
        {loading ? (
          <Skeleton className="ml-auto h-4 w-14" />
        ) : (
          <span
            className="num block"
            title={w?.partial ? partialNote : undefined}
          >
            {w ? `${w.partial ? '≥' : ''}${formatUsd(w.volumeUsd)}` : '—'}
          </span>
        )}
        <span className="num block text-xs text-muted-foreground">
          {formatUsd(p.volumeUsd)} all time
        </span>
      </td>
      <td className="px-3 py-3 text-right">
        {loading ? (
          <Skeleton className="ml-auto h-4 w-10" />
        ) : w ? (
          <SwapsCell stat={w} />
        ) : (
          <span className="num block">—</span>
        )}
        <span className="num block text-xs text-muted-foreground">
          {p.txCount.toLocaleString('en-US')} all time
        </span>
      </td>
      <td className="num px-3 py-3 text-right">{formatUsd(p.tvlUsd)}</td>
      <td
        className="num px-3 py-3 text-right"
        title={
          base.supply !== null
            ? `${formatAmount(base.supply)} ${base.symbol} total supply`
            : undefined
        }
      >
        {base.marketCapUsd !== null ? formatUsd(base.marketCapUsd) : '—'}
      </td>
    </tr>
  )
}

const partialNote =
  'The loaded swap history starts inside this window, so this is a lower bound.'

function ChangeCell({
  stat,
  loading,
}: {
  stat: WindowStat | undefined
  loading: boolean
}) {
  if (loading) return <Skeleton className="ml-auto h-4 w-12" />
  if (!stat || stat.change === null)
    return (
      <span
        className="num text-muted-foreground"
        title={stat ? 'Not enough swap history for this window' : undefined}
      >
        —
      </span>
    )
  if (stat.buys + stat.sells === 0 || Math.abs(stat.change) < 0.005)
    return <span className="num text-muted-foreground">0.00%</span>
  return <Change value={stat.change} />
}

function SwapsCell({ stat }: { stat: WindowStat }) {
  const total = stat.buys + stat.sells
  return (
    <span
      className="num block"
      title={`${stat.buys} buys · ${stat.sells} sells${stat.partial ? `. ${partialNote}` : ''}`}
    >
      {stat.partial ? '≥' : ''}
      {total.toLocaleString('en-US')}
      {total > 0 && (
        <span className="ml-1.5 text-xs">
          <span className="text-up">{stat.buys}</span>
          <span className="text-muted-foreground">/</span>
          <span className="text-down">{stat.sells}</span>
        </span>
      )}
    </span>
  )
}
