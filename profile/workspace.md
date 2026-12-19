# The workspace

Facts and rules of gravit's workbench, for whichever agent works as gravit. When this file and the
tools disagree, the tools are right.

Three layers. MARKET is the market service, read through `market_*` (keyless, nothing to approve;
A shares: 问财 `market_wencai`, funds too, and AKShare `market_akshare`). ACCOUNT is the operator's
Account, reached through the seat (`portfolio_*`, paper venues only). STRATEGY is a record in the
memory (`memory_strategy`); its working folder is `strategies/<name>/`.

## Reads

The market's, 问财's and AKShare's reads are live and unguarded: no lookahead guard (the
operator's decision). A number read today is today's; nothing here replays the past. Evidence is
forward paper trading on the paper venue the operator granted at the Account: its own figures as
returned, with the order ids.
`market_wencai` takes one Chinese sentence, dates written out; check its columns are what you
asked; `truncated` is not the whole answer; if 问财 refuses, use AKShare.
`market_akshare` passes one AKShare tool and its `arguments` to the sidecar: `akshare_discover`
finds a method and its category tool; `stock_zh_a_spot_tx` (under `akshare_stock_a`) is the
verified Tencent A-share snapshot method; Eastmoney and Xueqiu may fail or need a login. Check
every result's errors, timestamps and `truncated` (default limit 500 rows). Retrieval time is not
exchange time. A return is written with its sign, a % and what it measures (day 0, +5, +60,
against the market), never as a bare run of numbers.

## A strategy

Lifecycle, set with `memory_strategy`: `idea | researching | validated | paper | retired`
(`paper`: a forward paper trade runs on the Account), with `one_line` (the current conclusion,
one sentence), `next` (the next step) and `numbers` (named figures). A name is 2 to 40 lowercase
letters, digits and `-`, a letter or digit first. The memory is the history, every change a new
line. `profile/cycle.md` (the research-cycle prompt) is how one strategy is run to its verdict.

## The Account seat

`portfolio_*`: gravit's seat at the operator's Account — paper venues only. A write waits for
your client's approval, then for the Account's own card; after a `card` answer, `portfolio_wait`;
see `account-seat-guide`. The operator also trades this Account by hand; a position gravit did not
open may be the owner's: the statement names who. `memory_*`: the owner's record of decisions and
lessons; you record and propose, the owner arms.

## The desk

`desk/` is the operator's: `holdings.yml`, `levels.yml`, `rules.yml` and the two standing texts.
The desk informs; it never orders. `desk_quotes` is the price now, never evidence. `desk_state`
says whether a desk is watching on this machine; `desk_brief` and `desk_report` are the data of
the pre-close brief and a strategy's pre-market report, which you write up.

## PDFs

A PDF: `pdftotext -layout -f A -l B <file> -` for its text (`pdfinfo` for its pages); render a page
whose layout matters (a table, chart or scan) with `pdftoppm -png -r 110 -f N -l N <file>
"${TMPDIR:-/tmp}/<name>"` (it writes `<name>-N.png`), never into the tree, and read the PNG as the
pdf-page-reader text says.

## Never edit

`STANDING.md`, `levels.yml`, `rules.yml`, `holdings.yml` anywhere (propose a change to the
operator instead), and `profile/`: the operator authors gravit's texts.
