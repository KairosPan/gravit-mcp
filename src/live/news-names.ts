/** A US SHARE'S NAMES, which the face matches news against (spec 2026-12-04-followed-company-news-design.md §5.4): its English name, the US
 * stocks line's (core.ts stocksName) or, where the line gives none, Tencent's own for the share; and its Chinese name, Tencent's US quote's
 * where Tencent has one (qt.gtimg.cn, one GET for every symbol not kept, over the core's one local guard). An answer is kept a day when
 * both halves answered (a name, or a sure none), else ten minutes. Nothing is stripped: the face's alias builder drops "Inc", "Corp" and
 * the like (plan 2). Never throws, never logs. The US stocks line comes as a function and its refusal as a type, so this module stays out
 * of us-quotes.ts's import cycle (news-imports.test.ts). */
import type { Refusal } from "../core/errors.ts";
import type { CnHttp } from "./cn-http.ts";
import { decodeGbk } from "./cn-quotes.ts";
import { retryOnce } from "./local-http.ts";
import { NEWS_US_TICKER, plainText } from "./news-text.ts";

/** an answer is kept a day when both halves answered, ten minutes when one did not; the US line's name is waited for six seconds at
 * most; one ask names thirty shares at most */
export const NAMES_KEEP_MS = 86_400_000,
  NAMES_RETRY_MS = 600_000,
  NAMES_WAIT_MS = 6_000,
  NAMES_MOST = 30;

/** Tencent's US quote is asked as the Market's other Tencent reads ask it (cn-quotes.ts QUOTE_TIMEOUT_MS); thirty lines fit well inside */
const TENCENT_TIMEOUT_MS = 7_000,
  TENCENT_MAX_BYTES = 65_536;
/** the most of a name kept, in code points */
const NAME_MAX = 120;
/** the field of a Tencent US line that holds its Chinese name (the second), and the one that holds its English name (the 47th) */
const ZH_FIELD = 1,
  EN_FIELD = 46;

/** a US share's English name: a name, undefined when the line answered and has none, or the line's refusal */
export type UsName = (symbol: string) => Promise<string | undefined | Refusal>;
export interface NewsNames {
  names(symbols: readonly string[]): Promise<Record<string, { en: string; zh: string[] }>>;
}

/** Tencent's US quote for the symbols: https://qt.gtimg.cn/q=usNVDA,usINTC */
export function tencentUsUrl(symbols: readonly string[]): string {
  return `https://qt.gtimg.cn/q=${symbols.map((s) => `us${s}`).join(",")}`;
}

/** each `v_us<KEY>="…";` line's `~` fields, by ticker: KEY read back to a ticker, a class share's under either key (`BRK_B` or `BRK.B`,
 * an underscore as the class dot), a line whose KEY is no US ticker left out. KEY is at most 10 characters (a ticker with its class fits),
 * so the pattern never rescans the text from each `v_us` */
function tencentUsLines(text: string): Map<string, string[]> {
  const lines = new Map<string, string[]>();
  for (const [, key, value] of text.matchAll(/v_us([\w.]{1,10})="([^"]*)";/g)) {
    const ticker = key!.replace(/_/g, ".");
    if (NEWS_US_TICKER.test(ticker)) lines.set(ticker, value!.split("~"));
  }
  return lines;
}

/** each `v_us<KEY>="…"` line's second `~` field as plain text, kept only when it holds a \p{Script=Han} character; KEY read back to a
 * ticker (tencentUsLines), by ticker */
export function parseTencentUsNames(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [ticker, fields] of tencentUsLines(text)) {
    const name = plainText(fields[ZH_FIELD], NAME_MAX);
    if (/\p{Script=Han}/u.test(name)) out.set(ticker, name);
  }
  return out;
}

/** each line's 47th `~` field, Tencent's own English name for the share ("Nvidia Corporation"), as plain text, kept only when it holds a
 * letter (\p{L}: a figure such as 0.00 there is no name); by ticker */
