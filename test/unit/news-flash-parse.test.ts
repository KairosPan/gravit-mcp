/** THE FIVE FLASH FEEDS' REQUESTS AND PARSERS (live/news-flash.ts) and the clocks and tags they read with (live/news-text.ts): each
 * request as AKShare 1.18.94 builds it, and each raw answer's rows as the bus's items — over raw answers built here in each feed's shape,
 * and over the five answers recorded once on 2026-12-05 (test/fixtures/news, its README). Nothing leaves the process. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { BusItemIn } from "../../src/live/news-bus.ts";
import { clsUrl, EM_URL, FUTU_URL, parseCls, parseEm, parseFutu, parseSina, parseThs, SINA_URL, THS_URL, type FlashId } from "../../src/live/news-flash.ts";
import { beijingIso, epochIso, hashId, tickerTags } from "../../src/live/news-text.ts";

/** Tesla's FSD v15 item (spec §4), as each feed carried it */
const FSD = Date.parse("2026-11-22T01:04:17Z");
const CLS = { data: { roll_data: [
  { id: 2212345, title: "特斯拉向用户推送FSD v15", content: "【特斯拉向用户推送FSD v15】财联社11月22日电，特斯拉开始推送 FSD v15。", ctime: 1795309457, level: "B" },
  { title: "", content: "财联社11月22日电，美联储理事称不急于降息。其他内容", ctime: 1795309400, level: "C" } ] } };
const FUTU = { data: { data: { news: [{ title: "特斯拉向用户推送FSD v15", content: "特斯拉(TSLA.O)开始推送 FSD v15，英伟达（NVDA.O）与 (BRK.B.N) 亦被提及", time: 1795309445, detailUrl: "https://news.futunn.com/flash/19123456?src=3" }] } } };
const EM = { data: { fastNewsList: [{ title: "特斯拉向用户推送FSD v 15", summary: "特斯拉开始推送 FSD v15。", showTime: "2026-11-22 09:04:17", code: "202611223571234567" }] } };
const SINA = { result: { data: { feed: { list: [
  { id: 4512345, create_time: "2026-11-22 09:04:30", rich_text: "【特斯拉向用户推送FSD v15】特斯拉开始推送 FSD v15。" },
  { create_time: "2026-11-22 09:03:00", rich_text: "美联储理事称不急于降息！其他内容" } ] } } } };
const THS = { data: { list: [{ title: "特斯拉向用户推送FSDv15", digest: "特斯拉开始推送 FSD v15。", rtime: "1795309353", url: "https://news.10jqka.com.cn/20261122/c672345678.shtml" }] } };

const first = (items: BusItemIn[] | null): BusItemIn => {
  expect(items).not.toBeNull();
  return items![0]!;
};

describe("the five flash feeds' requests", () => {
  it("builds each feed's request as AKShare does", () => {
    expect(clsUrl(1_795_309_457_000)).toBe(
      "https://www.cls.cn/v1/roll/get_roll_list?app=CailianpressWeb&category=&last_time=1795309457&os=web&refresh_type=1&rn=20&sv=8.4.6&sign=f2ba204e917f7964c4a572fb2e62d0d1",
    );
    // the request the coordinator sent on 2026-12-05, which 财联社 answered with 200 (the fixtures' README)
    expect(clsUrl(1_796_457_230_999)).toBe(
      "https://www.cls.cn/v1/roll/get_roll_list?app=CailianpressWeb&category=&last_time=1796457230&os=web&refresh_type=1&rn=20&sv=8.4.6&sign=4b3b8c8d1878f1db5fa00d2cbf46d193",
    );
    expect(FUTU_URL).toBe("https://news.futunn.com/news-site-api/main/get-flash-list?pageSize=50");
    expect(EM_URL).toBe("https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=200&req_trace=1710315450384");
    expect(SINA_URL).toBe("https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=20&zhibo_id=152&tag_id=0&dire=f&dpc=1&pagesize=20&type=1");
    expect(THS_URL).toBe("https://news.10jqka.com.cn/tapp/news/push/stock?page=1&tag=&track=website");
  });
});

