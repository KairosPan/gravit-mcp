// face/src/mcp-tools.ts
/** The face's tools as gravit-mcp's MCP server serves them (src/mcp.ts) - gravit-agent's tools that need no model and
 * no dsh, over the Market and the Account and the face's own records under its home:
 *
 * - `analog_events`, `read_through`: the event analog and the read-through, their services made here
 *   (plugins/analog, plugins/readthrough). Every source an analog call names is stored unopened: nothing here sees which
 *   pages the client read.
 * - `desk_quotes`, `desk_headlines` (src/desk-tools.ts), `news_stories` (src/news-tools.ts), `follow_list` and
 *   `follow_propose` (src/follow-tools.ts) as they were. `follow_propose` stores a proposal the owner confirms in a
 *   terminal (`npm run desk:ctl -- confirm <id>`); there are no turns here, so the client's own approval stands where
 *   the operator's turn was checked. It is the one write.
 * - `desk_state`: the desk read from its files - whether a desk runs on this home (its watch's lease), the pause, the
 *   mute, today's alerts, the last boots.
 * - `desk_brief`, `desk_report`: the data blocks gravit-agent's pre-close brief and pre-market report handed a model
 *   turn (src/brief.ts, src/report.ts). The client writes the text; the `pre-close-brief` and `pre-market-report`
 *   prompts say how. Each `desk_brief` that succeeds is marked in `briefs.jsonl` (never gravit-agent's firing ledger),
 *   so a brief on a later day counts the alerts since it.
 *
 * Each tool answers text: a value as JSON, or the tool's own rendering; an `{ error }` value or a throw is `isError`.
 * @module
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { runAnalogEvents, EVENTS_DESCRIPTION, EVENTS_PARAMETERS } from "../plugins/analog/events-row.mjs";
import { createAnalogViews } from "../plugins/analog/views-row.mjs";
import { createReadThrough } from "../plugins/readthrough/service-row.mjs";
import { READ_THROUGH_DESCRIPTION, READ_THROUGH_PARAMETERS, runReadThrough } from "../plugins/readthrough/tool-row.mjs";
import { briefProducer } from "./brief.ts";
import {
  ALERTS_FILE, appendRecord, deskDir, readEvents, readMuteState, readOffState, readRecords, runsOf, WATCH_LEASE_FILE,
} from "./desk.ts";
import { deskToolDefinitions, deskSecrets, type DeskToolDefinition } from "./desk-tools.ts";
import { etDate } from "./et.ts";
import { followToolDefinitions } from "./follow-tools.ts";
import { followOps } from "./follows.ts";
import { sessionFor, xnysWindow, type MarketSession } from "./market-clock.ts";
import { marketNews } from "./market-news.ts";
import { marketQuotes } from "./market-quotes.ts";
import { readBriefMemory } from "./memory-brief.ts";
import { memoryOpener } from "./memory.ts";
import { createBusHeadlines } from "./news-headlines.ts";
import { newsBusRead, newsNamesRead } from "./news-read.ts";
import { newsToolDefinitions } from "./news-tools.ts";
import type { ProducerOutput } from "./producer.ts";
import { wireReadThrough } from "./readthrough.ts";
import { reportProducer } from "./report.ts";
import { reportStatusReader, STRATEGY_NAME } from "./strategy-memory.ts";
import { dshParamsToJsonSchema } from "./schema.ts";
import type { Upstream } from "./upstream.ts";

/** One tool as the server lists and calls it. */
export interface FaceTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  call(args: Record<string, unknown>, signal: AbortSignal): Promise<ToolAnswer>;
}
export type ToolAnswer = { content: { type: "text"; text: string }[]; isError?: true };

export interface FaceToolsDeps {
  home: string;
  root: string;
  upstream: Upstream;
  /** The Market for the news reads; `FACE_MARKET_URL` or the default when absent. */
  marketUrl?: string;
  /** The owner's memory, mounted: its install and its home. None: the report's status and the brief's memory are
   * "not connected". */
  memory?: { dir: string; home: string };
  now?: () => number;
}

const text = (t: string, isError = false): ToolAnswer => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true as const } : {}) });
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** A desk tool definition (gravit-agent's dsh shape) as an MCP tool: its JSON Schema as is, its value rendered. */
function fromDefinition(def: DeskToolDefinition, readOnly: boolean): FaceTool {
  return {
    name: def.name,
    description: def.description,
    inputSchema: def.parameters,
    readOnly,
    async call(args, signal) {
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(def.timeoutMs)]);
      try {
        const value = await def.execute(args, { signal: bounded });
        const rendered = def.output.render(args, value).map((c) => c.text).join("\n");
        return text(rendered, isRecord(value) && typeof value.error === "string");
      } catch (err) {
        return text(errText(err), true);
      }
    },
  };
}

