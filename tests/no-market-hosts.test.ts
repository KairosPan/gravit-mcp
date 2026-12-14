import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/* China is the market's (market/src/live/cn-*.ts), reached through the Account: the face reads
 * it through the proxy and reaches no market host of its own, with no
 * direct-to-upstream fallback. So is the news: Benzinga's (through Alpaca) and Finnhub's are
 * read by the Market alone, with its keys, and the face names neither vendor's host.
 * face/plugins/ is walked too: its rows reach the market at its loopback origin
 * (plugins/lib/market-origin.mjs), never upstream. */
const FACE = join(dirname(fileURLToPath(import.meta.url)), "..");
const MARKET_HOST = /gtimg\.cn|finance\.qq\.com|eastmoney\.com|51ifind\.com|naver\.com|twse\.com\.tw|sinajs\.cn|alpaca\.markets|finnhub\.io/;

function sources(dir: string): [string, string][] {
  const out: [string, string][] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") out.push(...sources(path));
    } else if (/\.(ts|js|mjs)$/.test(entry.name)) {
      out.push([relative(FACE, path), readFileSync(path, "utf8")]);
    }
  }
  return out;
}

/* The one exception is cut out before matching: the spec puts the Market's hosts, Tencent's among them, in the
 * picture reader's deny-list (src/link-preview.ts NEVER_READ_HOSTS), which names them so the face never reads them.
 * The rest of that file, comments included, is matched like any other. */
function withoutDenyList(file: string, text: string): string {
  if (file !== join("src", "link-preview.ts")) return text;
  const cut = /export const NEVER_READ_HOSTS[\s\S]*?\];/g;
  assert.equal(text.match(cut)?.length, 1, "NEVER_READ_HOSTS's literal, cut once");
  return text.replace(cut, "");
}

test("the face's own source names no market host", async () => {
  const files = [...sources(join(FACE, "src")), ...sources(join(FACE, "client")), ...sources(join(FACE, "plugins"))];
  assert.ok(files.length > 100, `walked ${files.length} files`);
  assert.ok(files.some(([file]) => file === join("src", "link-preview.ts")), "the picture reader is walked");
  for (const [file, text] of files) assert.doesNotMatch(withoutDenyList(file, text), MARKET_HOST, file);
});

test("main.ts mounts no quote, search or China route", async () => {
  const main = readFileSync(join(FACE, "src", "main.ts"), "utf8");
  assert.doesNotMatch(main, /registerQuoteRoutes|registerSymbolSearchRoute|registerCnRankRoute|registerCnCandlesRoute/);
});
