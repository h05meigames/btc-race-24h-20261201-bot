# btc-race-24h-20261201-bot

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/h05meigames/btc-race-24h-20261201-bot/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/h05meigames/btc-race-24h-20261201-bot/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

Momentum rider for the [BTC trading-bot race on 1-minute bars](https://make.fun/bounty/btc-race-24h-20261201-1800) ($100 pot, 50 paid places). The bot trades Coinbase Wrapped BTC (cbBTC) against USDC, minute by minute, starting from $1,000 of paper money.

## Strategy

On 1-minute bars the price spends most of the day chopping sideways in a
narrow band and then, a few times a day, leans into a sustained multi-hour
drift. Chasing every wiggle pays the ~26 bps round-trip cost over and over;
sitting through the chop pays nothing. This bot does exactly one thing: it
waits for a real drift to show up, rides it, and gets off only when the drift
itself turns.

- **Entry** — the 30-bar (half-hour) log return of the close reaches at
  least +40 bps, and the same 30-bar return with the single largest
  one-bar move inside the window removed still reaches at least +20 bps.
  A half hour of steady climbing is a drift, not a tick — and the
  confirmation keeps one spiking bar from creating the signal on its own.
  The bot then spends all of its cash on the single position (one open
  position, 100% weight).
- **Exit** — the close falls at least 100 bps below the highest close seen
  since the position was filled, and the whole position is sold. That is the
  only exit: no take-profit, no time stop, no fixed stop-loss. While the
  drift keeps making new highs the bot stays in; the moment the market gives
  back 100 bps from the peak the ride is over. The trailing exit doubles as
  the stop-loss, because the peak starts at the entry price.

Why a 100 bps trail: the previous race's 70 bps trail was re-screened
offline on this competition's dev window (1,440 bars, BTC +2.87% end to
end, several sharp intraday pullbacks) and churned itself to −2.89 USDC
over 12 trades — every 70 bps dip knocked it out just before the drift
resumed. Widening the trail to 100 bps keeps the bot on the same rides
through those pullbacks. The 100 bps trail also scored better on the
previous race's flat window (+22.13 vs +10.78 USDC in the same offline
model), so the parameter sits on a broad plateau across two very
different windows rather than being tuned to one of them. A 50 bps trail
was screened too and is far worse on both windows (churn: up to 18
trades, negative on this window).

Why no take-profit: the big moves on these windows run 100–180 bps over
several hours, and capping the ride at a fixed target throws away the part
of the move that pays for the losing rides. The trailing stop lets a winner
run and cuts a loser at roughly the entry price plus fees.

Every decision uses only closes the harness has already sent; the bot is
fully deterministic (no clock, no environment, no randomness).

## Local dev grade

```
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

Dev window (1,440 bars, 24 h): **net PnL +18.496149 USDC, 5 trades,
win rate 0.33, max drawdown 3.24%** — guardrails met (≥ 1 trade,
drawdown ≤ 25%). Dev gate passed (net PnL > 0). L1 regrade reproduced
byte for byte (deterministic). One order was rejected by the replay
(an entry signal on the final batch, which the harness rejects as
after_end); it costs nothing and changes no fill.

## Referral

https://make.fun/r/0ene8b3q