/** A producer's output as a tool's answer: its text, or its error with whatever it wrote. */
function fromProducer(out: ProducerOutput): ToolAnswer {
  return out.ok ? text(out.text) : text(out.text === undefined ? out.error : `${out.error}\n${out.text}`, true);
}

/** The XNYS session of `date`, else the next one within ten days: what a brief or a report is read for. */
function sessionOf(date: string): MarketSession | undefined {
  const window = xnysWindow(date, 10);
  const today = sessionFor(window, date);
  return typeof today === "object" ? today : window.sessions.find((s) => s.date >= date);
}

/** The lease the desk's watch holds while a desk runs on this home: its pid and last beat, or none. */
async function deskRunning(home: string, now: number): Promise<{ running: boolean; pid?: number; since?: string; beat?: string }> {
  try {
    const lease = JSON.parse(await readFile(join(deskDir(home), WATCH_LEASE_FILE), "utf8")) as { pid?: unknown; since?: unknown; beat?: unknown };
    if (typeof lease.pid !== "number" || typeof lease.beat !== "string") return { running: false };
    let alive = false;
    try { process.kill(lease.pid, 0); alive = true; } catch (err) { alive = (err as NodeJS.ErrnoException).code === "EPERM"; }
    const fresh = now - Date.parse(lease.beat) < 120_000;
    return { running: alive && fresh, pid: lease.pid, ...(typeof lease.since === "string" ? { since: lease.since } : {}), beat: lease.beat };
  } catch {
    return { running: false };
  }
}

/** Where `desk_brief` marks each brief it gave, apart from the firing ledger gravit-agent's clock reads. */
export const BRIEFS_FILE = "briefs.jsonl";

