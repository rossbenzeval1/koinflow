import type { Token } from '@/lib/dex'

/** KoinFlow's fee on every swap, in basis points (0.25%), always paid in KOIN. */
export const PLATFORM_FEE_BPS = 25n
/** Wallet that receives the KoinFlow swap fee. */
export const PLATFORM_FEE_WALLET = '1MM7WvDftKbpvNz59YhbwHxuibSuGpdK8D'

/**
 * KoinFlow fee for a swap, in KOIN base units (8 decimals).
 *
 * - KOIN in: 0.25% of the KOIN paid.
 * - KOIN out: 0.25% of the expected KOIN received. That's always below the
 *   slippage-protected minimum, so the swap's own output covers it.
 * - Neither side KOIN: 0.25% of the trade's USD value, converted to KOIN at
 *   the market's USD prices. Null when there's no price to value it with.
 */
export function platformFeeUnits(opts: {
  tokenIn: Token
  tokenOut: Token
  koin: Token
  amountIn: bigint
  expectedOut: bigint
}): bigint | null {
  const { tokenIn, tokenOut, koin, amountIn, expectedOut } = opts
  if (tokenIn.id === koin.id) return (amountIn * PLATFORM_FEE_BPS) / 10_000n
  if (tokenOut.id === koin.id) return (expectedOut * PLATFORM_FEE_BPS) / 10_000n
  if (!(koin.usd > 0)) return null
  const usd =
    tokenIn.usd > 0
      ? (Number(amountIn) / 10 ** tokenIn.decimals) * tokenIn.usd
      : tokenOut.usd > 0
        ? (Number(expectedOut) / 10 ** tokenOut.decimals) * tokenOut.usd
        : null
  if (usd === null || !Number.isFinite(usd)) return null
  const koinAmount = (usd / koin.usd) * (Number(PLATFORM_FEE_BPS) / 10_000)
  return BigInt(Math.floor(koinAmount * 10 ** koin.decimals))
}

/** The same fee in whole KOIN, for display before signing. */
export function platformFee(opts: {
  tokenIn: Token
  tokenOut: Token
  koin: Token
  amountIn: number
  expectedOut: number
}): number | null {
  const { tokenIn, tokenOut, koin, amountIn, expectedOut } = opts
  const toUnits = (n: number, d: number) =>
    BigInt(Math.floor(Math.max(0, n) * 10 ** d))
  const units = platformFeeUnits({
    tokenIn,
    tokenOut,
    koin,
    amountIn: toUnits(amountIn, tokenIn.decimals),
    expectedOut: toUnits(expectedOut, tokenOut.decimals),
  })
  return units === null ? null : Number(units) / 10 ** koin.decimals
}
