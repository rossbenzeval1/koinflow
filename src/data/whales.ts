/**
 * Wallets to always track as whales on a token's charts, even when they
 * haven't swapped recently. Paste Koinos addresses (they start with `1`) into
 * the token's list; anything that isn't a valid address is ignored.
 *
 * Wallets that swap big in the pool are detected automatically, so these
 * lists only need the ones you want pinned (team wallets, known holders, etc).
 */
export const RLE_WHALES: string[] = ["14g8UNe8NP2Z6EpET6U5oUP7UrU5usK8s2"];

export const KURT_WHALES: string[] = [];
