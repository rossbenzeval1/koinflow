/**
 * Wallets whose balance doesn't count towards a token's circulating supply
 * (team treasuries, vesting or locked wallets, known burn addresses).
 *
 * Keyed by the token's contract address. Each entry is a Koinos address
 * (starts with `1`) and a short label shown in the Pool info tab. Balances
 * held by the token's own contract are always excluded and don't need listing.
 *
 * Example:
 *   '1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ': [
 *     { address: '1...', label: 'Team treasury' },
 *   ],
 */
export const NON_CIRCULATING: Record<
  string,
  { address: string; label: string }[]
> = {}