describe("the five flash feeds' parsers", () => {
  it("reads 财联社's raw rows: its own id, its 重点 level, a stand-in title", () => {
    const items = parseCls(CLS)!;
    expect(items[0]).toEqual({
      id: "cls:2212345", source: "cls", outlet: "财联社", time: "2026-11-22T01:04:17.000Z",
      title: "特斯拉向用户推送FSD v15", summary: CLS.data.roll_data[0]!.content, url: null, symbols: [], lang: "zh",
      importance: "high",
    });
    expect(items[1]!.title).toBe("财联社11月22日电，美联储理事称不急于降息");
    expect(items[1]!.importance).toBeNull();
    expect(items[1]!.id).toBe("cls:" + hashId("1795309400", "财联社11月22日电，美联储理事称不急于降息"));
  });

  it("reads 富途's rows: its link's id and its tickers as tags", () => {
    expect(first(parseFutu(FUTU))).toMatchObject({
      id: "futu:19123456", time: "2026-11-22T01:04:05.000Z", symbols: ["TSLA", "NVDA", "BRK.B"],
      url: "https://news.futunn.com/flash/19123456?src=3", outlet: "富途",
    });
    // 富途's links as recorded carry a slug of the title after the id: the id is the number, never the slug
    const slugged = { data: { data: { news: [{ ...FUTU.data.data.news[0]!, detailUrl: "https://news.futunn.com/flash/1006582738/musk-i-am-unaware-of-any-entity-outside-of-china" }] } } };
    expect(first(parseFutu(slugged)).id).toBe("futu:1006582738");
    // each tag once, in order; a bracket that is not a US ticker's tag is no tag
    expect(tickerTags("(TSLA.O) （AAPL.N）(TSLA.O) (688795) (吉瓦时) (TOOLONG.O) (MSFT.OQ)")).toEqual(["TSLA", "AAPL"]);
  });

  it("reads 东方财富's rows: Beijing time, the code as id and link", () => {
    expect(first(parseEm(EM))).toMatchObject({
      id: "em:202611223571234567", time: "2026-11-22T01:04:17.000Z", url: "https://finance.eastmoney.com/a/202611223571234567.html",
      summary: "特斯拉开始推送 FSD v15。",
    });
  });

  it("reads 新浪's rows: no title of its own, its id or a hash", () => {
    const items = parseSina(SINA)!;
    expect(items[0]).toMatchObject({ id: "sina:4512345", title: "特斯拉向用户推送FSD v15", time: "2026-11-22T01:04:30.000Z", url: null });
    expect(items[1]).toMatchObject({ title: "美联储理事称不急于降息", id: "sina:" + hashId("2026-11-22 09:03:00", "美联储理事称不急于降息！其他内容") });
  });

  it("reads 同花顺's rows: its own id when that is a string of digits, else the id in its link", () => {
    expect(first(parseThs(THS))).toMatchObject({ id: "ths:c672345678", time: "2026-11-22T01:02:33.000Z" });
    const row = THS.data.list[0]!;
    expect(first(parseThs({ data: { list: [{ ...row, id: "672345678" }] } })).id).toBe("ths:672345678");
    // an id that is not a string of digits is not taken
    for (const id of [672345678, "c672345678", "", "12 34"]) expect(first(parseThs({ data: { list: [{ ...row, id }] } })).id, String(id)).toBe("ths:c672345678");
  });

  it("the fallback ids: a hash of the row's time and title where it gives no id of its own", () => {
    // 富途 with no /flash/<n> in its link, or no link
    const futu = FUTU.data.data.news[0]!;
    const futuHash = "futu:" + hashId("1795309445", "特斯拉向用户推送FSD v15");
    for (const detailUrl of ["https://news.futunn.com/news/abc", "https://news.futunn.com/flash/abc", "not a link", undefined]) {
      expect(first(parseFutu({ data: { data: { news: [{ ...futu, detailUrl }] } } })).id, String(detailUrl)).toBe(futuHash);
    }
    // 东方财富 with a code that is not 1–40 of [A-Za-z0-9]: no link either
    const em = EM.data.fastNewsList[0]!;
    for (const code of ["2026/1122", "a".repeat(41), "", 202611223571234567, undefined]) {
      const it = first(parseEm({ data: { fastNewsList: [{ ...em, code }] } }));
      expect([it.id, it.url], String(code)).toEqual(["em:" + hashId("2026-11-22 09:04:17", "特斯拉向用户推送FSD v 15"), null]);
    }
    // 同花顺 with neither an id of its own nor one in its link
    const ths = THS.data.list[0]!;
    for (const url of ["https://news.10jqka.com.cn/", "https://news.10jqka.com.cn/2026/a.b.c.shtml", "not a link"]) {
      expect(first(parseThs({ data: { list: [{ ...ths, url }] } })).id, url).toBe("ths:" + hashId("1795309353", "特斯拉向用户推送FSDv15"));
    }
  });

  describe("in any zone", () => {
    const tz = process.env.TZ;
    afterEach(() => {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    });

    it("Tesla's FSD v15 reads as one instant in all five, in New York's zone and in UTC", () => {
      const times = () => [parseCls(CLS), parseFutu(FUTU), parseEm(EM), parseSina(SINA), parseThs(THS)].map((items) => first(items).time);
      process.env.TZ = "America/New_York";
      expect(new Date(FSD).getTimezoneOffset()).toBe(300);
      const ny = times();
      process.env.TZ = "UTC";
      expect(new Date(FSD).getTimezoneOffset()).toBe(0);
      const utc = times();
      expect(ny).toEqual(utc);
      for (const t of ny) expect(Math.abs(Date.parse(t) - FSD)).toBeLessThanOrEqual(120_000);
    });
  });

  it("an answer not in its feed's shape is null; a row that does not read is skipped", () => {
    expect(parseCls({})).toBeNull();
    expect(parseCls({ data: { roll_data: "x" } })).toBeNull();
    expect(parseEm(null)).toBeNull();
    expect(parseSina("<html>")).toBeNull();

    const cls = parseCls({ data: { roll_data: [{ ...CLS.data.roll_data[0]!, ctime: "abc" }, CLS.data.roll_data[1]!] } })!;
    expect(cls.map((i) => i.id)).toEqual(["cls:" + hashId("1795309400", "财联社11月22日电，美联储理事称不急于降息")]);
    const em = parseEm({ data: { fastNewsList: [{ ...EM.data.fastNewsList[0]!, showTime: "2026-13-45 99:00:00" }, { ...EM.data.fastNewsList[0]!, code: "2" }] } })!;
    expect(em.map((i) => i.id)).toEqual(["em:2"]);
    const ths = parseThs({ data: { list: [{ ...THS.data.list[0]!, title: "", digest: "" }, THS.data.list[0]!] } })!;
    expect(ths.map((i) => i.id)).toEqual(["ths:c672345678"]);

    expect(beijingIso("2026-02-30 10:00:00")).toBeNull();
    expect(epochIso(12)).toBeNull();
  });
});

