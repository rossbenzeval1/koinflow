import { describe, expect, it } from "vitest";
import type { Pool, Token, Trade } from "./dex";
import {
  findWhales,
  tracksWhales,
  whaleMarkers,
  KURT_ADDRESS,
  RLE_ADDRESS,
} from "./whales";

const token = (id: string, usd: number, address = id) =>
  ({ id, symbol: id, usd, address }) as unknown as Token;
const pool = { baseReserve: 1000 } as Pool;
let n = 0;
const trade = (
  account: string,
  amount: number,
  side: Trade["side"] = "buy",
  time = 0,
): Trade => ({
  id: `${n++}`,
  tx: "tx",
  time,
  side,
  price: 1,
  mid: 1,
  amount,
  account,
});

describe("whales", () => {
  it("only tracks pools with RLE or KURT", () => {
    expect(tracksWhales(token("KURT", 0, KURT_ADDRESS), token("KOIN", 1))).toBe(
      true,
    );
    expect(tracksWhales(token("RLE", 0, RLE_ADDRESS), token("KOIN", 1))).toBe(
      true,
    );
    expect(tracksWhales(token("KOIN", 1), token("VHP", 1))).toBe(false);
  });

  it("finds volume, big-swap and pinned whales", () => {
    const trades = [
      trade("vol", 6000),
      trade("vol", 6000, "sell"),
      trade("big", 25),
      trade("small", 5),
    ];
    const whales = findWhales(trades, pool, token("B", 1), token("Q", 1), [
      "pinned",
    ]);
    const byId = Object.fromEntries(whales.map((w) => [w.account, w]));
    expect(Object.keys(byId).sort()).toEqual(["big", "pinned", "vol"]);
    expect(byId.vol.reasons).toContain("volume");
    expect(byId.vol.bought - byId.vol.sold).toBe(0);
    expect(byId.big.reasons).toEqual(["size"]);
    expect(byId.pinned).toMatchObject({ reasons: ["watchlist"], swaps: 0 });
    expect(whales[0].account).toBe("vol");
  });

  it("groups whale swaps per candle and side", () => {
    const trades = [
      trade("w", 10, "buy", 60_000),
      trade("w", 5, "buy", 90_000),
      trade("w", 2, "sell", 90_000),
      trade("x", 99, "buy", 60_000),
    ];
    expect(whaleMarkers(trades, new Set(["w"]), "1m")).toEqual([
      { time: 60, side: "buy", amount: 15, swaps: 2 },
      { time: 60, side: "sell", amount: 2, swaps: 1 },
    ]);
  });
});
