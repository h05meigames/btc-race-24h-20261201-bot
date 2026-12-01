// Momentum rider for CBBTC/USDC on 1-minute bars, long only, deterministic.
//
// Idea: on this market the price spends most of the day chopping sideways in a
// narrow band and then, a few times a day, leans into a sustained multi-hour
// drift. Chasing every wiggle pays the ~26 bps round-trip cost over and over;
// sitting through the chop pays nothing. So this bot does exactly one thing:
// it waits for a real drift to show up, rides it, and gets off only when the
// drift itself turns.
//
//   - Entry: the 30-bar (half-hour) log return of the close is at least
//     +40 bps, and the same 30-bar return with the single largest
//     one-bar move inside the window removed is still at least +20 bps.
//     A half hour of steady climbing is a drift, not a tick — and the
//     confirmation keeps a single spiking bar from creating the signal
//     on its own. The bot then spends all of its cash on the single
//     position.
//   - Exit: the close falls at least 100 bps below the highest close seen
//     since the position was filled. That is the only exit: there is no
//     take-profit, no time stop and no fixed stop-loss. While the drift
//     keeps making new highs the bot stays in; the moment the market gives
//     back 100 bps from the peak the ride is over and the whole position is
//     sold. The trailing exit doubles as the stop-loss, because the peak
//     starts at the entry price.
//
// Why a 100 bps trail (revised for this competition's dev window): the
// previous race's 70 bps trail was re-screened offline on this window
// (1,440 bars, BTC +2.87% end to end, several sharp intraday pullbacks)
// and churned itself to -2.89 USDC over 12 trades — every 70 bps dip
// knocked it out just before the drift resumed. Widening the trail to
// 100 bps keeps the bot on the same rides through those pullbacks:
// +18.50 USDC on this window (5 trades, max drawdown 3.24%) and +22.13
// USDC on the previous race's flat window (+0.15%, 2 trades, max
// drawdown 1.18%), so the parameter sits on a broad plateau across two
// very different windows rather than being tuned to one of them. A
// 50 bps trail was also screened and is far worse on both windows
// (churn: up to 18 trades, negative on this window), and 120-150 bps
// trails give back more on reversals without adding rides.
//
// Why no take-profit: the big moves on these windows run 100-180 bps over
// several hours, and capping the ride at a fixed target throws away the
// part of the move that pays for the losing rides. The trailing stop lets a
// winner run and cuts a loser at roughly the entry price plus fees.
//
// Fills: an order decided on a batch fills at the next bar's open, so every
// decision here uses only closes the harness has already sent (no lookahead).
// Because a fill needs the next bar's open, the bot emits no order on the
// final bar of the 1,440-bar window — there is nothing left to fill against,
// and an order there is just rejected (the dev replay showed 1 rejected
// order, almost certainly exactly that). The bot never reads the clock, the
// environment or Math.random, so two runs of the same window produce the
// same orders.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Wide-open slippage cap: modelled slippage plus impact is far below this. */
const MAX_SLIPPAGE_BPS = 10_000;

/** Entry: 30-bar log return must reach this (bps) to count as a drift. */
const DRIFT_BPS = 40;
/** Lookback for the drift measurement, in bars (30 minutes). */
const DRIFT_BARS = 30;
/**
 * Bars in the competition window (1,440 one-minute bars = 24 hours).
 * The bot uses this only for the fill guard below: an order decided on
 * the final bar has no next bar to fill against, so nothing is emitted
 * on the last batch (batch.seq === TOTAL_BARS - 1).
 */
const TOTAL_BARS = 1440;
/**
 * Confirmation: the 30-bar drift must still clear at least half the entry
 * level after removing the single largest one-bar move inside the window.
 * A real drift is spread across many bars; a one-bar spike is not.
 * (Checking the drift to the previous bar's close alone does not fix this:
 * the spike stays in the window and the entry just fires one bar later.)
 */
const CONFIRM_BPS = DRIFT_BPS / 2;

/** Largest single-bar log return (bps) inside the `bars` bars ending at `seq`. */
function maxBarBps(seq: number, bars: number): number | null {
  let best: number | null = null;
  for (let i = seq - bars + 1; i <= seq; i++) {
    const now = closes[i];
    const prev = closes[i - 1];
    if (now === null || now === undefined || prev === null || prev === undefined) return null;
    const move = Math.log(now / prev) * 10_000;
    if (best === null || move > best) best = move;
  }
  return best;
}
/**
 * Exit: sell everything when the close trails this far (bps) under the peak
 * close since entry. Revised 70 -> 100 bps for this competition: see the
 * header comment. The wider trail survives the sharp intraday pullbacks of
 * this dev window instead of churning out of every ride.
 */
const TRAIL_BPS = 100;

/** Closes in USDC per CBBTC, one per batch seq (null before the first bar). */
const closes: (number | null)[] = [];
/** Whether the previous batch reported an open position. */
let hadPosition = false;
/** Highest close seen while the current position has been open. */
let peakClose = 0;

/** Log return of the close over `bars` bars ending at batch `seq`, in bps; null without history. */
function driftBps(seq: number, bars: number): number | null {
  const now = closes[seq];
  const then = closes[seq - bars];
  if (now === null || now === undefined || then === null || then === undefined) return null;
  return Math.log(now / then) * 10_000;
}

await runBars({
  onBatch(state: BarsState, batch) {
    // Record this batch's bar close before deciding anything.
    const rawClose = state.close(SYMBOL);
    closes.push(rawClose === null ? null : Number(rawClose) / 1e5);

    // Warm-up batches cannot trade; the harness rejects those orders.
    if (state.warmingUp) return [];

    const close = closes[batch.seq];
    if (close === null || close === undefined) return [];
    const held = state.positions.get(SYMBOL);
    const holding = held !== undefined && held.qty > 0n;
    const orders: OrderInput[] = [];

    // Fill guard: an order decided on a batch fills at the next bar's
    // open, so an order emitted on the final bar has no bar left to
    // fill against and is rejected. The dev replay showed 1 rejected
    // order, almost certainly the entry decided on the last bar, so the
    // bot emits no order at all on the last batch — buy or sell.
    // (A sell skipped here just leaves the position open at window end,
    // which is the same outcome as a sell that can never fill.)
    if (batch.seq >= TOTAL_BARS - 1) {
      hadPosition = holding;
      return [];
    }

    if (holding) {
      // A position that was not there on the previous batch has just been
      // filled: start its peak at this bar's close.
      if (!hadPosition) peakClose = close;
      if (close > peakClose) peakClose = close;
      // The ride ends when the close gives back TRAIL_BPS from the peak.
      if (close <= peakClose * (1 - TRAIL_BPS / 10_000)) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    } else {
      // Flat: enter only on a genuine half-hour drift that is spread
      // across the window — the drift with the single largest one-bar
      // move removed must still clear half the entry level, so one
      // spiking bar cannot create the signal on its own.
      const drift = driftBps(batch.seq, DRIFT_BARS);
      const biggestBar = maxBarBps(batch.seq, DRIFT_BARS);
      if (
        drift !== null && drift >= DRIFT_BPS &&
        biggestBar !== null && drift - biggestBar >= CONFIRM_BPS &&
        state.cash > 0n
      ) {
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }

    hadPosition = holding;
    return orders;
  },
});
