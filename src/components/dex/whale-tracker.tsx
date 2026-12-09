import { ExternalLink, Pin, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { TraderTierIcon } from '@/components/dex/trader-tier-icon'
import { shortAddress } from '@/lib/dex'
import type { Token, Trade } from '@/lib/dex'
import { formatAmount, formatPrice, formatUsd } from '@/lib/format'
import { EXPLORER_URL } from '@/lib/koinos'
import { getTokenBalance } from '@/lib/wallet'
import { WHALE_SWAP_SHARE } from '@/lib/whales'
import type { Whale, WhaleReason } from '@/lib/whales'
import { cn } from '@/lib/utils'

const REASONS: Record<WhaleReason, { label: string; help: string }> = {
  watchlist: { label: 'Pinned', help: 'On the whale watchlist' },
  volume: { label: 'Volume', help: 'Swapped $10k+ in this pool' },
  size: {
    label: 'Big swap',
    help: `A single swap of ${WHALE_SWAP_SHARE * 100}%+ of the pool's reserve`,
  },
}

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'buys', label: 'Buys' },
  { id: 'sells', label: 'Sells' },
  { id: 'size', label: 'Big swaps' },
  { id: 'watchlist', label: 'Pinned' },
  { id: 'wallets', label: 'Wallets' },
] as const
type Category = (typeof CATEGORIES)[number]['id']

/** Most wallets to read balances for, to keep node calls bounded. */
const BALANCE_LIMIT = 30

