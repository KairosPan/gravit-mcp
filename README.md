# Gravit

**One wallet, one integration, every financial data tool your agent needs.**

Gravit is an agent-native gateway to financial data, a finance-focused take on the
"OpenRouter for agent tools" idea popularised by [Monid](https://monid.ai). Instead of
wiring an agent to five finance APIs with five keys, five rate limits and five
response formats, you give it Gravit. The agent can then:

1. **discover** tools in plain language ("Apple 10-K", "USD to CNY", "US CPI"),
2. **inspect** a tool's parameters, price, coverage and freshness,
3. **compare** providers that answer the same question,
4. **run** the tool, paying per call from a wallet with spend limits.

It speaks **MCP**, **HTTP** and **CLI**, and ships a `SKILL.md` for Claude Code / Cursor.

> 中文简介：Gravit 是一个为 AI agent 设计的金融数据网关，是"金融版 Monid"。agent 只需接入一次，就能用自然语言发现、比较并调用行情、K 线、SEC 财报、基本面、汇率、加密货币、宏观经济等工具；每次调用按次计费，从带预算上限的钱包里扣款，失败不扣费，30 秒内的重复调用走缓存免费；每次调用都有 run 记录，可按 run_id 免费回查结果。整体仿照 Monid 的形态（发现、比较、调用、钱包、预算控制、run 记录、公开工具目录），但只做金融领域的工具。支持 MCP、HTTP API、命令行和 SKILL.md 四种接入方式。

## Modelled on Monid, specialised for finance

| Monid | Gravit |
|---|---|
| One integration for many data providers | One integration for finance data providers (market data, filings, fundamentals, FX, crypto, macro, news) |
| Discover → Inspect → Compare → Run | `discover` → `inspect` → `compare` → `run` (plus `route` for auto-pick with fallback) |
| Prepaid wallet, pay per call | Local prepaid wallet, per-call prices, charged only on success |
| Controls API (budgets, run caps) | Per-run cap and daily cap (`wallet limits`) |
| Runs / Resources APIs | Every run is stored; `get_run(run_id)` re-reads the full result for free |
| Public Registry | `GET /v1/registry` / `gravit registry`: machine-readable catalogue |
| MCP server, Skill, CLI, HTTP API | Same four: `gravit mcp`, `SKILL.md`, `gravit` CLI, `gravit serve` |
| x402 pay-per-call (USDC) | On the roadmap |

## Tools (v0.1)

| Capability | Tool | Price / call | Source | Notes |
|---|---|---|---|---|
| `equity.quote` | `stooq.quote` | $0.001 | Stooq | delayed / EOD, US/EU/JP |
| `equity.quote` | `yahoo.quote` | $0.002 | Yahoo Finance | global incl. HK & A-shares |
| `equity.history` | `yahoo.history` | $0.003 | Yahoo Finance | 1m to 1mo bars |
| `filings.list` | `sec.filings` | $0.002 | SEC EDGAR | 10-K/10-Q/8-K with links |
| `fundamentals.annual` | `sec.fundamentals` | $0.004 | SEC XBRL | revenue, NI, EPS, BS, CFO |
| `fx.rate` / `fx.history` | `frankfurter.*` | $0.001 / $0.002 | ECB | ~30 currencies incl. CNY |
| `crypto.price` / `crypto.history` | `coingecko.*` | $0.001 / $0.002 | CoinGecko | 10k+ assets |
| `macro.series` / `macro.search` | `fred.*` | $0.002 / $0.001 | FRED | needs `FRED_API_KEY` |
| `reference.symbol_search` | `yahoo.search` | $0.001 | Yahoo Finance | name → ticker, e.g. "Tencent" → 0700.HK |
| `news.headlines` | `yahoo.news` | $0.002 | Yahoo Finance | headlines with tickers & links |
| `company.profile` | `sec.profile` | $0.001 | SEC EDGAR | industry, exchanges, FY end, former names |
| `equity.quote` / `equity.history` | `demo.*` | free | synthetic | offline testing |

Prices are Gravit's per-call list prices charged to the local wallet; the upstream
sources used in v0.1 are free/public. Adding a provider is one small class (see below).

## Quick start

```bash
git clone https://github.com/KairosPan/gravit-mcp && cd gravit-mcp
pip install -e .            # Python 3.10+

gravit discover apple stock price
gravit inspect yahoo.quote
gravit compare equity.quote
gravit run yahoo.quote symbol=AAPL
gravit route equity.quote symbol=0700.HK      # cheapest working provider, auto-fallback
gravit run sec.fundamentals ticker=NVDA years=3
gravit run frankfurter.rate base=USD symbols=CNY,HKD,JPY
gravit wallet            # balance, today's spend, limits
gravit wallet limits --max-per-run 0.01 --daily-limit 2
gravit wallet history    # audit trail: every charge with its args
gravit runs               # recent runs; `gravit runs run_xxx` returns the full stored result
gravit registry           # machine-readable catalogue of every tool
```

A new wallet gets **$1.00** of credit. Every response includes the run id, cost and
remaining balance, so an agent always knows what it just spent.

## Connect an agent

### MCP (Claude Desktop, Claude Code, Cursor...)

```json
{
  "mcpServers": {
    "gravit": { "command": "gravit", "args": ["mcp"] }
  }
}
```

Claude Code: `claude mcp add gravit -- gravit mcp`.
Remote / Streamable HTTP: `gravit mcp --http --port 8403` then point the client at
`http://host:8403/mcp`.

MCP tools: `discover_tools`, `list_capabilities`, `inspect_tool`, `compare_tools`,
`run_tool`, `route`, `get_run`, `list_runs`, `wallet`, `wallet_history`.

### HTTP API

```bash
gravit serve --port 8402          # set GRAVIT_API_KEY to require a bearer token
curl 'localhost:8402/v1/discover?q=bitcoin'
curl -X POST localhost:8402/v1/tools/coingecko.price/run -H 'content-type: application/json' \
     -d '{"args": {"coins": "BTC,ETH"}}'
```

| Method | Path | |
|---|---|---|
| GET | `/v1/discover?q=&capability=` | ranked tools |
| GET | `/v1/capabilities` | capability map |
| GET | `/v1/tools/{id}` | schema, price, alternatives |
| GET | `/v1/compare/{capability}` | side-by-side providers |
| POST | `/v1/tools/{id}/run` | `{"args": {...}}` |
| POST | `/v1/route` | `{"capability": "...", "args": {...}}` |
| GET | `/v1/runs`, `/v1/runs/{run_id}` | past runs; full stored result by id |
| GET | `/v1/registry` | public tool catalogue (no auth) |
| GET | `/v1/wallet`, `/v1/wallet/history` | balance & audit trail |
| POST | `/v1/wallet/limits`, `/v1/wallet/topup` | spend controls |

Errors are JSON with a stable `error` code: `tool_not_found` (404),
`run_not_found` (404), `invalid_arguments` (422), `budget_exceeded` / `insufficient_funds` (402),
`provider_unavailable` (503), `upstream_error` (502). OpenAPI docs live at `/docs`.

### Skill

Point your agent at [`SKILL.md`](SKILL.md).

## Spend controls

* **Per-run cap** (default $0.05): refuses any single tool priced above it.
* **Daily cap** (default $1.00, UTC day).
* **Charge on success only**: validation errors and upstream failures cost nothing.
* **Free cache**: identical calls within 30s return cached data at $0.
* **Stored runs**: failed runs are recorded too (status `failed`, cost $0) so agents can debug.
* **Audit trail**: `wallet history` records tool, args, latency and cost for every run.

## Configuration

| Env var | Purpose |
|---|---|
| `GRAVIT_HOME` | wallet location (default `~/.gravit`) |
| `GRAVIT_API_KEY` | bearer token for the HTTP API |
| `GRAVIT_SEC_USER_AGENT` | SEC requires `"AppName you@example.com"` |
| `FRED_API_KEY` | enables `fred.*` ([free key](https://fred.stlouisfed.org/docs/api/api_key.html)) |
| `COINGECKO_API_KEY` | optional CoinGecko demo key for higher limits |

## Add a provider

```python
from gravit.providers.base import Provider

class MyBroker(Provider):
    name = "mybroker"
    requires_key = "MYBROKER_KEY"      # hidden from discover until set

    def __init__(self, client=None):
        super().__init__(client)
        self.tool("quote", self.quote, capability="equity.quote",
                  title="Real-time quote", description="L1 quote from MyBroker",
                  params={"properties": {"symbol": {"type": "string"}}, "required": ["symbol"]},
                  price_usd=0.005, freshness="real-time")

    def quote(self, symbol):
        return self.get_json("https://api.mybroker.example/quote", {"s": symbol})
```

Register it in `gravit/providers/__init__.py:default_providers`. Tools that share a
`capability` automatically show up in `compare` and `route`.

## Development

```bash
pip install -e '.[dev]'
pytest           # all upstreams are mocked; no network needed
```

## Roadmap

- [ ] x402 / USDC pay-per-call (HTTP 402 challenge) alongside the prepaid wallet
- [ ] Hosted multi-tenant mode: API keys, per-agent wallets, org budgets
- [ ] More providers: Polygon, Alpha Vantage, Tiingo, Tushare / AkShare (A-shares), HKEX disclosures, earnings-call transcripts, options chains
- [ ] Semantic (embedding) discovery and provider reliability scores from live latency/error stats
- [ ] Streaming quotes over MCP resources

## Disclaimer

Gravit is a data-access tool, not investment advice. Yahoo Finance and Stooq
endpoints are unofficial and may change or rate-limit; respect each source's terms.

MIT licensed.
