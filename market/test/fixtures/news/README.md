# News fixtures: the five flash feeds and Tencent's US names, each read once on 2026-12-05; Alpaca's news, built from its documentation; Finnhub's, built from its SDK's fields

Each recorded file is one reply's bytes as received. One GET per URL, once, by the coordinator (plan 1, coordinator
steps A and B); no 403 or 429 was met. The two Alpaca files and the two Finnhub files are not recordings: they were
built by hand (see the two "Built, not recorded" sections below), and they stay the committed fixtures until step C's
recordings replace them. Those recordings carry licensed text (Alpaca's stream sends each article's whole `content`,
Finnhub's answers about a hundred headlines, summaries and picture links): before one enters this folder it is trimmed
to its shape and types, every headline, summary, content, author and link replaced by made-up words or cut to a few
characters, and this README says so beside it; the untrimmed recording stays outside the tree. Tests and implementers
read these files and never the live sites.

The requests are what the Market's flash readers send: AKShare 1.18.94's request for each feed, plus `accept: */*`,
with a Chrome user-agent (114 for 财联社, 东方财富, 新浪 and 同花顺; 111 for 富途). Tencent was asked as the Market's
Tencent reads ask it, with `user-agent: node`.

Already here before this plan, and still used: `nasdaq-rss-CRWV.xml`, `nasdaq-rss-INTC.xml` (Nasdaq's per-symbol RSS).

## Facts for the tasks

| File | Feed | Rows | Where the rows are | The row's own id | Empty titles |
|---|---|---|---|---|---|
| `flash-cls.json` | 财联社电报 | 20 | under `data` (top keys `errno`, `msg`, `data`) | `id`, a positive whole number on all 20 | 3 of 20 |
| `flash-futu.json` | 富途快讯 | 50 | under `data` (top keys `code`, `message`, `data`) | `id`, a string of digits on all 50 (also `newsUniqueId`) | 14 of 50 |
| `flash-em.json` | 东方财富 | 200 | under `data` (top keys `req_trace`, `code`, `message`, `data`) | no `id`; each row has a `code` | 0 |
| `flash-sina.json` | 新浪财经 | 20 | under `result` | `id`, a positive whole number on all 20 | no `title` field (`rich_text` is the text) |
| `flash-ths.json` | 同花顺 | 20 | under `data` (top keys `code`, `msg`, `time`, `data`) | `id`, a string of digits on all 20 (also `seq`) | 0 |

The first row's keys, as written:
- 财联社: `author_extends`, `assocFastFact`, `depth_extends`, `deny_comment`, `level`, `reading_num`, `content`,
  `in_roll`, `recommend`, `confirmed`, `jpush`, `img`, `user_id`, `is_top`, `brief`, `id`, `ctime`, `type`, `title`,
  `bold`, `sort_score`, `comment_num`, `modified_time`, `status`, `collection`, `has_img`, `category`, `shareurl`.
- 富途: `audioInfos`, `relatedStocks`, `quote`, `content`, `detailUrl`, `futusource`, `id`, `isAutoTranslated`, `level`,
  `newsType`, `newsUniqueId`, `originLang`, `pic`, `sensorFields`, `time`, `title`, `newsContentType`, `sourceId`,
  `targetUrlQuery`.
- 东方财富: `summary`, `code`, `titleColor`, `realSort`, `showTime`, `title`, `share`, `pinglun_Num`, `stockList`,
  `image`.
- 新浪: `id`, `zhibo_id`, `type`, `rich_text`, `multimedia`, `commentid`, `compere_id`, `creator`, `mender`,
  `create_time`, `update_time`, `is_need_check`, `check_time`, `check_status`, `check_user`, `is_delete`, `top_value`,
  `is_focus`, `source_content_id`, `anchor_image_url`, `anchor`, `ext`, `old_live_cid`, `tab`, `is_repeat`, `tag`,
  `like_nums`, `comment_list`.
- 同花顺: `id`, `seq`, `title`, `digest`, `url`, `appUrl`, `shareUrl`, `color`, `tag`, `tags`, `ctime`, `rtime`,
  `source`, `picUrl`, `nature`, `stock`, `field`, `short`, `import`, `tagInfo`.

One link as written:
- 财联社 `shareurl`: `https://api3.cls.cn/share/article/2553854?os=web&sv=8.4.6&app=CailianpressWeb`
- 富途 `detailUrl`: `https://news.futunn.com/flash/1006582738/musk-i-am-unaware-of-any-entity-outside-of-china`
- 同花顺 `url`: `https://news.10jqka.com.cn/20261205/c682578205.shtml`
- 东方财富 and 新浪 rows carry no link field among `url`, `detailUrl`, `shareurl`, `link`.

`tencent-us-names.txt` (GBK): one line per symbol, fields split by `~`, 73 fields each.

| Line key | Second field | Third field | Field 47 |
|---|---|---|---|
| `v_usNVDA` | 英伟达 | `NVDA.OQ` | Nvidia Corporation |
| `v_usINTC` | 英特尔 | `INTC.OQ` | Intel Corporation |
| `v_usCRWV` | CoreWeave | `CRWV.OQ` | Coreweave, Inc. |

So Tencent's US quote carries a Chinese name where it has one (NVDA, INTC), and a Latin name where it has none
(CRWV): plan 1's Task 7 is built on its Branch A.

## Built, not recorded: Alpaca's news (Benzinga)

| File | What it stands for | Provenance |
|---|---|---|
| `alpaca-rest.json` | One REST page of `GET https://data.alpaca.markets/v1beta1/news`: `{ news, next_page_token }`, three articles newest first (one with no symbols), and a next token | built from the documentation, not recorded; step C's REST page replaces it, trimmed |
| `alpaca-stream.json` | One stream session at `wss://stream.data.alpaca.markets/v1beta1/news`: an array of `{ at, data }`, `at` when a message came (ISO UTC) and `data` its text; the messages are `connected`, `authenticated`, the subscription to `["*"]`, and one article | built from the documentation, not recorded; step C's stream session replaces it, trimmed |

Both were built by hand on 2026-12-06 (plan 5, Task 3), with no request sent: from the spec's reading of Alpaca's
documentation (§4 "Benzinga through Alpaca", read 2026-11-21: https://docs.alpaca.markets/reference/news-3 and
https://docs.alpaca.markets/us/docs/streaming-real-time-news, not fetched for these files) and the plan's Nvidia
article. An article carries only the fields §4 lists (`id`, `headline`, `summary`, `author`, `created_at`,
`updated_at`, `content`, `url`, `symbols`, `source`; the stream's with `T: "n"`); what else a live answer carries, and
whether news is real-time on the free plan, is unknown until coordinator step C records a live session. The ids, the
times, the token and every article but the plan's are made up for the tests.

## Built, not recorded: Finnhub's news

| File | What it stands for | Provenance |
|---|---|---|
| `finnhub-general.json` | One answer of `GET https://api.finnhub.io/api/v1/news?category=general`: a list of five articles, newest first (one with an empty `source` and `summary`, one naming `NVDA` in `related`) | built from the SDK's fields, not recorded; step C's general answer replaces it, trimmed |
| `finnhub-company.json` | One answer of `GET https://api.finnhub.io/api/v1/company-news?symbol=NVDA&from=2026-12-04&to=2026-12-05`: three Nvidia articles, newest first (one with an empty `related`) | built from the SDK's fields, not recorded; step C's company answer replaces it, trimmed |

Both were built by hand on 2026-12-06 (plan 5, Task 5), with no request sent: from the spec's reading of Finnhub's
official Python SDK (§4 "Finnhub", finnhub-python 2.4.30; Finnhub's JS-rendered docs could not be read) and the
shape of the plan's sample article. An article carries only the fields §4 expects, which the spec itself marks
unconfirmed: `category`, `datetime` (unix seconds), `headline`, `id` (a number), `image`, `related` (a comma-separated
string), `source`, `summary` and `url`. Every article, id, time and link is made up for the tests (the links are on
`news.example` and `image.example`). Whether a live answer carries more fields, writes its ids as numbers, and reads
the key from the `X-Finnhub-Token` header is unknown until coordinator step C records one general answer and one
followed share's company answer.

## Log (UTC time, status, bytes on the wire, file, URL)

```
2026-12-05T07:53:50Z 200 7792 flash-cls.json https://www.cls.cn/v1/roll/get_roll_list?app=CailianpressWeb&category=&last_time=1796457230&os=web&refresh_type=1&rn=20&sv=8.4.6&sign=4b3b8c8d1878f1db5fa00d2cbf46d193
2026-12-05T07:53:51Z 200 75676 flash-futu.json https://news.futunn.com/news-site-api/main/get-flash-list?pageSize=50
2026-12-05T07:53:53Z 200 113304 flash-em.json https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=200&req_trace=1710315450384
2026-12-05T07:53:54Z 200 8026 flash-sina.json https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=20&zhibo_id=152&tag_id=0&dire=f&dpc=1&pagesize=20&type=1
2026-12-05T07:53:56Z 200 33758 flash-ths.json https://news.10jqka.com.cn/tapp/news/push/stock?page=1&tag=&track=website
2026-12-05T07:58:42Z 200 631 tencent-us-names.txt https://qt.gtimg.cn/q=usNVDA,usINTC,usCRWV
```

财联社's and 新浪's bodies came compressed: the files hold the decoded bytes (48,149 and 46,747).
