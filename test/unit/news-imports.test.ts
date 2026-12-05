/** THE NEWS MODULES' IMPORTS: every live/news-*.ts stays out of us-quotes.ts's import cycle (us-quotes.ts → public-markets.ts →
 * public-stocks.ts → us-quotes.ts). Under Node's ESM, as tsx runs the Market, a graph that enters that cycle at us-quotes.ts throws before
 * public-stocks.ts can read FRESH_MS; vitest's module runner does not show it, so the sources are read as text. That reading sees a
 * module's own imports only, so the core and the server, which import the news modules among the rest, are also loaded for real: by tsx,
 * in a child process, building and starting nothing. The US ticker's pattern the news modules use is news-text.ts's copy of
 * us-quotes.ts's, tied here so it cannot drift. */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NEWS_US_TICKER } from "../../src/live/news-text.ts";
import { US_TICKER } from "../../src/live/us-quotes.ts";

const LIVE = new URL("../../src/live/", import.meta.url);
const read = (name: string): string => readFileSync(new URL(name, LIVE), "utf8");
/** every news module: each live/news-*.ts, as the directory holds them now */
const NEWS = readdirSync(LIVE)
  .filter((name) => /^news-.+\.ts$/.test(name))
  .sort();
/** each static import or re-export of a source: its specifier, and whether the whole statement is type-only */
const importsOf = (src: string) =>
  [...src.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^;"']*?\bfrom\s+)?["']([^"']+)["']/gm)].map((m) => ({ from: m[2]!, typeOnly: m[1] !== undefined }));
/** each dynamic import of a source: what is written between its parentheses */
const dynamicImportsOf = (src: string) => [...src.matchAll(/\bimport\s*\(([^)]*)\)/g)].map((m) => m[1]!.trim());
/** the three modules of the cycle, named with or without their extension */
const CYCLE = /(^|\/)(us-quotes|public-markets|public-stocks)(\.[cm]?[jt]s)?$/;
/** a dynamic import's argument that can be read as text: one quoted specifier */
const LITERAL = /^(["'`])([^"'`$]+)\1$/;
/** the Market's package, where its scripts run */
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** the most a real load may take: tsx's own start and a cold transform of the Market's sources, many times over */
const LOAD_MS = 30_000;

describe("the news modules stay out of us-quotes.ts's import cycle", () => {
  it("NEWS_US_TICKER is US_TICKER's pattern", () => {
    expect(NEWS_US_TICKER.source).toBe(US_TICKER.source);
    expect(NEWS_US_TICKER.flags).toBe(US_TICKER.flags);
  });

  it("news-text.ts imports no project module at all", () => {
    const src = read("news-text.ts");
    const imports = importsOf(src);
    expect(imports.map((i) => i.from)).toContain("node:crypto");
    expect(imports.filter((i) => !i.from.startsWith("node:"))).toEqual([]);
    expect(src).not.toMatch(/\bimport\s*\(/);
  });

  it("news-bus.ts imports only news-text.ts, types and node built-ins", () => {
    const src = read("news-bus.ts");
    const imports = importsOf(src);
    expect(imports.map((i) => i.from)).toContain("./news-text.ts");
    expect(imports.filter((i) => !i.typeOnly && !i.from.startsWith("node:") && i.from !== "./news-text.ts")).toEqual([]);
    expect(src).not.toMatch(/\bimport\s*\(/);
  });

  it("the checks below see what they look for", () => {
    const src = 'import { a } from "./us-quotes.ts";\nexport * from "../live/public-markets";\nconst m = await import("./public-stocks.js");';
    expect(importsOf(src).filter((i) => CYCLE.test(i.from)).map((i) => i.from)).toEqual(["./us-quotes.ts", "../live/public-markets"]);
    expect(dynamicImportsOf(src)).toEqual(['"./public-stocks.js"']);
    expect(CYCLE.test(LITERAL.exec('"./public-stocks.js"')![2]!)).toBe(true);
    expect(LITERAL.test("name")).toBe(false);
  });

  it("no news module ever imports us-quotes, public-markets or public-stocks, statically or dynamically", () => {
    expect(NEWS).toEqual(expect.arrayContaining(["news-bus.ts", "news-flash.ts", "news-text.ts"]));
    expect(importsOf(read("news-flash.ts")).map((i) => i.from)).toContain("./news-text.ts");
    for (const name of NEWS) {
      const src = read(name);
      expect(importsOf(src).filter((i) => CYCLE.test(i.from)), name).toEqual([]);
      // a dynamic import names its module in quotes, so that it can be read here, and never one of the cycle
      for (const arg of dynamicImportsOf(src)) {
        const literal = LITERAL.exec(arg);
        expect(literal, `${name}: import(${arg})`).not.toBeNull();
        expect(CYCLE.test(literal![2]!), `${name}: import(${arg})`).toBe(false);
      }
    }
  });

  it("the core and the server load under Node's own ESM, as tsx runs the Market, and exit at once", () => {
    // test/fixtures/load-market.ts imports src/core.ts, then src/server.ts, and prints "loaded": nothing built, no socket, no network
    const r = spawnSync("node_modules/.bin/tsx", ["test/fixtures/load-market.ts"], { cwd: ROOT, encoding: "utf8", timeout: LOAD_MS });
    expect({ status: r.status, signal: r.signal, stdout: r.stdout.trim() }, r.stderr).toEqual({ status: 0, signal: null, stdout: "loaded" });
  });
});
