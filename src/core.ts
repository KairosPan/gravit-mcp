/** THE MARKET'S CORE: what the market's routes answer from — the keyless public sources (each read through the market's own read cache,
 * read-cache.ts keptSource), the stream hub (the venues' streams joined with the US shares' background reader), China, a coin's price,
 * Hong Kong, Korea and Taiwan's shares and the world's cash indices, the option chains (crypto: Deribit and OKX; US: Nasdaq), Ornn's compute indices, Nasdaq's headlines, the news bus, a US share's names, Lunhui's relay and iFinD client, and the AKShare sidecar. `createMarketCore` takes each as it is handed (a test's fakes; absent: none);
 * `realMarketCore` is the main's, built over the real network. It holds no wallet and no home, and writes nothing to disk; its only keys
 * are iFinD's token and the news keys (live/news-keys.ts), read from this process's environment, held in memory and never in an answer
 * or a log line. */
import { createAkshare, akshareCommand, type Akshare } from "./live/akshare.ts";
import { chinaSource, type ChinaSource } from "./live/china.ts";
import { cnHosts, realCnHttp, type CnHttp } from "./live/cn-http.ts";
import { localHosts } from "./live/local-http.ts";
import { createIfind, IFIND_HOST, type CnIfind } from "./live/cn-ifind.ts";
import { eastmoney } from "./live/eastmoney.ts";
import { hongKongSource } from "./live/hongkong.ts";
import { koreaSource } from "./live/korea.ts";
import { quoteWord, type LocalSource } from "./live/local.ts";
import { cryptoOptions } from "./live/options-crypto.ts";
import { ornnSource, type OrnnSource } from "./live/ornn.ts";
import { usOptions, type UsQuote } from "./live/options-us.ts";
import { taiwanSource } from "./live/taiwan.ts";
import { worldIndices } from "./live/world-indices.ts";
import { createWencai, wencaiPerDay, type CnWencai } from "./live/cn-wencai.ts";
import { createCnRelay, type CnRelay } from "./live/cn-relay.ts";
import { historyKeep, pageWeight, type Pace } from "./live/history.ts";
import { nasdaqNews, type NewsSource } from "./live/news.ts";
import { benzingaReader } from "./live/news-benzinga.ts";
import { createNewsBus, type NewsBus, type NewsReader } from "./live/news-bus.ts";
import { finnhubReader } from "./live/news-finnhub.ts";
import { flashReaders } from "./live/news-flash.ts";
import { newsKeys, newsOffReasons } from "./live/news-keys.ts";
import { newsNames, type NewsNames, type UsName } from "./live/news-names.ts";
import { nasdaqReader } from "./live/news-nasdaq.ts";
import { publicPrices, type Price } from "./live/prices.ts";
import { publicSources, type Listing, type PublicSource } from "./live/public-markets.ts";
import { joinHubs, StreamHub, type HubVenue, type MarketHub, type WebSocketMaker } from "./live/stream-hub.ts";
import type { Candle, CandlePage } from "./live/trade.ts";
import { HISTORY_KEPT, HISTORY_KEPT_BARS, isBan, keptSource, notServedBy, ReadCache, thrownBy } from "./read-cache.ts";
import { isRefusal, type Refusal } from "./core/errors.ts";

/** the world's cash indices (world-indices.ts): a region's levels, an index's quote and history */
export type WorldIndices = ReturnType<typeof worldIndices>;
/** the option chains (options-crypto.ts, options-us.ts): each list's summaries, a chain, the source's status */
export type CryptoOptions = ReturnType<typeof cryptoOptions>;
export type UsOptions = ReturnType<typeof usOptions>;
/** how long the US option list's price of an underlying (the US stocks line's, PublicSource.line) is kept: the list asks it for every row
 * on every read, and the line's own keep (LINE_KEEP_MS) is seconds */
export const OPTION_QUOTE_KEEP_MS = 20_000;

