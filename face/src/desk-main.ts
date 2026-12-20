// face/src/desk-main.ts
/** gravit-mcp's always-on desk: gravit-agent's watch and phone bridge with no model and no agent behind them.
 *
 *   npm run desk     # in the repo root or face/; GRAVIT_HOME, GRAVIT_ROOT, FACE_MARKET_URL, FACE_ACCOUNT_URL, GRAVIT_SEAT,
 *                    # ALPHA_EDGAR_USER_AGENT, FACE_MEMORY_DIR and FACE_MEMORY_HOME say where things are
 *
 * What it does ({@link startDesk}): the watch (src/watch.ts) polls the prices of the names in the book
 * (`desk/holdings.yml`, `desk/levels.yml`, `desk/rules.yml`, every `strategies/<name>/levels.yml`) on the market
 * calendars, and sends a price, move or gap alert to the phone through the Account; SEC filings (8-K, 8-K/A, Form 4)
 * while `ALPHA_EDGAR_USER_AGENT` names a contact; the news step's matched headlines that carry a hard word, marked
 * unjudged (no judge: no model); the owner's lessons under a price alert while the memory is mounted. No alert
 * promises a note: nothing would write one. The phone bridge answers `/status`, `/pause` and `/mute`; any other text
 * gets one line saying no agent answers here, and only texts sent after the desk started are read - an old `/pause`
 * is never done again.
 *
 * One desk a home: a desk whose watch's lease a live process holds is refused before anything is installed. It is
 * also one desk a phone: gravit-agent's face runs a desk of its own, and two desks send every alert twice - so run one.
 * Nothing starts this but `npm run desk`.
 * @module
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { seatUrl } from "./account-seat.ts";
import {
  appendEvent, deliverAs, deskDir, deskStatus, installAsleepWatch, phoneSentRecorder, readNewsBudget, watchClock, WATCH_LEASE_FILE,
  type PhoneStatus,
} from "./desk.ts";
import { createDeskOutlet } from "./desk-outlet.ts";
import type { DeskClock } from "./desk-session.ts";
import type { EdgarFetch } from "./edgar.ts";
import { listingPrice } from "./follow-listing.ts";
import { followNames } from "./follows.ts";
import { guardedHome } from "./home.ts";
import { deskCalendars, type DeskCalendars } from "./market-clock.ts";
import { marketQuotes, type MarketQuoteSource } from "./market-quotes.ts";
import { marketUrl } from "./market-row.ts";
import { createAlertLessons } from "./memory-alert.ts";
import { memoryOpener } from "./memory.ts";
import { createAccountHoldings } from "./news-holdings.ts";
import { newsBusRead, newsNamesRead } from "./news-read.ts";
import type { NewsStepDeps } from "./news-step.ts";
import { installPhoneBridge, type PhoneBridgeHandle } from "./phone-bridge.ts";
import { createPhoneClient, type PhoneClient } from "./phone.ts";
import { quietOfIdentity } from "./quiet-hours.ts";
import { REPO_ROOT } from "./mcp.ts";
import { createUpstream } from "./upstream.ts";
import { FACE_VERSION } from "./version.ts";
import { installWatch, LEASE_STALE_MS, type WatchHandle } from "./watch.ts";

/** The line the desk opens with. */
export const ONE_DESK =
  "gravit desk: one desk per phone - if gravit-agent's face runs its desk, stop that one (FACE_DESK=0) or every alert comes twice";

export interface StartDeskOptions {
  home: string;
  root: string;
  /** The phone's client; one over the Account at `accountUrl` when absent. */
  phone?: PhoneClient;
  /** The quote source; the Market's at `marketUrl` when absent. */
  quotes?: MarketQuoteSource;
  marketUrl?: string;
  accountUrl?: string;
  calendars?: Partial<DeskCalendars>;
  /** The watch's and the bridge's clock; the wall clock, its timers `unref`'d, when absent. */
  clock?: DeskClock;
  now?: () => number;
  /** `false`: no news step. */
  news?: false;
  /** `false`: no filings, whatever `ALPHA_EDGAR_USER_AGENT` says. */
  edgar?: false;
  memory?: { dir: string; home: string };
  seatName?: string;
  log?: (line: string) => void;
}