describe("the recorded answers", () => {
  const readme = readFileSync(new URL("../fixtures/news/README.md", import.meta.url), "utf8");
  /** the README's log: each flash file's recording time, for those answered 200 */
  const recorded = [...readme.matchAll(/^(\S+Z) 200 \d+ flash-([a-z]+)\.json /gm)].map((m) => ({ at: Date.parse(m[1]!), feed: m[2] as FlashId }));
  const PARSE: Record<FlashId, (json: unknown) => BusItemIn[] | null> = { cls: parseCls, futu: parseFutu, em: parseEm, sina: parseSina, ths: parseThs };
  const answer = (feed: FlashId): unknown => JSON.parse(readFileSync(new URL(`../fixtures/news/flash-${feed}.json`, import.meta.url), "utf8"));

  it("the README logs all five as answered", () => {
    expect(recorded.map((r) => r.feed).sort()).toEqual(["cls", "em", "futu", "sina", "ths"]);
  });

  it("the recorded answers read", () => {
    for (const { feed, at } of recorded) {
      const items = PARSE[feed](answer(feed));
      expect(items, feed).not.toBeNull();
      expect(items!.length, feed).toBeGreaterThan(0);
      for (const it of items!) {
        expect(it.id.startsWith(`${feed}:`), it.id).toBe(true);
        expect(it.time, it.id).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        const t = Date.parse(it.time);
        expect(t, it.id).toBeGreaterThanOrEqual(Date.parse("2026-12-01T00:00:00Z"));
        expect(t, it.id).toBeLessThanOrEqual(at + 300_000);
        expect(Array.from(it.title).length, it.id).toBeGreaterThanOrEqual(1);
        expect(Array.from(it.title).length, it.id).toBeLessThanOrEqual(200);
        expect(Array.from(it.summary).length, it.id).toBeLessThanOrEqual(600);
        if (it.url !== null) expect(it.url.startsWith("https://"), it.id).toBe(true);
        expect(it.lang, it.id).toBe("zh");
      }
    }
  });

  it("财联社's, 新浪's and 同花顺's ids are the rows' own, as the README finds them on every row; 富途's is the number in its link", () => {
    const rows = (feed: FlashId, ...path: string[]) => path.reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], answer(feed)) as Array<{ id: unknown }>;
    expect(parseCls(answer("cls"))!.map((i) => i.id)).toEqual(rows("cls", "data", "roll_data").map((r) => `cls:${r.id}`));
    expect(parseSina(answer("sina"))!.map((i) => i.id)).toEqual(rows("sina", "result", "data", "feed", "list").map((r) => `sina:${r.id}`));
    const ths = rows("ths", "data", "list");
    expect(ths).toHaveLength(20);
    for (const r of ths) expect(r.id, String(r.id)).toMatch(/^\d+$/);
    expect(parseThs(answer("ths"))!.map((i) => i.id)).toEqual(ths.map((r) => `ths:${r.id}`));
    // in every recorded 富途 row, the number after /flash/ in its link is the row's own id
    const futu = parseFutu(answer("futu"))!;
    expect(futu.map((i) => i.id)).toEqual(rows("futu", "data", "data", "news").map((r) => `futu:${r.id}`));
    // the tags 富途 wrote that day: (AAPL.O) and (TSM.N) in one item, (NVDA.O) in another
    expect(futu.flatMap((i) => i.symbols)).toEqual(["AAPL", "TSM", "NVDA"]);
  });

  it("财联社's link is its row's shareurl, when that is https", () => {
    const rows = (answer("cls") as { data: { roll_data: Array<{ shareurl: unknown }> } }).data.roll_data;
    const items = parseCls(answer("cls"))!;
    expect(items).toHaveLength(20);
    for (const it of items) expect(it.url?.startsWith("https://api3.cls.cn/share/article/"), it.id).toBe(true);
    expect(items.map((i) => i.url)).toEqual(rows.map((r) => r.shareurl));
    // a link that is not https is no link
    const row = { ...CLS.data.roll_data[0]!, shareurl: "http://api3.cls.cn/share/article/2212345" };
    expect(first(parseCls({ data: { roll_data: [row] } })).url).toBeNull();
  });
});
