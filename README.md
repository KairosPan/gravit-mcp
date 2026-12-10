# gravit-mcp

gravit's services as one MCP server, for any agent.

[gravit-agent](https://github.com/KairosPan/gravit-agent) holds both the dsh agent in the face and the
services it reads and trades through. This repository is a copy of the services half, without the agent: the
Market and the Account, copied from gravit-agent with their history, and one MCP server, `gravit-mcp`, that
mounts them so that **any** agent can use them: Claude Code, Codex, Cursor. gravit-agent itself is left as
it is.

> 中文：gravit-agent 里既有 face 中的 dsh agent，也有它用的各种 service。这个仓库把 service 这一半
> （Market 行情服务和 Account 账户服务）连同 git 历史复制了一份出来，不含 agent，再加一个统一的
> MCP server `gravit-mcp`，任何 agent（Claude Code、Codex、Cursor）都能连上来用。gravit-agent 仓库保持不变。

```
                ┌─────────────── gravit-mcp (one MCP server) ───────────────┐
 Claude Code ─┐ │  gravit_status                                            │
 Codex ───────┼─┤  market_*     ──stdio──▶ market/src/mcp.ts  ──▶ Market   :4821 │
 dsh (face) ──┘ │  portfolio_*  ──stdio──▶ account/…/mcp.ts ──▶ Account  :4820 │
                │  memory_*     ──stdio──▶ gravit-memory (optional)          │
                └───────────────────────────────────────────────────────────┘
```

## What an agent gets

| Family | Service | What it is |
|---|---|---|
| `market_*` (7 tools) | [`market/`](market/README.md) | keyless public reads: explore, quotes, candles, book, option chains; US shares, A shares (Tencent, AKShare, iFinD 问财), Hong Kong, Korea, Taiwan, world indices, crypto, prediction markets, Ornn compute indices. Every one a read. |
| `portfolio_*` (20 reads, 14 more with writes) | [`account/`](account/README.md) | the Account's seat: holdings, history, statements, a connected venue's own bars and book; with writes on, paper orders, held to the limits the owner signed for this seat. |
| `memory_*` (7 tools) | [gravit-memory](https://github.com/KairosPan/gravit-memory) | the owner's record of decisions and lessons, mounted when `GRAVIT_MEMORY_DIR` names an install. |
| `gravit_status` | the hub | which services are up, which are down and how to start them. |

## Run it

Node `^22.19.0` or `>=24.0.0`.

```bash
git clone https://github.com/KairosPan/gravit-mcp && cd gravit-mcp
npm run setup            # npm ci here, in market/ and in account/
npm run market           # 127.0.0.1:4821  (terminal 1)
npm run account          # 127.0.0.1:4820  (terminal 2; prints the pairing code)
node bin/gravit-mcp.mjs --list   # what an agent would see
```

These are the same services gravit-agent runs, on the same ports, so run one Market and one Account per
machine: from this repo or from gravit-agent, not both. Every agent then shares them.

## Connect an agent

**Claude Code**

```bash
claude mcp add gravit -- node /path/to/gravit-mcp/bin/gravit-mcp.mjs
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.gravit]
command = "node"
args = ["/path/to/gravit-mcp/bin/gravit-mcp.mjs"]
```

**Any MCP client over HTTP**: `node bin/gravit-mcp.mjs --http 4822`, then `http://127.0.0.1:4822/mcp`
(loopback only; a request carrying a browser `Origin` is refused).

## Writes and the seat

The seat (`portfolio_*`) holds its own key, made the first time it runs and kept in the Account's home
(`~/.buyer-agent-demo/seats/<name>.json`). gravit-mcp's seat is named `gravit-mcp` (`GRAVIT_SEAT` to change
it), so the owner grants it separately from the face's `gravit` seat, at the face's Account › Agents. Until
the owner grants it, it may do nothing.

Writes (orders, payments, words to the owner) are **off by default**: the hub serves only tools their
service marks read-only. `--writes` (or `GRAVIT_WRITES=1`) serves them too. Even then every write is
signed with the seat's key, held to the owner's limits and the Account's own card, on paper venues only.
The face's Gate 2 card exists only in the face; outside it, the client's own approval (Claude Code's
permission prompt, Codex's approval mode) stands in its place, so turn writes on only for a client that asks
before each call.

## Configuration

| Variable | Default | |
|---|---|---|
| `GRAVIT_MARKET_URL` | `http://127.0.0.1:4821` | the Market the market tools read |
| `GRAVIT_ACCOUNT_URL` | `http://127.0.0.1:4820` | the Account the seat talks to |
| `GRAVIT_SEAT` | `gravit-mcp` | the seat's name (its key file and its grant) |
| `GRAVIT_WRITES` | off | `1` serves the seat's writes |
| `GRAVIT_MEMORY_DIR` | none | a built gravit-memory install; mounts `memory_*` |
| `GRAVIT_MEMORY_HOME` / `GRAVIT_MEMORY_AS` | `~/.gravit-memory` / `gravit` | the memory's home and the agent it runs as |
| `GRAVIT_MARKET=0` / `GRAVIT_ACCOUNT=0` | on | leave a service out |
| `GRAVIT_MARKET_DIR` / `GRAVIT_ACCOUNT_DIR` | this repo's | another install of a service |

A service's child gets an allowlisted environment (PATH, HOME, locale, temp dirs, TLS roots, proxies) plus
its own variables: no key from the agent's shell reaches a service. iFinD's token stays the Market's own
(`.env.ifind` at this repo's root, read by `npm run market`).

## Repo layout

| Path | What |
|---|---|
| `src/` | the hub: `services.ts` (what it mounts and how), `hub.ts` (one server over the children), `main.ts` (stdio / HTTP) |
| `market/` | the Market service, its own package, copied from gravit-agent with its history |
| `account/` | the Account service and its seat, its own package, copied from gravit-agent with its history |
| `test/` | the hub's suite; each service keeps its own (`npm test` in `market/` and `account/`) |

## Tests

```bash
npm test && npm run typecheck                       # the hub
(cd market && npm test && npm run typecheck)
(cd account && npm test && npm run typecheck)       # its tests import ../market/src
```

## History

Before 2026-12-10 this repository held a Python prototype of a pay-per-call finance tool gateway (see the
git history). The services copied in carry their history from gravit-agent (`git log -- market`).

## License

Apache-2.0 (`LICENSE`). `market/NOTICE` and `account/NOTICE` name the parts that come from other
repositories.
