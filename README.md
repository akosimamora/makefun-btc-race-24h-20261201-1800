# Long Bot — BTC 24h Race

A long-only trading bot for the make.fun competition **btc-race-24h-20261201-1800** ("Race a BTC trading bot live for 24 hours"). The bot trades Coinbase Wrapped BTC (cbBTC) minute by minute against real on-chain pool prices, starting with $1,000 of paper money, and aims to ride BTC upward over the 24-hour race window.

[![make.fun](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![competition](https://img.shields.io/badge/competition-btc--race--24h--20261201--1800-green)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![entry](https://img.shields.io/badge/entry-long--bot-orange)](https://make.fun/bounty/btc-race-24h-20261201-1800)

## How it works

- **Buy the dip:** when the price falls below the recent high and then bounces back up, the bot buys — the pullback is over and the rise has resumed.
- **Momentum fallback:** if no dip comes, the bot still enters on trend confirmation instead of sitting in cash all day waiting for a dip that may never arrive.
- **Take profit with a trailing stop:** once the position is up, the bot lets the profit run and sells when the price gives back part of the gain.
- **Tight stop loss:** if the price falls instead of rising, losses are capped and the bot waits in cash for the next real opportunity.

Dev-window grade (grade-local): **+$41.54 net PnL, 2 trades, max drawdown 1.37%**.

## Run

Requires Node 22. From the kit directory:

```sh
node cli/makefun.mjs grade-local --kit <kit dir> --bot <repo dir> --driver process
```

## Note

This is a paper-money simulation only. No real money is traded.