/** Current balance of `token` for each wallet, refreshed every minute. */
function useHoldings(token: Token, accounts: string[], intervalMs = 60_000) {
  const [holdings, setHoldings] = useState<Record<string, number>>({})
  const key = accounts.slice(0, BALANCE_LIMIT).join(',')

  useEffect(() => {
    if (!key) return
    let alive = true
    const load = () =>
      Promise.all(
        key.split(',').map((a) =>
          getTokenBalance(token, a)
            .then((v) => [a, Number(v)] as const)
            .catch(() => null),
        ),
      ).then((rows) => {
        if (!alive) return
        setHoldings((prev) => {
          const next = { ...prev }
          for (const r of rows) if (r) next[r[0]] = r[1]
          return next
        })
      })
    load()
    const id = setInterval(load, intervalMs)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [token, key, intervalMs])

  return holdings
}

function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)}d ago`
}

/**
 * Whale log for the space under the swap panel: every whale swap newest
 * first, filterable by category, plus a per-wallet summary.
 */
export function WhaleLog({
  trades,
  whales,
  base,
  quote,
  tracked,
  now,
  selected,
  onSelect,
  className,
}: {
  trades: Trade[] | null
  whales: Whale[]
  base: Token
  quote: Token
  /** Token whose holdings are shown (RLE or KURT). */
  tracked: Token
  now: number | null
  /** Wallet whose swaps are highlighted on the chart, if any. */
  selected: string | null
  onSelect: (account: string | null) => void
  className?: string
}) {
  const [category, setCategory] = useState<Category>('all')
  const byAccount = useMemo(
    () => new Map(whales.map((w) => [w.account, w])),
    [whales],
  )
  const holdings = useHoldings(
    tracked,
    whales.map((w) => w.account),
  )
  const whaleTrades = useMemo(
    () => (trades ?? []).filter((t) => byAccount.has(t.account)),
    [trades, byAccount],
  )
  const biggest = useMemo(
    () => Math.max(0, ...whaleTrades.map((t) => t.amount)),
    [whaleTrades],
  )

  const log = useMemo(() => {
    let list = whaleTrades
    if (selected) list = list.filter((t) => t.account === selected)
    switch (category) {
      case 'buys':
        return list.filter((t) => t.side === 'buy')
      case 'sells':
        return list.filter((t) => t.side === 'sell')
      case 'size':
      case 'watchlist':
        return list.filter((t) =>
          byAccount.get(t.account)!.reasons.includes(category),
        )
      default:
        return list
    }
  }, [whaleTrades, selected, category, byAccount])

  const counts: Record<Category, number> = {
    all: whaleTrades.length,
    buys: whaleTrades.filter((t) => t.side === 'buy').length,
    sells: whaleTrades.filter((t) => t.side === 'sell').length,
    size: whaleTrades.filter((t) =>
      byAccount.get(t.account)!.reasons.includes('size'),
    ).length,
    watchlist: whaleTrades.filter((t) =>
      byAccount.get(t.account)!.reasons.includes('watchlist'),
    ).length,
    wallets: whales.length,
  }

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className="flex items-center gap-2 border-y px-3 py-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <TraderTierIcon tier="whale" />
        Whale log
        {selected && (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="num ml-auto flex items-center gap-1 rounded bg-secondary px-1.5 py-0.5 normal-case tracking-normal text-foreground hover:bg-secondary/70"
            aria-label="Show every whale"
          >
            {shortAddress(selected)} <X className="size-3" />
          </button>
        )}
      </div>
      <div
        role="tablist"
        aria-label="Whale log category"
        className="flex flex-wrap gap-1 px-3 py-2"
      >
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            role="tab"
            type="button"
            aria-selected={category === c.id}
            onClick={() => setCategory(c.id)}
            className={cn(
              'rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground motion-reduce:transition-none',
              category === c.id &&
                'border-primary bg-primary/10 text-foreground',
            )}
          >
            {c.label}
            {trades && (
              <span className="num ml-1 opacity-70">{counts[c.id]}</span>
            )}
          </button>
        ))}
      </div>

      <div className="min-h-[220px] flex-1 overflow-y-auto lg:min-h-0">
        {trades === null ? (
          <Empty>Loading swaps from the chain…</Empty>
        ) : category === 'wallets' ? (
          whales.length === 0 ? (
            <Empty>No whales among the recent swaps yet.</Empty>
          ) : (
            <ul>
              {whales.map((w) => {
                const net = w.bought - w.sold
                const held = holdings[w.account]
                const active = selected === w.account
                return (
                  <li
                    key={w.account}
                    className={cn(
                      'border-t px-3 py-2 text-[12px]',
                      active && 'bg-secondary',
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <WalletButton
                        account={w.account}
                        active={active}
                        onSelect={onSelect}
                      />
                      <span className="ml-auto flex gap-1">
                        {w.reasons.map((r) => (
                          <ReasonTag key={r} reason={r} />
                        ))}
                      </span>
                    </div>
                    <div className="num mt-1 grid grid-cols-3 gap-2 text-[11px] text-muted-foreground">
                      <span>
                        Net{' '}
                        <span
                          className={cn(
                            'text-foreground',
                            net > 0 && 'text-up',
                            net < 0 && 'text-down',
                          )}
                        >
                          {w.swaps
                            ? `${net > 0 ? '+' : ''}${formatAmount(net)}`
                            : '—'}
                        </span>
                      </span>
                      <span>
                        Vol{' '}
                        <span className="text-foreground">
                          {w.volumeUsd !== null && w.swaps
                            ? formatUsd(w.volumeUsd)
                            : `${w.swaps}×`}
                        </span>
                      </span>
                      <span className="text-right">
                        Holds{' '}
                        <span className="text-foreground">
                          {held === undefined ? '…' : formatAmount(held)}
                        </span>
                        {held !== undefined && tracked.supply ? (
                          <span>
                            {' '}
                            {((held / tracked.supply) * 100).toFixed(1)}%
                          </span>
                        ) : null}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>
          )
        ) : log.length === 0 ? (
          <Empty>
            {whaleTrades.length === 0
              ? 'No whale swaps among the recent swaps yet.'
              : 'No whale swaps in this category.'}
          </Empty>
        ) : (
          <ul>
            {log.map((t) => {
              const buy = t.side === 'buy'
              const w = byAccount.get(t.account)!
              return (
                <li key={t.id} className="border-t px-3 py-2 text-[12px]">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                        buy ? 'bg-up/12 text-up' : 'bg-down/12 text-down',
                      )}
                    >
                      {buy ? 'Buy' : 'Sell'}
                    </span>
                    <span className="num font-medium">
                      {formatAmount(t.amount)} {base.symbol}
                    </span>
                    {t.amount === biggest && biggest > 0 && (
                      <span className="text-[10px] text-muted-foreground">
                        largest
                      </span>
                    )}
                    <a
                      href={`${EXPLORER_URL}/tx/${t.tx}`}
                      target="_blank"
                      rel="noreferrer"
                      title="View transaction"
                      className="num ml-auto text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      {now !== null ? ago(now - t.time) : '…'}
                    </a>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <WalletButton
                      account={t.account}
                      active={selected === t.account}
                      onSelect={onSelect}
                    />
                    <span className="num">
                      @ {formatPrice(t.price)} {quote.symbol}
                    </span>
                    <span className="ml-auto flex gap-1">
                      {w.reasons.map((r) => (
                        <ReasonTag key={r} reason={r} />
                      ))}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

function WalletButton({
  account,
  active,
  onSelect,
}: {
  account: string
  active: boolean
  onSelect: (account: string | null) => void
}) {
  return (
    <span className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => onSelect(active ? null : account)}
        aria-pressed={active}
        title={
          active
            ? 'Show every whale on the chart'
            : 'Show only this wallet on the chart'
        }
        className={cn(
          'num rounded px-1 text-foreground hover:bg-secondary hover:text-primary',
          active && 'text-primary',
        )}
      >
        {shortAddress(account)}
      </button>
      <a
        href={`${EXPLORER_URL}/address/${account}`}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open ${account} in the explorer`}
        className="text-muted-foreground hover:text-foreground"
      >
        <ExternalLink className="size-3" />
      </a>
    </span>
  )
}

function ReasonTag({ reason }: { reason: WhaleReason }) {
  return (
    <span
      title={REASONS[reason].help}
      className="inline-flex items-center gap-0.5 rounded bg-secondary px-1 py-px text-[10px] text-muted-foreground"
    >
      {reason === 'watchlist' && <Pin className="size-2.5" />}
      {REASONS[reason].label}
    </span>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-[160px] items-center justify-center px-4 text-center text-sm text-muted-foreground">
      {children}
    </div>
  )
}
