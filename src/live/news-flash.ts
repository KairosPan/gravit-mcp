/** THE FIVE FLASH FEEDS: 财联社's telegraph, 富途's, 东方财富's, 新浪's and 同花顺's flash news, each asked as AKShare 1.18.94 asks it
 * (`stock_info_global_*` in akshare/stock_feature/stock_info.py) — the request each sends, and the parser that turns its raw JSON answer
 * into the bus's items (spec 2026-12-04-followed-company-news-design.md §5.2). AKShare's tables drop what the raw answers keep: 财联社's and
 * 新浪's own row ids, and 财联社's `level` (A or B, its editors' 重点). Times are read from each answer's own epoch or Beijing field, never
 * the process's zone. Not ported: AKShare's ten tries for 财联社, with doubling sleeps, a 429 included. */
import { createHash } from "node:crypto";
import type { BusItemIn } from "./news-bus.ts";
import { beijingIso, epochIso, hashId, httpsUrl, linkId, plainText, standInTitle, SUMMARY_MAX, tickerTags, TITLE_MAX } from "./news-text.ts";

export type FlashId = "cls" | "futu" | "em" | "sina" | "ths";

/** AKShare's own user-agent (akshare/utils/cons.py), which it sends 财联社 and 同花顺; 东方财富 and 新浪 are sent it too, where AKShare
 * sends python-requests' own */
export const FLASH_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36";
/** the user-agent AKShare's 富途 function sends */
export const FUTU_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 Safari/537.36";

/** 财联社's latest telegraphs as of `nowMs`, signed as AKShare signs them: `sign` is the md5 hex of the sha1 hex of the query before it */
export function clsUrl(nowMs: number): string {
  const query = `app=CailianpressWeb&category=&last_time=${Math.floor(nowMs / 1000)}&os=web&refresh_type=1&rn=20&sv=8.4.6`;
  const sha1 = createHash("sha1").update(query).digest("hex");
  return `https://www.cls.cn/v1/roll/get_roll_list?${query}&sign=${createHash("md5").update(sha1).digest("hex")}`;
}
export const FUTU_URL = "https://news.futunn.com/news-site-api/main/get-flash-list?pageSize=50",
  EM_URL = "https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=200&req_trace=1710315450384",
  SINA_URL = "https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=20&zhibo_id=152&tag_id=0&dire=f&dpc=1&pagesize=20&type=1",
  THS_URL = "https://news.10jqka.com.cn/tapp/news/push/stock?page=1&tag=&track=website";

const OUTLETS: Readonly<Record<FlashId, string>> = { cls: "财联社", futu: "富途", em: "东方财富", sina: "新浪", ths: "同花顺" };
/** how much of 新浪's text names an item that has no id */
const SINA_HASHED = 80;

type Row = Record<string, unknown>;

/** the rows at `path` of an answer; null when the list is missing or not an array. A row that is not an object is left out */
function rowsAt(json: unknown, path: readonly string[]): Row[] | null {
  let at = json;
  for (const k of path) at = at !== null && typeof at === "object" ? (at as Row)[k] : undefined;
  return Array.isArray(at) ? at.filter((r): r is Row => r !== null && typeof r === "object" && !Array.isArray(r)) : null;
}

/** a row's own id when it is a positive whole number */
const ownId = (v: unknown): string | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? String(v) : null);

/** the id in 富途's link: the number after /flash/. Its links as recorded (2026-12-05) end in a slug of the title
 * (…/flash/1006582738/musk-i-am-unaware-of-…), which linkId would read */
function futuLinkId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let path: string;
  try {
    path = new URL(raw).pathname;
  } catch {
    return null;
  }
  return /^\/flash\/(\d{1,20})(?:\/|$)/.exec(path)?.[1] ?? null;
}

/** what a row gives its item; `id` names it from its title, and none of it is cleaned yet */
interface RowRead {
  time: string | null;
  title: unknown;
  text: unknown;
  id: (title: string) => string;
  url?: string | null;
  importance?: "high" | null;
}

