// long-ride: a long-only BTC bot for the 24h race btc-race-24h-20261201-1800.
//
// Market view (Bosku, 2 Dec 05:31 WIB): "Buat bot long" — BTC is expected to
// rise during the race window. So this bot is built to be LONG: get invested
// and ride the rise up, instead of sitting in cash waiting for a perfect dip.
//
// How it trades, in plain words:
//   1. Dip-buy: when the price has fallen at least 100 bps below the session
//      peak and then closes back up at least 25 bps off the dip's bottom
//      (the pullback ended, the rise resumed), buy the full $1,000.
//   2. Momentum fallback: if we are still flat and the short trend line
//      (12-bar average) sits above the long one (48-bar) with the price
//      above the short line, buy the full $1,000 instead of waiting for a
//      dip that may never come. The race needs at least 1 trade, and a long
//      bot that never buys scores exactly 0. (Only used before the first
//      exit; after an exit, re-entries are dip-only.)
//   3. Re-entries after an exit need a deeper dip (200 bps below the peak),
//      so the bot does not churn back into the same top it just sold.
//   4. Exits: a trailing stop sells everything once the position is up
//      200 bps and then gives back 80 bps; a stop loss sells at -150 bps.
//      At most one sell per reply, so a bar never pays stacked price impact.
//   5. If the price falls instead of rising: the trend filter blocks new
//      momentum buys, the stop loss caps each loss at -150 bps, and the bot
//      waits in cash for the next real dip.
//
// Design notes (from the dev window, 30 Nov 18:00 UTC -> 1 Dec 18:00 UTC):
//   - The window grinds up +2.9% with tiny 1-minute moves (max 52 bps) and
//     a max pullback of ~194 bps from the running peak. A dip threshold of
//     2% would never fire here; 100 bps catches the real pullbacks.
//   - A full-size round trip costs ~26 bps all-in, so exits target moves
//     far above that (trailing stop arms at +200 bps).

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// ---- Strategy parameters (all in basis points unless stated) ----
const DIP_BPS = 100; // dip below session peak that arms a dip-buy
const DIP_REENTRY_BPS = 200; // deeper dip required after an exit
const BOUNCE_CONFIRM_BPS = 25; // close must recover this far off the trough
const STILL_DIP_BPS = 50; // give up the armed dip if price is back within this of the peak
const EMA_FAST = 12;
const EMA_SLOW = 48;
const TRAIL_ARM_BPS = 200; // trailing stop arms once the position is up this far
const TRAIL_GIVEBACK_BPS = 120; // ...and sells if it gives back this far from its peak
const SL_BPS = 150; // stop loss from the entry price
const COOLDOWN_BARS = 20; // bars to wait after an exit before a new entry
const MAX_SLIPPAGE_BPS = 300;

const BPS = 10000;

let priceScale = 5;
let emaFast = 0;
let emaSlow = 0;
let haveEma = false;
let sessionPeak = 0;
let armed = false;
let trough = 0;
let exits = 0;
let cooldownUntil = -1;
let entryPrice = 0;
let peakSinceEntry = 0;

function emaUpdate(prev: number, close: number, n: number): number {
  const k = 2 / (n + 1);
  return close * k + prev * (1 - k);
}

function buyAll(state: BarsState) {
  return [
    {
      side: 'buy' as const,
      symbol: SYMBOL,
      notional_quote_units: state.cash.toString(),
      max_slippage_bps: MAX_SLIPPAGE_BPS,
    },
  ];
}

function sellAll(state: BarsState) {
  const pos = state.positions.get(SYMBOL);
  if (pos === undefined || pos.qty === 0n) return [];
  return [
    {
      side: 'sell' as const,
      symbol: SYMBOL,
      qty: pos.qty.toString(),
      max_slippage_bps: MAX_SLIPPAGE_BPS,
    },
  ];
}

await runBars({
  onHello(state) {
    const sym = state.symbols.get(SYMBOL);
    if (sym !== undefined) priceScale = sym.price_scale;
  },

  onBatch(state: BarsState, batch: Batch) {
    // Fold in the fills of the orders decided on the previous batch.
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      if (fill.side === 'buy') {
        entryPrice = Number(fill.price) / 10 ** priceScale;
        peakSinceEntry = entryPrice;
      } else {
        entryPrice = 0;
        peakSinceEntry = 0;
        exits += 1;
        cooldownUntil = state.seq + COOLDOWN_BARS;
      }
    }

    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c) / 10 ** priceScale;

    // Indicators update on every bar, warm-up included, so the history is
    // ready when trading opens.
    if (!haveEma) {
      emaFast = close;
      emaSlow = close;
      haveEma = true;
    } else {
      emaFast = emaUpdate(emaFast, close, EMA_FAST);
      emaSlow = emaUpdate(emaSlow, close, EMA_SLOW);
    }
    if (close > sessionPeak) sessionPeak = close;

    // Warm-up batches: any order decided on one is rejected, so stay quiet.
    if (state.warmingUp) return [];

    const pos = state.positions.get(SYMBOL);
    const holding = pos !== undefined && pos.qty > 0n;

    // ---- Manage an open position ----
    if (holding && entryPrice > 0) {
      if (close > peakSinceEntry) peakSinceEntry = close;
      const gainBps = ((close - entryPrice) / entryPrice) * BPS;
      const peakGainBps = ((peakSinceEntry - entryPrice) / entryPrice) * BPS;
      // Trailing stop: lock in the ride once it is up, sell on giveback.
      if (peakGainBps >= TRAIL_ARM_BPS && peakGainBps - gainBps >= TRAIL_GIVEBACK_BPS) {
        return sellAll(state);
      }
      // Stop loss: the rise did not come; cap the loss and wait in cash.
      if (gainBps <= -SL_BPS) {
        return sellAll(state);
      }
      return [];
    }

    // ---- Flat: look for an entry ----
    if (state.seq <= cooldownUntil) return [];

    const dropBps = ((sessionPeak - close) / sessionPeak) * BPS;
    const momentumOk = emaFast > emaSlow && close > emaFast;
    const dipNeed = exits === 0 ? DIP_BPS : DIP_REENTRY_BPS;

    if (!armed) {
      if (dropBps >= dipNeed) {
        armed = true;
        trough = close;
        return [];
      }
      // Momentum fallback: get invested on trend confirmation instead of
      // waiting all day for a dip that may never come. Only before the
      // first exit, so we never chase back into a top we just sold.
      if (exits === 0 && momentumOk) {
        return buyAll(state);
      }
      return [];
    }

    // Armed on a dip: follow the bottom down while it keeps falling.
    if (close < trough) {
      trough = close;
      return [];
    }
    // The dip evaporated (price recovered most of the way): stand down.
    if (dropBps < STILL_DIP_BPS) {
      armed = false;
      return [];
    }
    // Bounce confirmed: the pullback ended, the rise resumed — buy.
    const bounceBps = ((close - trough) / trough) * BPS;
    if (bounceBps >= BOUNCE_CONFIRM_BPS) {
      armed = false;
      return buyAll(state);
    }
    if (exits === 0 && momentumOk) {
      armed = false;
      return buyAll(state);
    }
    return [];
  },
});
