---
name: gravit
description: Get financial data (stock quotes, OHLCV history, SEC filings, reported fundamentals, FX rates, crypto prices, macro series) through the Gravit gateway with per-call pricing and a spend-limited wallet.
---

# Gravit: financial data for agents

Use Gravit whenever you need market or company data. Do not guess numbers.

## Setup (once)

```bash
pip install git+https://github.com/KairosPan/gravit-mcp
gravit wallet          # confirms install, shows balance and limits
```

## Workflow

1. Find a tool: `gravit discover <what you need in plain words>`
2. Check its arguments and price: `gravit inspect <tool_id>`
3. Optional: `gravit compare <capability>` to pick between providers.
4. Run it: `gravit run <tool_id> key=value ...`
   or let Gravit pick and fall back: `gravit route <capability> key=value ...`

All output is JSON. Each result includes `cost_usd` and the remaining `wallet` balance.

## Common calls

| Need | Command |
|---|---|
| Name to ticker | `gravit run yahoo.search query="Kweichow Moutai"` |
| Stock quote | `gravit route equity.quote symbol=AAPL` (HK: `0700.HK`, Shanghai: `600519.SS`) |
| Price history | `gravit run yahoo.history symbol=MSFT range=6mo interval=1d` |
| News | `gravit run yahoo.news query=NVDA limit=5` |
| Company profile | `gravit run sec.profile ticker=AAPL` |
| Latest 10-K / 8-K | `gravit run sec.filings ticker=TSLA form=10-K limit=3` |
| Revenue, EPS, balance sheet | `gravit run sec.fundamentals ticker=NVDA years=4` |
| FX | `gravit run frankfurter.rate base=USD symbols=CNY,EUR` |
| Crypto | `gravit run coingecko.price coins=BTC,ETH,SOL` |
| Macro (needs FRED_API_KEY) | `gravit run fred.series series_id=CPIAUCSL limit=12` |

## Rules

- Check `gravit wallet` before batches of more than ~20 calls.
- If you get `budget_exceeded` or `insufficient_funds`, stop and tell the user. Never raise limits yourself.
- Repeating the same call within 30 seconds is free (cached), and `gravit runs <run_id>` re-reads any past result for free.
- Always cite the tool id and `as_of` / `date` fields when you report numbers.
