# CleanTape Rider — evidence

The bot waits for a clean opening tape: within a coin's first 4–8
trades, 8 or more distinct non-creator buyers, sells at most 2% of
buys, no sell above 0.5 SOL, no creator sell, at least 0.5 SOL real
reserve, price no more than +300% over creation. It stakes 0.3 SOL
once and exits at +100%, at −7%, immediately on a ≥5 SOL sell or a
creator sell, or after 6,000 slots.

Measured on this kit's dev dataset with the kit's sim port using the
shipped files: net +0.066857 SOL against 0 for holding cash; 42 fills,
21 coins, 21 trips, 5 wins, 1.64% max drawdown, 0 rejected, 2 failed.
No-failed-transactions variant +0.057472 SOL; double-fee variant
−0.000861 SOL; a second run reproduced the net exactly. The 20-coin
guardrail is met with one coin to spare.

Caveats, plainly: three coins earn +0.382 SOL and the rest lose about
−0.315 SOL combined, so the edge is concentrated. Earlier sweeps on
this window showed every loosening of the entry filter losing money.
The final window is fresh data; dev profitability is a gate pass, not
a guarantee.
