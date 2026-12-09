import { Link, createFileRoute } from '@tanstack/react-router'
import { ArrowRight, Droplets, Layers, Zap } from 'lucide-react'

import { MarketsTable } from '@/components/dex/markets-table'
import {
  SiteFooter,
  SiteHeader,
  BlockStatus,
} from '@/components/dex/site-header'
import { PairIcon } from '@/components/dex/token-icon'
import { TopMovers } from '@/components/dex/top-movers'
import { Button } from '@/components/ui/button'
import { DEFAULT_PAIR, poolPrice } from '@/lib/dex'
import { formatPrice, formatUsd } from '@/lib/format'
import { useMarket } from '@/lib/use-market'
import { usePoolStats } from '@/lib/use-pool-stats'

export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  const { market, dirs } = useMarket()
  const { tokens, pools } = market
  const stats = usePoolStats()
  const dayVolume = stats.list?.reduce(
    (sum, s) => sum + s.windows['24h'].volumeUsd,
    0,
  )
  const dayPartial = stats.list?.some((s) => s.windows['24h'].partial)
  const deepest = pools.slice(0, 3)

  return (
    <div className="min-h-screen">
      <SiteHeader />

      <section className="grid-glow border-b">
        <div className="mx-auto grid max-w-content gap-10 px-4 py-14 md:py-20 lg:grid-cols-[1.25fr_1fr] lg:items-center">
          <div>
            <BlockStatus className="mb-6 w-fit bg-background/60" />
            <h1 className="font-display text-4xl font-bold leading-[1.05] tracking-tight md:text-6xl">
              Every Koinos market.
              <br />
              <span className="text-primary">One live terminal.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-muted-foreground">
              All {Object.keys(tokens).length} tokens trading in {pools.length}{' '}
              KoinDX liquidity pools, with candlesticks and a trade tape decoded
              from on-chain swaps. Connect Kondor to swap without gas fees.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button size="lg" asChild>
                <Link to="/trade/$pair" params={{ pair: DEFAULT_PAIR }}>
                  Start trading <ArrowRight />
                </Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link to="/pools">
                  <Droplets /> Explore pools
                </Link>
              </Button>
            </div>
            <dl className="mt-10 grid max-w-xl grid-cols-2 gap-6 sm:grid-cols-4">
              <Stat label="Total liquidity" value={formatUsd(market.tvlUsd)} />
              <Stat
                label="Volume (24h)"
                value={
                  dayVolume === undefined
                    ? '…'
                    : `${dayPartial ? '≥' : ''}${formatUsd(dayVolume)}`
                }
              />
              <Stat
                label="Volume (all time)"
                value={formatUsd(market.volumeUsd)}
              />
              <Stat label="Live pools" value={String(pools.length)} />
            </dl>
          </div>

          <div className="grid gap-3">
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              Deepest pools · KOIN {formatUsd(market.koinUsd, false)}
            </p>
            {deepest.map((p) => (
              <Link
                key={p.id}
                to="/trade/$pair"
                params={{ pair: p.slug }}
                className="group flex items-center gap-4 rounded-xl border bg-card/70 p-4 backdrop-blur transition-colors hover:border-primary/50"
              >
                <PairIcon base={tokens[p.base]} quote={tokens[p.quote]} />
                <div className="min-w-0">
                  <div className="font-display font-semibold">
                    {tokens[p.base].symbol}
                    <span className="text-muted-foreground">
                      /{tokens[p.quote].symbol}
                    </span>
                  </div>
                  <div className="num text-sm text-muted-foreground">
                    {formatPrice(poolPrice(p))} {tokens[p.quote].symbol}
                  </div>
                </div>
                <div className="ml-auto text-right">
                  <div className="num text-sm">{formatUsd(p.tvlUsd)}</div>
                  <div className="text-xs text-muted-foreground">liquidity</div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <TopMovers market={market} stats={stats} />

      <MarketsTable market={market} dirs={dirs} stats={stats} />

      <section className="mx-auto grid max-w-content gap-4 px-4 pb-16 md:grid-cols-3">
        <Feature
          icon={<Zap className="size-5" />}
          title="On-chain candlesticks"
          body="Candles and the trade tape are decoded from each pool's swap events on Koinos, from 1 minute to calendar months, using available recent swaps."
        />
        <Feature
          icon={<Layers className="size-5" />}
          title="Every pool on-chain"
          body="Markets come from every KoinDX pair contract with liquidity, so new tokens show up as soon as a pool is seeded."
        />
        <Feature
          icon={<Droplets className="size-5" />}
          title="Feeless with Mana"
          body="Koinos replaces gas with regenerating Mana, so swaps cost nothing beyond the pool fee."
        />
      </section>

      <SiteFooter />
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num mt-1 text-xl font-semibold">{value}</dd>
    </div>
  )
}

function Feature({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode
  title: string
  body: string
}) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="mb-3 inline-flex size-9 items-center justify-center rounded-lg bg-primary/15 text-primary">
        {icon}
      </div>
      <h3 className="font-display font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{body}</p>
    </div>
  )
}