export interface MarketCoreOptions {
  /** the keyless public sources (absent: none — only the main builds publicSources()) */
  sources?: PublicSource[] | undefined;
  /** the stream hub (absent: none) */
  hub?: MarketHub | undefined;
  china?: ChinaSource | undefined;
  /** Hong Kong (Tencent), Korea (Naver), Taiwan (TWSE) and the world's cash indices, each read of its own like China (absent: none — that
   * region's reads refuse) */
  hk?: LocalSource | undefined;
  kr?: LocalSource | undefined;
  tw?: LocalSource | undefined;
  indices?: WorldIndices | undefined;
  /** the crypto option chains (absent: none — their reads refuse) */
  cryptoOptions?: CryptoOptions | undefined;
  /** the US option chains, or how to make them over the US stocks line's quote (stocksQuote), which only the core can give (absent: none) */
  usOptions?: UsOptions | ((quote: UsQuote) => UsOptions) | undefined;
  /** a US share's headlines (absent: none — GET /api/news refuses) */
  news?: NewsSource | undefined;
  /** the news bus (absent: none — GET /api/news/bus refuses) */
  newsBus?: NewsBus | undefined;
  /** a US share's English and Chinese names, or how to make them over the US stocks line's name (stocksName), which only the core can give
   * (absent: none — GET /api/news/names refuses) */
  newsNames?: NewsNames | ((english: UsName) => NewsNames) | undefined;
  /** Ornn's compute price indices, GPU rental and token prices (absent: none — Compute's indices refuse; its events still answer) */
  ornn?: OrnnSource | undefined;
  /** a coin's price in dollars (absent: none, every asset undefined) */
  price?: Price | undefined;
  /** Lunhui's reach behind /api/cn/* (absent: both routes answer `off`) */
  cn?: { relay: CnRelay; ifind: CnIfind; wencai?: CnWencai } | undefined;
  /** the AKShare sidecar behind /api/akshare/* (absent: both routes answer `off`) */
  akshare?: Akshare | undefined;
  clock?: (() => number) | undefined;
}

export interface MarketCore {
  /** every source, each wrapped once by keptSource */
  sources(): PublicSource[];
  source(id: string): PublicSource | undefined;
  readonly hub: MarketHub | undefined;
  readonly china: ChinaSource | undefined;
  readonly hk: LocalSource | undefined;
  readonly kr: LocalSource | undefined;
  readonly tw: LocalSource | undefined;
  readonly indices: WorldIndices | undefined;
  readonly cryptoOptions: CryptoOptions | undefined;
  readonly usOptions: UsOptions | undefined;
  readonly news: NewsSource | undefined;
  readonly newsBus: NewsBus | undefined;
  readonly newsNames: NewsNames | undefined;
  readonly ornn: OrnnSource | undefined;
  readonly price: Price;
  readonly cn: MarketCoreOptions["cn"];
  readonly akshare: Akshare | undefined;
  /** the read cache the sources are kept through: the public reads (reads.ts) keep their own answers (explore, a book, trades) in it too, so a
   * source held back there is held back for every read of it, as the account's one cache does */
  readonly cache: ReadCache;
  /** the real clock the reads are timed by (MarketCoreOptions.clock, else Date.now) */
  now(): number;
  /** the news bus stopped, then the hub closed, then the AKShare child ended — each even when the one before it throws */
  close(): Promise<void>;
}

const noPrice: Price = () => Promise.resolve(undefined);

/** A US UNDERLYING'S PRICE AND DAY CHANGE as the market's public US stocks line gives them (the source whose kind is "stocks", by its own
 * line: PublicSource.line), kept OPTION_QUOTE_KEEP_MS in the read cache, with the line's own words for its source and delay. No line, no
 * price, or a refusal (an answer the line cannot give now): null, and the option row lists without a price */
function stocksQuote(cache: ReadCache, sources: () => PublicSource[]): UsQuote {
  return async (ticker) => {
    const src = sources().find((s) => s.kind === "stocks" && s.line);
    if (!src) return null;
    const t = ticker.trim().toUpperCase();
    const got = await cache.get(`option-quote|${src.id}|${t}`, OPTION_QUOTE_KEEP_MS, () => src.line!(t).catch((err: unknown) => thrownBy(src.id, src.name, err)));
    if (!got || isRefusal(got) || typeof got.price !== "number" || !Number.isFinite(got.price)) return null;
    const delay = typeof got.delayMs === "number" ? Math.round(got.delayMs / 60_000) : undefined;
    return {
      price: got.price,
      ...(typeof got.changePct24h === "number" && Number.isFinite(got.changePct24h) ? { changePct: got.changePct24h } : {}),
      quoteFrom: got.quoteFrom ?? quoteWord(src.name, delay),
    };
  };
}

