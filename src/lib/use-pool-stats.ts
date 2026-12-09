import { useEffect, useMemo, useState } from 'react'

import type { PoolStats } from '@/lib/dex'
import { getPoolStats } from '@/lib/koindx.functions'

const REFRESH_MS = 60_000
/** Retry sooner while some pools' histories are still loading on the server. */
const PENDING_REFRESH_MS = 12_000

export type PoolStatsState = {
  /** Stats by pool id; null until the first load. */
  byPool: Map<string, PoolStats> | null
  list: PoolStats[] | null
  /** Pools the server hadn't finished reading yet. */
  pending: number
  error: boolean
  retry: () => void
}

/**
 * Rolling 5m/1h/6h/24h stats for every pool. They're time-based, so they load
 * after hydration instead of in the SSR loader.
 */
export function usePoolStats(): PoolStatsState {
  const [list, setList] = useState<PoolStats[] | null>(null)
  const [pending, setPending] = useState(0)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () =>
      getPoolStats()
        .then((s) => {
          if (!alive) return
          setList(s.pools)
          setPending(s.pending)
          setError(false)
          timer = setTimeout(
            load,
            s.pending > 0 ? PENDING_REFRESH_MS : REFRESH_MS,
          )
        })
        .catch(() => {
          if (!alive) return
          setError(true)
          timer = setTimeout(load, REFRESH_MS)
        })
    void load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [attempt])

  const byPool = useMemo(
    () => (list ? new Map(list.map((s) => [s.pool, s])) : null),
    [list],
  )

  return {
    byPool,
    list,
    pending,
    error,
    retry: () => {
      setError(false)
      setAttempt((a) => a + 1)
    },
  }
}