/** A desk that runs. */
export interface DeskRun {
  watch: WatchHandle;
  bridge: PhoneBridgeHandle;
  dispose(code: number): Promise<void>;
}

/** Whether a live process holds the home's watch lease: its pid alive and its last beat within the stale bound. */
async function leaseHolder(home: string, now: number): Promise<number | undefined> {
  try {
    const lease = JSON.parse(await readFile(join(deskDir(home), WATCH_LEASE_FILE), "utf8")) as { pid?: unknown; beat?: unknown };
    if (typeof lease.pid !== "number" || typeof lease.beat !== "string") return undefined;
    try { process.kill(lease.pid, 0); } catch (err) { if ((err as NodeJS.ErrnoException).code !== "EPERM") return undefined; }
    return now - Date.parse(lease.beat) < LEASE_STALE_MS ? lease.pid : undefined;
  } catch {
    return undefined;
  }
}

/** Start the desk on `home`, or say why not: a live desk already holds it. */
export async function startDesk(o: StartDeskOptions): Promise<DeskRun | { refused: string }> {
  const now = o.now ?? Date.now;
  const log = o.log ?? ((line: string): void => { console.error(line); });
  const { home, root } = o;
  const holder = await leaseHolder(home, now());
  if (holder !== undefined) return { refused: `a desk already runs on ${home} (pid ${holder}); stop it first` };

  const bootedAt = now();
  const mUrl = o.marketUrl ?? marketUrl();
  const aUrl = o.accountUrl ?? seatUrl();
  const upstream = createUpstream({ marketUrl: mUrl, accountUrl: aUrl, now });
  const quotes = o.quotes ?? marketQuotes({ explore: upstream.explore, quotes: upstream.quotes, now });
  const clock = o.clock ?? watchClock(now);
  const phone = o.phone ?? createPhoneClient({ url: aUrl, onSent: phoneSentRecorder(home, { now, log }) });
  const ready = appendEvent(home, { t: new Date(bootedAt).toISOString(), kind: "boot", pid: process.pid, version: FACE_VERSION, deskEnabled: true }, { log });
  const stopAsleep = installAsleepWatch({ now, append: (event) => appendEvent(home, event, { log }) });
  const outlet = createDeskOutlet({ home, clock, log });

  let watch: WatchHandle | undefined;
  let bridge: PhoneBridgeHandle | undefined;
  const phoneStatus = (): PhoneStatus => bridge?.status() ?? { configured: true, polling: false, networks: [], queued: 0, strangers: 0 };
  bridge = installPhoneBridge({
    phone, home, conversation: outlet, clock, log, startAt: "latest", agentless: true,
    status: () => deskStatus({ home, bootedAt, enabled: true, now, version: FACE_VERSION, phone: phoneStatus, watch: () => watch?.status(), news: () => watch?.newsStatus() }),
    contextFor: (messageId) => watch?.contextFor(messageId),
  });

  const userAgent = process.env.ALPHA_EDGAR_USER_AGENT;
  const edgar = o.edgar === false || !userAgent ? undefined : { fetch: globalThis.fetch as EdgarFetch, userAgent };
  const open = o.memory === undefined ? undefined : memoryOpener({ disabled: false, dir: o.memory.dir, home: o.memory.home });
  const listing = { explore: upstream.explore, quotes: upstream.quotes };
  const followPrice: NewsStepDeps["followPrice"] = async ({ listing: on, symbol }) => {
    if (on === null || on === "US" || on === "unlisted") return { unavailable: `no price read for ${on ?? "a person"}` };
    if (symbol === undefined) return { unavailable: `no symbol on ${on}` };
    return listingPrice(listing, on, symbol);
  };
  const holdings = createAccountHoldings({ holdings: upstream.holdings, account: upstream.account, ...(o.seatName === undefined ? {} : { seatName: o.seatName }) }, { now: () => clock.now() });
  const base = { baseUrl: mUrl };
  watch = installWatch({
    home, root, quotes, clock,
    calendars: deskCalendars(o.calendars ?? {}),
    deliver: deliverAs("alert", (text, opts) => outlet.deliver(text, opts)),
    ...(edgar === undefined ? {} : { edgar }),
    ...(o.news === false ? {} : {
      newsRead: { bus: newsBusRead(base), names: newsNamesRead(base) },
      newsBudget: () => readNewsBudget(home, now()),
      quiet: async () => quietOfIdentity(await upstream.identity("")),
      newsHooks: { follows: () => followNames(home), holdings, followPrice },
    }),
    ...(open === undefined ? {} : { lessons: createAlertLessons({ open, candles: upstream.candles, log, now }) }),
    log,
  });

  let disposing: Promise<void> | undefined;
  return {
    watch,
    bridge,
    dispose(code) {
      disposing ??= (async () => {
        await watch?.dispose();
        await bridge?.dispose();
        stopAsleep();
        await ready;
        await appendEvent(home, { t: new Date(now()).toISOString(), kind: "shutdown", pid: process.pid, code }, { log });
      })();
      return disposing;
    },
  };
}

