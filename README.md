# gravit-mcp

gravit as one MCP server, for any agent: its services, its own tools, its texts, and an always-on desk.

[gravit-agent](https://github.com/KairosPan/gravit-agent) is gravit as it runs on DeepSeek Harness (dsh): a face
that hosts the model and the agent, and the services it reads and trades through. This repository is gravit
without the model and without dsh: the Market and the Account, gravit-agent's face stripped to what needs no
model, gravit's texts, and one MCP server, `gravit-mcp`, that mounts them all - so **any** agent that brings its
own model (Claude Code, Codex, Cursor) can work as gravit. Everything was copied from gravit-agent with its git
history; gravit-agent itself is left as it is.

> 中文：gravit-agent 是跑在 dsh 上的 gravit（face 里托管模型和 agent，外加它用的各种 service）。这个仓库是去掉模型和
> dsh 之后的 gravit：Market、Account、剥到不需要模型的 face、gravit 的提示词，再由一个 MCP server `gravit-mcp` 统一挂出来，
> 任何自带模型的 agent（Claude Code、Codex、Cursor）接上就能当 gravit 用。另有一个默认不启动的常驻 desk，盯盘并把价格和公告
> 提醒发到手机。所有代码都带 git 历史从 gravit-agent 复制而来，gravit-agent 本身不动。

```
                ┌──────────────── gravit-mcp (one MCP server) ─────────────────┐
 Claude Code ─┐ │  gravit_status                                                │
 Codex ───────┼─┤  market_*     ──stdio──▶ market/src/mcp.ts   ──▶ Market  :4821 │
 Cursor ──────┘ │  portfolio_*  ──stdio──▶ account/…/mcp.ts  ──▶ Account :4820 │
                │  face tools,  ──stdio──▶ face/src/mcp.ts   ──▶ both, and      │
                │  prompts                                       GRAVIT_HOME     │
                │  memory_*     ──stdio──▶ gravit-memory (optional)              │
                └───────────────────────────────────────────────────────────────┘
 npm run desk  (optional, its own process)  face/src/desk-main.ts ──▶ Account ──▶ your phone
```

## What an agent gets

| Family | Service | What it is |
|---|---|---|
| `market_*` (7 tools) | [`market/`](market/README.md) | keyless public reads: explore, quotes, candles, book, option chains; US shares, A shares (Tencent, AKShare, iFinD 问财), Hong Kong, Korea, Taiwan, world indices, crypto, prediction markets, Ornn compute indices. Every one a read. |
| `portfolio_*` (20 reads, 14 more with writes) | [`account/`](account/README.md) | the Account's seat: holdings, history, statements, a connected venue's own bars and book; with writes on, paper orders, held to the limits the owner signed for this seat. |
| gravit's tools (10 reads, `follow_propose` with writes) | [`face/`](face/README.md) | `analog_events` (what stocks did after past events like this one), `read_through` (which rivals a company's bad news points to), `desk_quotes`, `desk_headlines`, `desk_state`, `desk_brief` and `desk_report` (the desk's data, for the agent to write up), `news_stories`, `follow_list`, `follow_propose`, and `gravit_guide` (gravit's texts by name). |
| gravit's prompts and resources | [`profile/`](profile/), `desk/` | prompts `gravit` (the persona and the workspace), `research-cycle`, `pre-close-brief`, `pre-market-report`, `source-reader`, `pdf-page-reader`; resources `gravit://profile/…`, `gravit://skills/…`, `gravit://roles/…`. |
| `memory_*` | [gravit-memory](https://github.com/KairosPan/gravit-memory) | the owner's record of decisions, lessons and strategies, mounted when `GRAVIT_MEMORY_DIR` names an install. |
| `gravit_status` | the hub | which services are up, which are down and how to start them. |

To work as gravit, a client loads the `gravit` prompt (or reads `gravit_guide`'s `persona` and `workspace`), and
`research-cycle` for a strategy.

## Run it

Node `^22.19.0` or `>=24.0.0`.

```bash
git clone https://github.com/KairosPan/gravit-mcp && cd gravit-mcp
npm run setup            # npm ci here, in market/, account/ and face/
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

## The always-on desk

`npm run desk` starts the desk in the foreground: it watches the names in your book and sends alerts to your
phone through the Account (Telegram, Slack or iMessage, as connected at the Account). It is never started for
you - not by the setup, not by the hub.

- **What it sends**: a price level crossed (`desk/levels.yml`, every `strategies/<name>/levels.yml`), a move or a
  gap by `desk/rules.yml`, a new 8-K, 8-K/A or Form 4 for a holding (set `ALPHA_EDGAR_USER_AGENT` to a contact
  SEC accepts), and a matched headline that carries a hard word, marked unjudged. With the memory mounted, the
  owner's lessons follow a price alert.
- **What it does not**: there is no model, so no "why it moved", no plan check, no judged news and no written
  brief or report. Ask your agent for those: `desk_brief`, `desk_report` and the `pre-close-brief` /
  `pre-market-report` prompts give it the data.
- **Your phone**: `/status`, `/pause [2h]` and `/mute 1h` are answered; any other text gets one line saying no
  agent answers here. Only what you send while the desk runs is read: an old `/pause` is not done again.
- **One desk per phone.** gravit-agent's face runs a desk of its own. Two desks send every alert twice: stop one
  (in gravit-agent, `FACE_DESK=0`). Two desks on one `GRAVIT_HOME` are refused.
- **The switch**, from a terminal: `npm run desk:ctl -- pause [2h] | resume | unmute`.
- **Follows**: an agent's `follow_propose` waits for you: `npm run desk:ctl -- follows`, then `-- confirm fp_…` or
  `-- dismiss fp_…`.

The book is yours and stays out of git: `desk/holdings.yml`, `desk/levels.yml` (examples beside them),
`desk/rules.yml`, `strategies/<name>/levels.yml`.

## Writes and the seat

The seat (`portfolio_*`) holds its own key, made the first time it runs and kept in the Account's home
(`~/.buyer-agent-demo/seats/<name>.json`). gravit-mcp's seat is named `gravit-mcp` (`GRAVIT_SEAT` to change
it), so the owner grants it separately from gravit-agent's `gravit` seat, at Account › Agents. Until the owner
grants it, it may do nothing.

Writes (orders, payments, words to the owner, a follow proposal) are **off by default**: the hub serves only
tools their service marks read-only. `--writes` (or `GRAVIT_WRITES=1`) serves them too. Even then every seat
write is signed with the seat's key, held to the owner's limits and the Account's own card, on paper venues
only. gravit-agent's Gate 2 card existed only in its face; here the client's own approval (Claude Code's
permission prompt, Codex's approval mode) stands in its place, so turn writes on only for a client that asks
before each call. `analog_events`, `read_through` and `desk_brief` are served as reads though each keeps a record
of its own under `GRAVIT_HOME`: they touch nothing else.

## Configuration

| Variable | Default | |
|---|---|---|
| `GRAVIT_MARKET_URL` | `http://127.0.0.1:4821` | the Market the market tools and the face read |
| `GRAVIT_ACCOUNT_URL` | `http://127.0.0.1:4820` | the Account the seat and the face talk to |
| `GRAVIT_SEAT` | `gravit-mcp` | the seat's name (its key file and its grant) |
| `GRAVIT_WRITES` | off | `1` serves the writes |
| `GRAVIT_HOME` | `~/.gravit-mcp` | the face's records: `face/desk/` (ledgers, switch, follows), `face/analog/views/`, `face/readthrough/` |
| `GRAVIT_ROOT` | this repo | where the face finds `desk/` and `strategies/` |
| `ALPHA_EDGAR_USER_AGENT` | none | SEC's contact; without it, no filings |
| `GRAVIT_MEMORY_DIR` | none | a built gravit-memory install (one ships at `face/node_modules/gravit-memory`); mounts `memory_*` |
| `GRAVIT_MEMORY_HOME` / `GRAVIT_MEMORY_AS` | `~/.gravit-memory` / `gravit` | the memory's home and the agent it runs as |
| `GRAVIT_MARKET=0` / `GRAVIT_ACCOUNT=0` / `GRAVIT_FACE=0` | on | leave a service out |
| `GRAVIT_MARKET_DIR` / `GRAVIT_ACCOUNT_DIR` / `GRAVIT_FACE_DIR` | this repo's | another install of a service |

`npm run desk` reads the same variables (the face's own `FACE_MARKET_URL`, `FACE_ACCOUNT_URL`, `FACE_MEMORY_DIR` and
`FACE_MEMORY_HOME` win when set) and prints the Market and Account it uses on its first line. It takes no argument:
the switch is `npm run desk:ctl`.

To read gravit-agent's desk records (its alerts and news), point `GRAVIT_HOME` at its harness home (`~/.dsh`):
the layout is the same. That is for reading only while gravit-agent's face runs: the two lock their files
differently, so do not propose follows, run `npm run desk` or use the switch there at the same time. The reads
`analog_events`, `read_through` and `desk_brief` keep records of their own under the home (views, directions,
`briefs.jsonl`); none touches a file gravit-agent's clock reads.

A service's child gets an allowlisted environment (PATH, HOME, locale, temp dirs, TLS roots, proxies) plus
its own variables: no key from the agent's shell reaches a service. iFinD's token stays the Market's own
(`.env.ifind` at this repo's root, read by `npm run market`).

## Repo layout

| Path | What |
|---|---|
| `src/` | the hub: `services.ts` (what it mounts and how), `hub.ts` (one server over the children), `main.ts` (stdio / HTTP) |
| `market/` | the Market service, its own package, from gravit-agent with its history |
| `account/` | the Account service and its seat, its own package, from gravit-agent with its history |
| `face/` | gravit-agent's face without dsh and without a model, its own package: the MCP server (`src/mcp.ts`), the desk (`src/desk-main.ts`), the switch (`scripts/desk.ts`) |
| `profile/` | gravit's texts: persona, research cycle, memory notes, workspace, skills, roles |
| `desk/` | the desk's rules, the two standing texts, and the examples of your book |
| `test/` | the hub's suite; each package keeps its own |

## Tests

```bash
npm test && npm run typecheck                       # the hub
(cd market && npm test && npm run typecheck)
(cd account && npm test && npm run typecheck)       # its tests import ../market/src; not at the same time as market's
(cd face && npm test && npm run typecheck)
```

## History

Before 2026-12-10 this repository held a Python prototype of a pay-per-call finance tool gateway (see the git
history). `market/` and `account/` came from gravit-agent on 2026-12-10 and were brought up to its 2026-12-18
state; `face/`, `profile/` (gravit-agent's `dsh/` and `roles/`) and `desk/` came on 2026-12-19. Each carries its
history from gravit-agent.

## License

Apache-2.0 (`LICENSE`). `market/NOTICE` and `account/NOTICE` name the parts that come from other
repositories.