/** a row as an item: its own title, else the stand-in of its text, then both made plain and bounded; null when its time does not read or
 * it makes no title */
function item(source: FlashId, r: RowRead): BusItemIn | null {
  if (r.time === null) return null;
  const own = plainText(r.title, TITLE_MAX);
  // the stand-in is read from the raw text: plain text has its line breaks folded away
  const title = own !== "" ? own : plainText(standInTitle(typeof r.text === "string" ? r.text : ""), TITLE_MAX);
  if (title === "") return null;
  const summary = plainText(r.text, SUMMARY_MAX);
  return {
    id: `${source}:${r.id(title)}`,
    source,
    outlet: OUTLETS[source],
    time: r.time,
    title,
    summary,
    url: r.url ?? null,
    symbols: source === "futu" ? tickerTags(`${title} ${summary}`) : [],
    lang: "zh",
    importance: r.importance ?? null,
  };
}

/** each row's item, the rows that do not read left out; null when the answer is not the feed's shape */
function parse(json: unknown, path: readonly string[], read: (row: Row) => BusItemIn | null): BusItemIn[] | null {
  const rows = rowsAt(json, path);
  if (rows === null) return null;
  const out: BusItemIn[] = [];
  for (const row of rows) {
    const it = read(row);
    if (it) out.push(it);
  }
  return out;
}

/** 财联社: `data.roll_data[]` — title, content, ctime (epoch s), level; its own id, else a hash of ctime and the title */
export function parseCls(json: unknown): BusItemIn[] | null {
  return parse(json, ["data", "roll_data"], (row) =>
    item("cls", {
      time: epochIso(row.ctime),
      title: row.title,
      text: row.content,
      id: (title) => ownId(row.id) ?? hashId(String(row.ctime), title),
      importance: row.level === "A" || row.level === "B" ? "high" : null,
    }),
  );
}

/** 富途: `data.data.news[]` — title, content, time (epoch s), detailUrl; the id in the link, else a hash of time and the title */
export function parseFutu(json: unknown): BusItemIn[] | null {
  return parse(json, ["data", "data", "news"], (row) =>
    item("futu", {
      time: epochIso(row.time),
      title: row.title,
      text: row.content,
      id: (title) => futuLinkId(row.detailUrl) ?? hashId(String(row.time), title),
      url: httpsUrl(row.detailUrl),
    }),
  );
}

/** 东方财富: `data.fastNewsList[]` — title, summary, showTime (Beijing), code (the article's, in its link); the code, else a hash of
 * showTime and the title */
export function parseEm(json: unknown): BusItemIn[] | null {
  return parse(json, ["data", "fastNewsList"], (row) => {
    const code = typeof row.code === "string" && /^[A-Za-z0-9]{1,40}$/.test(row.code) ? row.code : null;
    return item("em", {
      time: beijingIso(row.showTime),
      title: row.title,
      text: row.summary,
      id: (title) => code ?? hashId(String(row.showTime), title),
      url: code === null ? null : `https://finance.eastmoney.com/a/${code}.html`,
    });
  });
}

/** 新浪: `result.data.feed.list[]` — create_time (Beijing), rich_text, and no title (its stand-in is the title); its own id, else a hash
 * of create_time and the text's first SINA_HASHED characters */
export function parseSina(json: unknown): BusItemIn[] | null {
  return parse(json, ["result", "data", "feed", "list"], (row) =>
    item("sina", {
      time: beijingIso(row.create_time),
      title: undefined,
      text: row.rich_text,
      id: () => ownId(row.id) ?? hashId(String(row.create_time), plainText(row.rich_text, SINA_HASHED)),
    }),
  );
}

/** 同花顺: `data.list[]` — title, digest, rtime (epoch s), url; the id in the link, else a hash of rtime and the title */
export function parseThs(json: unknown): BusItemIn[] | null {
  return parse(json, ["data", "list"], (row) =>
    item("ths", {
      time: epochIso(row.rtime),
      title: row.title,
      text: row.digest,
      id: (title) => linkId(row.url) ?? hashId(String(row.rtime), title),
      url: httpsUrl(row.url),
    }),
  );
}