/** A US SHARE'S ENGLISH NAME as the US stocks line carries it (the source whose kind is "stocks", by its own line, PublicSource.line: the
 * directory's display name): the line's `name` when it is not the ticker itself. No line, no listing, or a listing named as its ticker:
 * undefined, a sure none. A refusal, or a line that throws: the refusal (thrownBy), an answer the line cannot give now */
export function stocksName(sources: () => PublicSource[]): UsName {
  return async (ticker) => {
    const src = sources().find((s) => s.kind === "stocks" && s.line);
    if (!src) return undefined;
    const t = ticker.trim().toUpperCase();
    let got: Listing | null | Refusal;
    try {
      got = await src.line!(t);
    } catch (err) {
      got = thrownBy(src.id, src.name, err);
    }
    if (isRefusal(got)) return got;
    const name = typeof got?.name === "string" ? got.name.trim() : "";
    return name !== "" && name !== t ? name : undefined;
  };
}

/** the core over a read cache made beforehand (realMarketCore's hub asks it whether a venue's REST answers) */
function coreOver(cache: ReadCache, o: MarketCoreOptions): MarketCore {
  const histories = historyKeep<Candle[] | CandlePage>({ entries: HISTORY_KEPT, most: HISTORY_KEPT_BARS, weigh: pageWeight, ...(o.clock ? { clock: o.clock } : {}) });
  const kept = (o.sources ?? []).map((s) => keptSource(cache, s, histories));
  const byId = new Map(kept.map((s) => [s.id, s]));
  const us = typeof o.usOptions === "function" ? o.usOptions(stocksQuote(cache, () => kept)) : o.usOptions;
  const names = typeof o.newsNames === "function" ? o.newsNames(stocksName(() => kept)) : o.newsNames;
  let closing: Promise<void> | undefined;
  return {
    sources: () => kept,
    source: (id) => byId.get(id),
    hub: o.hub,
    china: o.china,
    hk: o.hk,
    kr: o.kr,
    tw: o.tw,
    indices: o.indices,
    cryptoOptions: o.cryptoOptions,
    usOptions: us,
    news: o.news,
    newsBus: o.newsBus,
    newsNames: names,
    ornn: o.ornn,
    price: o.price ?? noPrice,
    cn: o.cn,
    akshare: o.akshare,
    cache,
    now: o.clock ?? Date.now,
    close() {
      closing ??= (async () => {
        try {
          o.newsBus?.stop();
        } finally {
          try {
            o.hub?.close();
          } finally {
            await o.akshare?.close();
          }
        }
      })();
      return closing;
    },
  };
}

export function createMarketCore(o: MarketCoreOptions): MarketCore {
  return coreOver(new ReadCache(), o);
}

/** WHETHER A VENUE'S REST ANSWERS THIS NETWORK, as the hub asks before it streams the venue (service.ts restAnswers): its listing answered
 * in this run, through the market's own read cache, and no refusal that is the venue's rule for this network — its place rule, the server
 * in front of it, a ban — holds it back now. A REST read that merely timed out or was told to wait does not close a stream; Hyperliquid's
 * REST is any of its native, trade.xyz or legacy pre-IPO listings */
export function restAnswers(cache: ReadCache, venue: HubVenue): boolean {
  const ids = venue === "hyperliquid" ? ["hyperliquid", "trade-xyz", "hyperliquid-preipo"] : [venue];
  return ids.some((id) => {
    const ns = `public:${id}`;
    const held = cache.heldOf(ns);
    if (held && (notServedBy(held) !== undefined || isBan(held))) return false;
    return !!cache.healthOf(ns)?.lastOkAt;
  });
}

/** THE NEWS BUS'S READERS, in NEWS_SOURCE_IDS' order: Benzinga's (news-benzinga.ts, through Alpaca) when `env` holds Alpaca's pair whole
 * and usable, Finnhub's (news-finnhub.ts) when it holds Finnhub's key (news-keys.ts newsKeys: a key set but not usable is no key), each
 * over `keyedHttp` behind a guard of its own (keyedHosts, inside each reader; absent: realCnHttp, which follows no redirect, as the keys
 * ride in headers a redirect would carry along) and Benzinga's stream over `WebSocket` (absent: Node's own); then Nasdaq's per-symbol reader
 * over `news`'s own headlines (never the read cache's: a kept refusal would answer its one retry), then the five flash readers over one
 * guard of their own over `flashHttp` (news-flash.ts flashHosts). Each keyed and flash reader waits in its own line (`pace`: absent, the
 * process's own, hostLane); Benzinga's two fixed lines go to `log` (absent: the console). With no `env`, no key: the six keyless readers
 * alone, and a keyed source with no reader is `off` on the bus, saying what to set, or, where the bus is handed newsOffReasons (as
 * realMarketCore hands it), which name is set but not usable and why. Built once a core: the bus stops and starts these same
 * readers, so a host's pause and a refusal of the keys, kept in its guard and in its reader, outlive a stop of the bus */
