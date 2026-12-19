import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** `npm run market` reads the repo's .env.ifind, then its .env.news, each when it exists: the script's own command form, run on fixture env
 * files in place of the real ones and a fixture script in place of the server, hands both files' variables to the process — goes on
 * without either file — and leaves a variable the shell already set as it was */
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const script = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> }).scripts.market!;

const IFIND = "test/fixtures/env-file.fixture";
const NEWS = "test/fixtures/env-news.fixture";
const NONE = "test/fixtures/no-such.fixture";

const run = (ifind: string, news: string, set: Record<string, string> = {}) => {
  const [bin, ...args] = script.replace("../.env.ifind", ifind).replace("../.env.news", news).replace("src/server.ts", "test/fixtures/print-env.ts").split(" ");
  const env = { ...process.env };
  delete env.MARKET_FIXTURE_TOKEN;
  delete env.MARKET_FIXTURE_NEWS;
  return spawnSync(`node_modules/.bin/${bin!}`, args, { cwd: ROOT, env: { ...env, ...set }, encoding: "utf8" });
};

describe("the market script", () => {
  it("reads ../.env.ifind, then ../.env.news, through --env-file-if-exists", () => {
    expect(script).toBe("tsx --env-file-if-exists=../.env.ifind --env-file-if-exists=../.env.news src/server.ts");
  });
  it("hands both env files' variables to the process", () => {
    const r = run(IFIND, NEWS);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("from-the-fixture from-the-news-fixture");
  });
  it("goes on without either file", () => {
    for (const [ifind, news, out] of [
      [NONE, NONE, "unset unset"],
      [IFIND, NONE, "from-the-fixture unset"],
      [NONE, NEWS, "unset from-the-news-fixture"],
    ] as const) {
      const r = run(ifind, news);
      expect(r.status).toBe(0);
      expect(r.stdout.trim()).toBe(out);
    }
  });
  it("a variable already set is not overridden by the file", () => {
    const r = run(IFIND, NEWS, { MARKET_FIXTURE_NEWS: "from-the-shell" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toMatch(/ from-the-shell$/);
  });
});
