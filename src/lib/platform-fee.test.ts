import { describe, expect, it } from 'vitest'

import type { Token } from './dex'
import { platformFee, platformFeeUnits } from './platform-fee'

const token = (id: string, usd: number, decimals = 8): Token => ({
  id,
  symbol: id.toUpperCase(),
  name: id,
  address: id,
  decimals,
  usd,
  supply: null,
  marketCapUsd: null,
  color: '#000',
  logo: null,
  verified: true,
  allowance: true,
})
const koin = token('koin', 0.5)
const rle = token('rle', 0.0001)
const usdt = token('usdt', 1, 6)

describe('KoinFlow fee', () => {
  it('takes 0.25% of the KOIN paid', () => {
    expect(
      platformFeeUnits({
        tokenIn: koin,
        tokenOut: rle,
        koin,
        amountIn: 100_00000000n,
        expectedOut: 1n,
      }),
    ).toBe(25000000n)
  })

  it('takes 0.25% of the expected KOIN received', () => {
    expect(
      platformFeeUnits({
        tokenIn: rle,
        tokenOut: koin,
        koin,
        amountIn: 1n,
        expectedOut: 40_00000000n,
      }),
    ).toBe(10000000n)
  })

  it('values non-KOIN swaps in KOIN at USD prices', () => {
    // 100 USDT = $100 → 0.25% is $0.25 → 0.5 KOIN at $0.50.
    expect(
      platformFee({
        tokenIn: usdt,
        tokenOut: rle,
        koin,
        amountIn: 100,
        expectedOut: 1,
      }),
    ).toBeCloseTo(0.5, 6)
  })

  it('returns null when a non-KOIN swap has no price', () => {
    expect(
      platformFee({
        tokenIn: token('a', 0),
        tokenOut: token('b', 0),
        koin,
        amountIn: 100,
        expectedOut: 1,
      }),
    ).toBeNull()
  })
})