/** `npm run desk` takes no argument: what it says when given one - the switch's spelling - so a habit from gravit-agent
 * (`npm run desk -- pause`) never starts a second desk. */
export function deskArgsRefusal(args: readonly string[]): string | undefined {
  if (args.length === 0) return undefined;
  return `npm run desk starts the desk and takes no argument; did you mean: npm run desk:ctl -- ${args.join(" ")}`;
}

/** Where the desk reads and sends, from the environment: the face's own names first (`FACE_MARKET_URL`,
 * `FACE_ACCOUNT_URL`, `FACE_MEMORY_DIR`, `FACE_MEMORY_HOME`), then the hub's (`GRAVIT_MARKET_URL`, `GRAVIT_ACCOUNT_URL`,
 * `GRAVIT_MEMORY_DIR`, `GRAVIT_MEMORY_HOME`), then the defaults; the home guarded in a test (src/home.ts). */
export function deskEnv(env: NodeJS.ProcessEnv): { home: string; root: string; marketUrl: string; accountUrl: string; memory?: { dir: string; home: string } } {
  const dir = env.FACE_MEMORY_DIR || env.GRAVIT_MEMORY_DIR;
  const memoryHome = env.FACE_MEMORY_HOME || env.GRAVIT_MEMORY_HOME;
  return {
    home: guardedHome(env),
    root: resolve(env.GRAVIT_ROOT || REPO_ROOT),
    marketUrl: env.FACE_MARKET_URL || env.GRAVIT_MARKET_URL || "http://127.0.0.1:4821",
    accountUrl: env.FACE_ACCOUNT_URL || env.GRAVIT_ACCOUNT_URL || "http://127.0.0.1:4820",
    ...(dir && memoryHome ? { memory: { dir, home: memoryHome } } : {}),
  };
}

async function main(): Promise<void> {
  const refusal = deskArgsRefusal(process.argv.slice(2));
  if (refusal !== undefined) {
    console.error(refusal);
    process.exit(2);
  }
  console.error(ONE_DESK);
  const where = deskEnv(process.env);
  const run = await startDesk(where);
  if ("refused" in run) {
    console.error(`gravit desk: ${run.refused}`);
    process.exit(1);
  }
  console.error(`gravit desk: watching from ${deskDir(where.home)} · market ${where.marketUrl} · account ${where.accountUrl}; stop with Ctrl-C`);
  /* the desk's timers are unref'd: this keeps the process up until a signal */
  const alive = setInterval(() => {}, 1 << 30);
  const stop = (code: number) => async () => {
    clearInterval(alive);
    await run.dispose(code);
    process.exit(code);
  };
  process.on("SIGINT", stop(0));
  process.on("SIGTERM", stop(0));
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