export function faceTools(deps: FaceToolsDeps): FaceTool[] {
  const { home, root, upstream } = deps;
  const now = deps.now ?? Date.now;
  const quotes = marketQuotes({ explore: upstream.explore, quotes: upstream.quotes, now });
  const base = deps.marketUrl === undefined ? {} : { baseUrl: deps.marketUrl };
  const headlines = createBusHeadlines({ bus: newsBusRead(base), names: newsNamesRead(base), legacy: marketNews(base), now });
  const desk = deskToolDefinitions({
    quotes,
    readState: () => Promise.reject(new Error("desk_state is served from the desk's files")),
    news: (symbols, since) => headlines(symbols, since),
    now,
  });
  const news = newsToolDefinitions({ home, now });
  const follows = followToolDefinitions(followOps({ home, now }), {
    home,
    operatorTurn: () => true,
    hasSecret: (t) => deskSecrets(process.env).some((s) => t.includes(s)),
    listing: { explore: upstream.explore, quotes: upstream.quotes },
    now,
  });
  const open = deps.memory === undefined ? memoryOpener(undefined) : memoryOpener({ disabled: false, dir: deps.memory.dir, home: deps.memory.home });

  const analog = createAnalogViews({ viewsDir: join(home, "face", "analog", "views"), ...(deps.marketUrl === undefined ? {} : { market: deps.marketUrl }) });
  const readThrough = createReadThrough({ recordDir: join(home, "face", "readthrough") });
  wireReadThrough(readThrough, { quotes, root, now });

  const pick = (list: DeskToolDefinition[], name: string): DeskToolDefinition => list.find((d) => d.name === name)!;

  const analogTool: FaceTool = {
    name: "analog_events",
    description: EVENTS_DESCRIPTION,
    inputSchema: dshParamsToJsonSchema(EVENTS_PARAMETERS),
    readOnly: true,
    async call(args) {
      try {
        return text(await runAnalogEvents(analog, args));
      } catch (err) {
        return text(errText(err), true);
      }
    },
  };
  const readThroughTool: FaceTool = {
    name: "read_through",
    description: READ_THROUGH_DESCRIPTION,
    inputSchema: dshParamsToJsonSchema(READ_THROUGH_PARAMETERS),
    readOnly: true,
    async call(args) {
      try {
        return text(await runReadThrough(readThrough, args, { sessionId: "mcp", desk: false }));
      } catch (err) {
        return text(errText(err), true);
      }
    },
  };
  const stateTool: FaceTool = {
    name: "desk_state",
    description:
      "What the desk knows about itself, read from its files under the face's home: whether a desk runs on this home now " +
      "(its watch's lease: pid, since, last beat), the pause (off) and the mute in force, today's alerts sent and " +
      "suppressed (New York's date), and the last ten boots and shutdowns. A read.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    readOnly: true,
    async call() {
      try {
        const at = now();
        const [running, off, mute, events, alerts] = await Promise.all([
          deskRunning(home, at),
          readOffState(home, () => at),
          readMuteState(home, () => at),
          readEvents(home),
          readRecords(home, ALERTS_FILE, isRecord),
        ]);
        const today = etDate(new Date(at));
        const todays = alerts.records.filter((r) => r.kind === "alert" && typeof r.t === "string" && etDate(new Date(r.t)) === today);
        return text(JSON.stringify({
          dir: deskDir(home),
          desk: running,
          ...(off.state !== undefined && !off.expired ? { off: off.state } : {}),
          ...(mute.state !== undefined && !mute.expired ? { muted: mute.state } : {}),
          alertsToday: { sent: todays.filter((r) => r.decision === "send").length, suppressed: todays.filter((r) => r.decision === "suppressed").length },
          runs: runsOf(events.events).slice(-10),
        }));
      } catch (err) {
        return text(errText(err), true);
      }
    },
  };
  const briefTool: FaceTool = {
    name: "desk_brief",
    description:
      "The pre-close brief's data, read now as one snapshot: the indexes (SPY, QQQ, IWM) and the sector ETFs, each holding " +
      "in desk/holdings.yml with its last price and its distance to its stop and target, the levels in desk/levels.yml " +
      "within reach, the alerts and filings since the last brief (sent and suppressed), and what is missing or refused - as " +
      "JSON, every price with its feed and time. It writes no text: the pre-close-brief prompt says how to write the brief " +
      "from it. A brief that succeeds is recorded, so a brief on a later day counts the alerts since this one. A read: " +
      "nothing is ordered.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    readOnly: true,
    async call(_args, signal) {
      const at = now();
      const date = etDate(new Date(at));
      const session = sessionOf(date);
      if (session === undefined) return text("no market session within ten days", true);
      const produce = briefProducer({ quotes, root, home, now, ledger: BRIEFS_FILE, ...(deps.memory === undefined ? {} : { memory: () => readBriefMemory(open) }) });
      const out = await produce({ order: "desk_brief", firing: `desk_brief:${date}`, date, dir: "desk", market: "us", session }, signal);
      if (!out.ok) return fromProducer(out);
      const t = new Date(at).toISOString();
      await appendRecord(home, BRIEFS_FILE, {
        t, kind: "started", key: `desk_brief:${date}`, order: "desk_brief", date, dir: "desk", cwd: "desk", at: t, anchor: "mcp",
        standingSha: "none", wake: false, deadlineMs: 0,
      }).catch(() => {});
      return fromProducer(out);
    },
  };
  const reportTool: FaceTool = {
    name: "desk_report",
    description:
      "One strategy's pre-market report data, read now: its status from the memory (one_line, next, numbers; \"not " +
      "connected\" without the memory), and every level in strategies/<strategy>/levels.yml against one market snapshot, " +
      "with its distance from the last print and from the previous close - as JSON, every price with its feed and time. It " +
      "writes no text: the pre-market-report prompt says how. A read: nothing is ordered.",
    inputSchema: {
      type: "object",
      properties: { strategy: { type: "string", description: "the strategy's name: 2 to 40 lower-case letters, digits and -" } },
      required: ["strategy"],
      additionalProperties: false,
    },
    readOnly: true,
    async call(args, signal) {
      const name = args.strategy;
      if (typeof name !== "string" || !STRATEGY_NAME.test(name)) return text("strategy must be a strategy's name: 2 to 40 lower-case letters, digits and -", true);
      const dir = `strategies/${name}`;
      const file = `${dir}/levels.yml`;
      let levelsText: string | null = null;
      try { levelsText = await readFile(join(root, file), "utf8"); } catch { levelsText = null; }
      const sha256 = levelsText === null ? "none" : createHash("sha256").update(levelsText).digest("hex");
      const at = now();
      const date = etDate(new Date(at));
      const session = sessionOf(date);
      if (session === undefined) return text("no market session within ten days", true);
      const produce = reportProducer({ quotes, now, ...(deps.memory === undefined ? {} : { strategy: reportStatusReader(open) }) });
      return fromProducer(await produce({
        order: `desk_report:${name}`, firing: `desk_report:${name}:${date}`, date, dir, market: "us", session, levels: { file, sha256, text: levelsText },
      }, signal));
    },
  };

  return [
    analogTool,
    readThroughTool,
    fromDefinition(pick(desk, "desk_quotes"), true),
    fromDefinition(pick(desk, "desk_headlines"), true),
    stateTool,
    briefTool,
    reportTool,
    fromDefinition(pick(news, "news_stories"), true),
    fromDefinition(pick(follows, "follow_list"), true),
    fromDefinition(pick(follows, "follow_propose"), false),
  ];
}
