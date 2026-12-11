// CleanTape Rider — deterministic pump.fun paper bot for the 6h sprint.
//
// The traded setup is deliberately rare: a new coin whose opening tape is
// already broad and one-sided. A coin qualifies only inside its first
// 4-8 trades, with 8+ distinct non-creator buyers, sells no more than 2%
// of buys by SOL, no sell larger than 0.5 SOL, a creator who has not
// sold, 0.5 SOL or more of real reserve, and price at most +300% over
// creation. Stake is 0.3 SOL, once per coin, never twice.
//
// Positions leave on fixed rules only: +100% take-profit, -7% stop, an
// instant exit if a 5 SOL sell lands or the creator sells, or after
// 6,000 slots. On the kit dev window this geometry finished net
// positive while momentum, reversion and sniper house pilots lost
// heavily; a few doublers carry the result (see STRATEGY.md).
//
// Pure and deterministic: no clock, no randomness, no I/O, bigint math.

import { BPS, type Batch, type Bot, type BotState, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  firstTrade: number;
  lastTrade: number;
  maxAgeSlots: number;
  sellShareBps: number;
  buyersNeeded: number;
  bigSellCap: bigint;
  runupCapBps: number;
  reserveFloor: bigint;
  stake: bigint;
  smallestBuy: bigint;
  slippageBps: number;
  takeProfitBps: number;
  stopBps: number;
  rugSell: bigint;
  holdCapSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  firstTrade: 4,
  lastTrade: 8,
  maxAgeSlots: 3000,
  sellShareBps: 200,
  buyersNeeded: 8,
  bigSellCap: 500_000_000n,
  runupCapBps: 30_000,
  reserveFloor: 500_000_000n,
  stake: 300_000_000n,
  smallestBuy: 20_000_000n,
  slippageBps: 1500,
  takeProfitBps: 10_000,
  stopBps: 700,
  rugSell: 5_000_000_000n,
  holdCapSlots: 6000,
};

const CURVE_FEE_BPS = 125n;

function exitValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * CURVE_FEE_BPS + BPS - 1n) / BPS;
}

interface Coin {
  creator: Pubkey;
  createdSlot: number;
  startVq: bigint;
  startVt: bigint;
  trades: number;
  buySol: bigint;
  sellSol: bigint;
  buyers: Set<Pubkey>;
  maxSell: bigint;
  creatorSellSol: bigint;
  latestBatchMaxSell: bigint;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const coins = new Map<Pubkey, Coin>();
  const openedAt = new Map<Pubkey, number>();
  const used = new Set<Pubkey>();

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      for (const c of coins.values()) c.latestBatchMaxSell = 0n;
      for (const e of batch.events) {
        if (e.event === 'CreateEvent' && !coins.has(e.mint)) {
          coins.set(e.mint, {
            creator: e.creator,
            createdSlot: batch.slot,
            startVq: BigInt(e.virtual_quote_reserves),
            startVt: BigInt(e.virtual_token_reserves),
            trades: 0,
            buySol: 0n,
            sellSol: 0n,
            buyers: new Set(),
            maxSell: 0n,
            creatorSellSol: 0n,
            latestBatchMaxSell: 0n,
          });
        } else if (e.event === 'TradeEvent') {
          const c = coins.get(e.mint);
          if (!c) continue;
          const sol = BigInt(e.sol_amount);
          c.trades += 1;
          if (e.is_buy) {
            c.buySol += sol;
            if (e.user !== c.creator) c.buyers.add(e.user);
          } else {
            c.sellSol += sol;
            if (sol > c.maxSell) c.maxSell = sol;
            if (sol > c.latestBatchMaxSell) c.latestBatchMaxSell = sol;
            if (e.user === c.creator) c.creatorSellSol += sol;
          }
        }
      }

      const orders: OrderInput[] = [];
      const pending = new Set<Pubkey>();
      for (const po of state.pending.values()) pending.add(po.order.mint);

      for (const [mint, pos] of state.positions) {
        if (pos.token_amount <= 0n || pending.has(mint)) continue;
        const curve = state.curves.get(mint);
        const opened = openedAt.get(mint);
        if (!curve || opened === undefined) continue;
        const value = exitValue(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves);
        const c = coins.get(mint);
        const leave =
          value * BPS >= pos.cost_lamports * (BPS + BigInt(p.takeProfitBps)) ||
          value * BPS <= pos.cost_lamports * (BPS - BigInt(p.stopBps)) ||
          (c !== undefined && c.latestBatchMaxSell >= p.rugSell) ||
          (c !== undefined && c.creatorSellSol > 0n) ||
          batch.slot - opened >= p.holdCapSlots;
        if (leave) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
          pending.add(mint);
        }
      }

      if (state.committedPositionCount() < state.hello.caps.max_open_positions) {
        for (const [mint, c] of coins) {
          if (orders.length >= state.hello.caps.max_orders_per_batch) break;
          if (used.has(mint) || pending.has(mint) || state.positions.has(mint)) continue;
          if (c.trades < p.firstTrade || c.trades > p.lastTrade) continue;
          if (batch.slot - c.createdSlot > p.maxAgeSlots) continue;
          if (c.sellSol * BPS > c.buySol * BigInt(p.sellShareBps)) continue;
          if (c.buyers.size < p.buyersNeeded) continue;
          if (c.maxSell > p.bigSellCap || c.creatorSellSol > 0n) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete || curve.real_quote_reserves < p.reserveFloor) continue;
          const now = curve.virtual_quote_reserves * c.startVt;
          const then = curve.virtual_token_reserves * c.startVq;
          if (now < then || now * BPS > then * (BPS + BigInt(p.runupCapBps))) continue;
          const cap = state.maxBuyLamports(mint);
          const amount = p.stake < cap ? p.stake : cap;
          if (amount < p.smallestBuy) continue;
          if (state.freeCashLamports() < amount + state.txFeeLamports()) continue;
          orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.slippageBps });
          openedAt.set(mint, batch.slot);
          used.add(mint);
          pending.add(mint);
          if (state.committedPositionCount() + 1 >= state.hello.caps.max_open_positions) break;
        }
      }

      for (const mint of [...openedAt.keys()]) {
        if (!state.positions.has(mint) && !pending.has(mint)) openedAt.delete(mint);
      }
      return orders;
    },
  };
}
