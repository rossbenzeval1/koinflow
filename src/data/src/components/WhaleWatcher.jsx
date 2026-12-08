import { useEffect, useState } from "react";
import { WHALES } from "../data/whales";

export default function WhaleWatcher({ token }) {
  const [balances, setBalances] = useState([]);

  async function loadBalances() {
    const whaleAddresses = WHALES[token] || [];
    const results = [];

    for (const addr of whaleAddresses) {
      try {
        const res = await fetch(`https://api.koinosblocks.com/account/${addr}`);
        const data = await res.json();
        results.push({ addr, data });
      } catch (e) {
        results.push({ addr, error: true });
      }
    }

    setBalances(results);
  }

  useEffect(() => {
    loadBalances();
    const interval = setInterval(loadBalances, 5000);
    return () => clearInterval(interval);
  }, [token]);

  return (
    <div style={{
      padding: "12px",
      background: "#111",
      borderRadius: "8px",
      color: "white",
      width: "260px",
      border: "1px solid #333"
    }}>
      <h3 style={{ marginTop: 0 }}>🐋 Whale Watch: {token}</h3>

      {balances.map((w, i) => (
        <div key={i} style={{ marginBottom: "10px" }}>
          <strong>{w.addr}</strong>
          {w.error ? (
            <div>Error loading</div>
          ) : (
            <>
              <div>Balance: {w.data.balance}</div>
              <div>RLE: {w.data.rle_balance}</div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