export function parseTencentUsEnglish(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [ticker, fields] of tencentUsLines(text)) {
    const name = plainText(fields[EN_FIELD], NAME_MAX);
    if (/\p{L}/u.test(name)) out.set(ticker, name);
  }
  return out;
}

interface Kept {
  en: string;
  zh: string[];
  until: number;
}

/** THE NAMES over `english` (core.ts stocksName) and `http` (the core's local guard; absent: no Chinese name is read). Each symbol not
 * kept is asked side by side: its English name, waited NAMES_WAIT_MS at most, and one Tencent GET for them all, asked once more after a
 * timeout or a network error. A symbol asked while it is being asked waits for that ask */
export function newsNames(deps: { english: UsName; http?: CnHttp | undefined; clock?: () => number }): NewsNames {
  const clock = deps.clock ?? (() => Date.now());
  const kept = new Map<string, Kept>();
  const asking = new Map<string, Promise<Kept>>();

  /** the US line's name: a name, null for a sure none, undefined for no answer (a refusal, a throw, or none within NAMES_WAIT_MS) */
  const lineName = (symbol: string): Promise<string | null | undefined> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), NAMES_WAIT_MS);
    });
    const said = Promise.resolve()
      .then(() => deps.english(symbol))
      .then(
        (got) => (typeof got === "string" ? got : got === undefined ? null : undefined),
        () => undefined,
      );
    return Promise.race([said, late]).finally(() => clearTimeout(timer));
  };

  /** Tencent's Chinese and English names for the symbols, or undefined when the ask failed (a status other than 200, a pause, a throw).
   * No network: no names, and a sure none */
  const tencent = async (symbols: readonly string[]): Promise<{ zh: Map<string, string>; en: Map<string, string> } | undefined> => {
    const http = deps.http;
    if (!http) return { zh: new Map(), en: new Map() };
    try {
      const reply = await retryOnce(() => http(tencentUsUrl(symbols), { timeoutMs: TENCENT_TIMEOUT_MS, maxBytes: TENCENT_MAX_BYTES }));
      if (reply.status !== 200) return undefined;
      const text = decodeGbk(reply.bytes);
      return { zh: parseTencentUsNames(text), en: parseTencentUsEnglish(text) };
    } catch {
      return undefined;
    }
  };

  /** the symbols asked, each answer kept: a day when both halves answered, else NAMES_RETRY_MS */
  const ask = async (symbols: readonly string[]): Promise<Map<string, Kept>> => {
    const [lines, tc] = await Promise.all([Promise.all(symbols.map(lineName)), tencent(symbols)]);
    const at = clock();
    const out = new Map<string, Kept>();
    symbols.forEach((s, i) => {
      const line = lines[i];
      const zh = tc?.zh.get(s);
      const entry: Kept = {
        en: (line ? line : undefined) ?? tc?.en.get(s) ?? "",
        zh: zh !== undefined ? [zh] : [],
        until: at + (line !== undefined && tc !== undefined ? NAMES_KEEP_MS : NAMES_RETRY_MS),
      };
      kept.set(s, entry);
      out.set(s, entry);
    });
    return out;
  };

  return {
    async names(symbols) {
      const now = clock();
      for (const [s, k] of kept) if (now >= k.until) kept.delete(s);
      const asked = [...new Set(symbols)];
      const fresh = asked.filter((s) => !kept.has(s) && !asking.has(s));
      if (fresh.length > 0) {
        const batch = ask(fresh);
        for (const s of fresh) {
          const one = batch.then((m) => m.get(s)!);
          asking.set(s, one);
          void one.finally(() => asking.delete(s));
        }
      }
      const got = await Promise.all(asked.map((s) => kept.get(s) ?? asking.get(s)!));
      const out: Record<string, { en: string; zh: string[] }> = {};
      asked.forEach((s, i) => {
        out[s] = { en: got[i]!.en, zh: [...got[i]!.zh] };
      });
      return out;
    },
  };
}
