/**
 * Burn addresses, keyed by the token's contract address. Tokens listed here
 * show a "Burnt supply" row (the burn address's live balance) in the Pool
 * info tab in place of the max supply, and that balance is left out of
 * circulating supply.
 */
export const BURN_ADDRESSES: Record<string, string> = {
  // RLE
  '1Ee4FLRyLWEhmhGZzwiRe82yXtJmq5J7yJ': '1CounterpartyXXXXXXXXXXXXXXXUWLpVr',
}