export function newsReaders(o: {
  news: NewsSource;
  flashHttp: CnHttp;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  keyedHttp?: CnHttp | undefined;
  WebSocket?: WebSocketMaker | undefined;
  pace?: Pace | undefined;
  log?: ((line: string) => void) | undefined;
}): NewsReader[] {
  const keys = newsKeys(o.env ?? {});
  const http = o.keyedHttp ?? realCnHttp;
  const pace = o.pace ? { pace: o.pace } : {};
  return [
    ...(keys.alpaca ? [benzingaReader({ keys: keys.alpaca, http, WebSocket: o.WebSocket, ...pace, ...(o.log ? { log: o.log } : {}) })] : []),
    ...(keys.finnhub !== undefined ? [finnhubReader({ key: keys.finnhub, http, ...pace })] : []),
    nasdaqReader({ headlines: (s) => o.news.headlines(s) }),
    ...flashReaders({ http: o.flashHttp, ...pace }),
  ];
}

/** THE MAIN'S CORE, over the real network: every keyless source, the venues' streams joined with each source's own background reader
 * (the US stocks line's), Tencent's China, Hong Kong, Korea, Taiwan and the world's indices (one Eastmoney client between Hong Kong's backup
 * and the indices', and one polite guard over the other local hosts, so a pause of a host holds for every source that asks it), the option
 * chains and Ornn's compute indices over that same guard (Deribit, OKX, Nasdaq, Ornn; the US list priced by the US stocks line), the exchanges' prices, Nasdaq's headlines and the news bus over its readers (newsReaders, built here once: the six keyless ones, and Benzinga's and Finnhub's when this process's environment holds their keys, from .env.news; a key set there but not usable is said on the bus as the start line says it, newsOffReasons), a US share's names (the US stocks line's English, Tencent's Chinese over that same guard), Lunhui's relay and iFinD (its token from this process's environment),
 * and the AKShare sidecar (MARKET_AKSHARE_BIN), started on first use. No socket opens and no child starts until something is asked */
export function realMarketCore(): MarketCore {
  const cache = new ReadCache();
  const sources = publicSources();
  const feeds = sources.flatMap((x) => (x.feed ? [x.feed] : []));
  const hub = joinHubs(new StreamHub({ answers: (v) => restAnswers(cache, v) }), ...feeds);
  const em = eastmoney();
  // one polite guard over Tencent's, Naver's, TWSE's, the option venues' and Ornn's hosts: a host that pauses for one source is paused for every source that asks it
  const local = localHosts(realCnHttp);
  const ifind = createIfind({ env: () => process.env, http: cnHosts(realCnHttp, [IFIND_HOST]) });
  // GET /api/news reads Nasdaq's headlines through the read cache; the bus's Nasdaq reader reads the same source's own
  const news = nasdaqNews();
  return coreOver(cache, {
    sources,
    hub,
    china: chinaSource(),
    hk: hongKongSource({ http: local, eastmoney: em }),
    kr: koreaSource({ http: local }),
    tw: taiwanSource({ http: local }),
    indices: worldIndices({ http: local, eastmoney: em }),
    cryptoOptions: cryptoOptions({ http: local }),
    usOptions: (quote) => usOptions({ http: local, quote }),
    news,
    newsBus: createNewsBus({ readers: newsReaders({ news, flashHttp: realCnHttp, env: process.env }), offReasons: newsOffReasons(newsKeys(process.env)) }),
    newsNames: (english) => newsNames({ english, http: local }),
    ornn: ornnSource({ http: local }),
    price: publicPrices(),
    cn: { relay: createCnRelay(realCnHttp), ifind, wencai: createWencai({ picker: ifind, configured: () => ifind.configured(), perDay: wencaiPerDay(process.env) }) },
    akshare: createAkshare({ command: akshareCommand() }),
  });
}
