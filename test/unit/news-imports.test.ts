/** THE NEWS MODULES' IMPORTS: news-text.ts, news-bus.ts and news-flash.ts stay out of us-quotes.ts's import cycle (us-quotes.ts →
 * public-markets.ts → public-stocks.ts → us-quotes.ts). Under Node's ESM, as tsx runs the Market, a graph that enters that cycle at
 * us-quotes.ts throws before public-stocks.ts can read FRESH_MS; vitest's module runner does not show it, so the sources are read as
 * text. The US ticker's pattern the news modules use is news-text.ts's copy of us-quotes.ts's, tied here so it cannot drift. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NEWS_US_TICKER } from "../../src/live/news-text.ts";
import { US_TICKER } from "../../src/live/us-quotes.ts";

const read = (name: string): string => readFileSync(new URL(`../../src/live/${name}`, import.meta.url), "utf8");
/** each static import or re-export of a source: its specifier, and whether the whole statement is type-only */
const importsOf = (src: string) =>
  [...src.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^;"']*?\bfrom\s+)?["']([^"']+)["']/gm)].map((m) => ({ from: m[2]!, typeOnly: m[1] !== undefined }));
/** the three modules of the cycle */
const CYCLE = /(^|\/)(us-quotes|public-markets|public-stocks)\.ts$/;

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

  it("none of the three ever imports us-quotes, public-markets or public-stocks", () => {
    expect(importsOf(read("news-flash.ts")).map((i) => i.from)).toContain("./news-text.ts");
    for (const name of ["news-text.ts", "news-bus.ts", "news-flash.ts"]) expect(importsOf(read(name)).filter((i) => CYCLE.test(i.from)), name).toEqual([]);
  });
});
