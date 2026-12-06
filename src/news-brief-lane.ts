// face/src/news-brief-lane.ts
/**
 * The news briefs' runner (spec 2026-12-04-followed-company-news-design.md §5.8, §5.12; plan 4): what the news step asks
 * about a brief, and the brief's post into its own lane once the push's headline went. The words, the post and the note
 * are src/news-brief.ts's; the lane - a second annotator with its own cap and the invitation as its tail - is
 * src/annotator.ts's; src/desk.ts makes both and wires them.
 *
 * THE WORD ({@link NewsBriefs.briefWord}), asked by the step for each push and update before its alert is written:
 * src/news-brief.ts `newsBriefWord` over the rule's `brief` ({@link NewsBriefsDeps.briefOn}; one that throws is no word,
 * one line) and the ET day's count. THE COUNT (plan 4's decision on the day's twelve): the words `简报随后` given on the ET
 * date of the clock - each counted when given, whether or not its headline then reaches the phone, as
 * `briefsToday` reads them back; a new ET date counts from 0. The count's date is the clock's at the word, and
 * `briefsToday` reads back each alert's own `t`: a poll begun before midnight ET and worded after it is counted on the
 * new date here and on the old one after a restart - one word off, across a restart only. A word `简报随后` also
 * promises its story a brief, kept in memory by story id.
 *
 * THE CAP SPENT (the final review's I2): once the lane refuses a brief for the briefs' spent token cap (`refused:
 * "budget"`), every later word of that ET date - the date of the clock when the refused brief was posted, not when the
 * lane answered - is `今日简报已满` (src/news-brief.ts `NEWS_BRIEF_FULL`): no promise the face already knows it cannot
 * keep, and none counted. No brief is asked for again until 00:00 ET or a restart, so a cap raised in `standing.yml`
 * that day (the lane reads it live) brings the briefs back only after a face restart, or the next day. The cap's line
 * goes under each push already promised a brief when the cap ran out (usually one: those worded before the first
 * refusal came back - one poll's, or while a brief waited on the holdings - each get it), so the operator learns why.
 * It is memory alone: after a restart the first brief refuses once and sets it again.
 *
 * THE RESTART (§5.12): {@link NewsBriefs.load} counts the day's words back (src/news-brief.ts `briefsToday`: an alert
 * lost to a restart counts nothing) - src/desk.ts hands it the records of the watch's first read as the news step keeps
 * them (src/news-step.ts `NewsStepDeps.rebuilt`), so an orphan the watch finds lost there counts nothing even before
 * its `lost` line is written; without records it reads `alerts.jsonl`, and a file that cannot be read counts from 0,
 * with one line. The promises are memory alone: a story promised before a restart is never briefed after it.
 *
 * THE BRIEF ({@link NewsBriefs.onPushed}): a push gets one only when its story was promised (the promise is taken
 * whatever follows), it is a `push`, its headline was delivered (`delivered` names the message; a push held back, paused
 * or refused by the outlet gets none - the quiet hours' catch-up carries the invitation in its place) and the runner is
 * not disposed. Then one job on the runner's own chain, in push order: the day's alerts from `alerts.jsonl` (each alert
 * the watch found lost to a restart left out; a file that cannot be read gives none, with one line) - never the push's own
 * pass or urgency, which the push carries; the holdings (a rejection is unknown, and so is a read that has not answered
 * in {@link NEWS_BRIEF_HOLDINGS_MS} on the runner's clock: the Account's first read can hang, and every brief after
 * stands behind it); the news step's names, each follow's
 * kind, listing and note joined from the store by the row's follow id (src/follows.ts `followNames`; a store that cannot
 * be read joins none, with one line); `newsBriefPost`; the pass remembered with the story and the names the brief was
 * given; the post into the lane as a reply to the headline, `urgent` when the push was; then the brief's `annotation`
 * record, marked `post: "news-brief"`, naming the push's alert and its pass, through the watch.
 *
 * THE REFUSAL'S REPLY (plan 4's decision): a post the lane refuses - paused, its cap spent, the fence, or the
 * not-annotated line of a failure, a lane that throws included - is answered by the runner under the headline: the lane's
 * line, a line break and src/news-brief.ts `NEWS_BRIEF_INVITE`, `urgent` when the push was; noted in gravit's conversation
 * through {@link NewsBriefs.noteLine} unless `deliver` held it back; and recorded `annotated`, outcome `refused`, no
 * session, the ids it went out as, marked `post: "news-brief"`. An opened brief's reply, note and `annotated` record are
 * the lane's own (its tail adds the invitation). A dispose that comes while the refusal's reply is being delivered
 * records nothing of it, so a reply the phone got in those seconds of shutdown has no `annotated` record.
 *
 * THE NOTE ({@link NewsBriefs.noteLine}): the line a brief's reply is noted as - the lane's, or the refusal's - becomes
 * `label: "news-brief"` with `newsNoteLines` first (the story's id, its links, the names the brief listed), then a blank
 * line and the reply, so a long reply the note cuts never cuts the story's id. A remembered brief is forgotten once
 * noted, and at each job once a day old.
 *
 * SHUTDOWN ({@link NewsBriefs.dispose}): no word is given after it (`briefWord` answers `null`), no job starts, and a
 * job under way sends and records nothing more - the
 * lane's shutdown answers its post with a refusal that must not reach the phone. It waits for the chain at most
 * {@link NEWS_BRIEFS_DISPOSE_MS}.
 *
 * Every time is the injected clock's (`now`). No method throws; `load`, `settled` and `dispose` never reject.
 *
 * MODULE WEIGHT. Heavy: src/desk.ts, src/follows.ts and src/watch-eval.ts by value (tests/desk-weight.test.ts lists it).
 * @module
 */
import { ANNOTATED_TEXT_MAX, notAnnotatedLine, type Annotator } from "./annotator.ts";
import type { DeskLine } from "./conversation.ts";
import { ALERTS_FILE, readRecords } from "./desk.ts";
import type { DeliverResult, DeskConversation, PostResult } from "./desk-conversation.ts";
import type { DeskClock } from "./desk-session.ts";
import { etDate } from "./et.ts";
import { followNames } from "./follows.ts";
import {
  briefsToday, namesListed, NEWS_BRIEF_FOLLOWS, NEWS_BRIEF_FULL, NEWS_BRIEF_INVITE, NEWS_BRIEF_SOURCE, newsBriefGiven, newsBriefPost, newsBriefWord, newsNoteLines,
  type NewsBriefHoldings, type NewsBriefInput, type NewsBriefName,
} from "./news-brief.ts";
import type { NewsStory } from "./news-ledger.ts";
import type { FollowName } from "./news-match.ts";
import type { NewsPush, NewsStatus, NewsStepDeps } from "./news-step.ts";
import type { AnnotatedRecord } from "./watch.ts";
import { isAlertRecord, type AlertAnnotation, type AlertHit } from "./watch-eval.ts";

/** Diagnostic label, the one every `${BIN}:`-prefixed line in the face uses. */
const BIN = "gravit-face";
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const defaultLog = (line: string): void => { console.error(line); };
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const iso = (ms: number): string => new Date(ms).toISOString();

/** The longest {@link NewsBriefs.dispose} waits for the job under way. */
export const NEWS_BRIEFS_DISPOSE_MS = 2_000;
/** The longest a brief waits for the holdings: past it they are unknown. */
export const NEWS_BRIEF_HOLDINGS_MS = 10_000;
/** What the brief says of holdings that did not answer in {@link NEWS_BRIEF_HOLDINGS_MS}. */
const HOLDINGS_LATE = `the Account's holdings did not answer in ${NEWS_BRIEF_HOLDINGS_MS / 1_000} s`;
/** Real timers, `unref`'d: what bounds the holdings read when the deps give no clock. */
const REAL_TIMERS: Pick<DeskClock, "setTimeout" | "clearTimeout"> = {
  setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
  clearTimeout: (h) => { clearTimeout(h as NodeJS.Timeout); },
};
/** How long a brief is remembered for its note, and a promise for its push. */
const REMEMBER_MS = 86_400_000;
/** What src/watch.ts records as the delivery of an alert its first read found lost: never sent. */
const LOST_TO_A_RESTART = "lost to a restart";

/** A name as the news step's status has it (src/news-step.ts `NewsStatus.names`): a follow's row names it by id. */
export type NewsStatusName = NewsStatus["names"][number];

/** What {@link createNewsBriefs} needs. `lane` is the briefs' own annotator; `deliver` and `note` the conversation's,
 * for a refusal's reply; `record` the watch's (`noteAnnotation`, `noteAnnotated`); `briefOn` whether the rule in force
 * says `brief` (`NewsStatus.brief`); `names` the news step's names (`NewsStatus.names`, a follow's row by its id);
 * `holdings` the operator's, as the Account's one reader serves them; `now` the clock; `clock` its timers, the holdings
 * read's bound (src/desk.ts hands the watch's; real, `unref`'d ones when absent); `log` where a line goes (stderr). */
export interface NewsBriefsDeps {
  home: string;
  lane: Pick<Annotator, "post">;
  deliver: DeskConversation["deliver"];
  note?: (line: DeskLine) => void;
  record: { annotation(r: AlertAnnotation): void; annotated(r: AnnotatedRecord): void };
  briefOn: () => boolean;
  names: () => readonly NewsStatusName[];
  holdings: () => Promise<NewsBriefHoldings>;
  now: () => number;
  clock?: Pick<DeskClock, "setTimeout" | "clearTimeout">;
  log?: (line: string) => void;
}

/** The runner (the module header). `briefWord` and `onPushed` are the news step's hooks (src/news-step.ts
 * `NewsStepDeps`); `noteLine` is what the brief's lane notes its reply through. */
export interface NewsBriefs {
  /** The ET day's count: from `records` when given - the watch's first read as the news step keeps it, each alert the
   * watch found lost left out (src/news-step.ts `NewsStepDeps.rebuilt`), counted at the call - else read back from
   * `alerts.jsonl`; the larger of it and the words already given stands. Never rejects. */
  load(records?: readonly unknown[]): Promise<void>;
  briefWord: NonNullable<NewsStepDeps["briefWord"]>;
  onPushed: NonNullable<NewsStepDeps["onPushed"]>;
  /** A brief's reply as noted: an `alert` line of a remembered brief's pass with its story first, the pass forgotten;
   * any other line as it is. */
  noteLine(line: DeskLine): DeskLine;
  /** Resolves once no job is running or waiting; never rejects. */
  settled(): Promise<void>;
  /** No job starts after it; waits for the one under way at most {@link NEWS_BRIEFS_DISPOSE_MS}; never rejects. */
  dispose(): Promise<void>;
}

/** A brief posted, kept for its note: its story, the names it was given, and when. */
interface Remembered { story: NewsStory; given: string[]; at: number }

/**
 * The news briefs' runner. Nothing runs until the step asks.
 * @param deps - see {@link NewsBriefsDeps}.
 */
export function createNewsBriefs(deps: NewsBriefsDeps): NewsBriefs {
  const log = deps.log ?? defaultLog;
  const say = (what: string): void => { log(`${BIN}: desk: news brief: ${what}`); };
  /** The ET date counted and how many words `简报随后` it gave. */
  let day = { date: "", count: 0 };
  /** The ET date a brief was posted on that the lane refused for the spent token cap: while it is the clock's, no word
   * promises. */
  let spentOn = "";
  /** By story id, when its brief was promised. */
  const promised = new Map<string, number>();
  /** By pass, each brief posted and not yet noted. */
  const remembered = new Map<string, Remembered>();
  /* one brief at a time; the chain itself never rejects */
  let chain: Promise<void> = Promise.resolve();
  let disposed = false;
  let disposing: Promise<void> | undefined;

  /** The day's count, on the ET date of `now`: a new date counts from 0. */
  const dayOf = (now: number): { date: string; count: number } => {
    const date = etDate(new Date(now));
    if (day.date !== date) day = { date, count: 0 };
    return day;
  };

  /** Forget a brief and a promise more than a day old. */
  const forgetOld = (now: number): void => {
    for (const [pass, r] of remembered) if (now - r.at > REMEMBER_MS) remembered.delete(pass);
    for (const [story, at] of promised) if (now - at > REMEMBER_MS) promised.delete(story);
  };

  /** The alerts `alerts.jsonl` holds, each the watch found lost to a restart left out; none, with one line, when it
   * cannot be read. */
  async function alertsNow(): Promise<AlertHit[]> {
    try {
      const { records } = await readRecords(deps.home, ALERTS_FILE, isAlertRecord);
      const lost = new Set<string>();
      for (const r of records) if (r.kind === "delivered" && "undelivered" in r.delivery && r.delivery.undelivered === LOST_TO_A_RESTART) lost.add(r.id);
      return records.filter((r): r is AlertHit => r.kind === "alert" && !lost.has(r.id));
    } catch (err) {
      say(`${ALERTS_FILE} could not be read (${errText(err)}); the brief goes without the day's alerts`);
      return [];
    }
  }

  /** The holdings; a rejection is unknown, its message the reason, and so is a read that has not answered in
   * {@link NEWS_BRIEF_HOLDINGS_MS} on the runner's clock (left to settle alone). */
  async function holdingsNow(): Promise<NewsBriefHoldings> {
    const timers = deps.clock ?? REAL_TIMERS;
    let timer: unknown;
    const late = new Promise<NewsBriefHoldings>((done) => {
      timer = timers.setTimeout(() => { done({ ok: false, reason: HOLDINGS_LATE }); }, NEWS_BRIEF_HOLDINGS_MS);
    });
    try {
      return await Promise.race([deps.holdings(), late]);
    } catch (err) {
      return { ok: false, reason: errText(err) };
    } finally {
      timers.clearTimeout(timer);
    }
  }

  /** The news step's names, each follow's row given its follow's kind, listing, symbol and note from the store; none,
   * with one line, when the names cannot be read; a row whose follow the store does not hold, or a store that cannot be
   * read (one line), without them. */
  async function namesNow(): Promise<NewsBriefName[]> {
    let rows: readonly NewsStatusName[];
    try {
      rows = deps.names();
    } catch (err) {
      say(`the news step's names could not be read (${errText(err)}); the brief goes without them`);
      return [];
    }
    let follows: readonly FollowName[] = [];
    if (rows.some((row) => row.follow !== undefined)) {
      try {
        follows = await followNames(deps.home);
      } catch (err) {
        say(`the follows could not be read (${errText(err)}); the names go without their follows`);
      }
    }
    return rows.map((row) => {
      const f = row.follow === undefined ? undefined : follows.find((x) => x.id === row.follow);
      const follow = f === undefined ? undefined : {
        kind: f.kind, listing: f.listing, ...(f.symbol === undefined ? {} : { symbol: f.symbol }), ...(f.note === undefined ? {} : { note: f.note }),
      };
      return { key: row.key, label: row.label, from: row.from, matchedBy: row.matchedBy, ...(follow === undefined ? {} : { follow }) };
    });
  }

  /** A post the lane refused, answered under the headline: its line and the invitation, noted unless `deliver` held it
   * back, and recorded `annotated` - nothing once disposed. */
  async function refusal(push: NewsPush, replyTo: string, line: string): Promise<void> {
    const text = `${line}\n${NEWS_BRIEF_INVITE}`;
    let answer: DeliverResult;
    try {
      answer = await deps.deliver(text, { kind: push.urgent === true ? "urgent" : "alert", replyTo });
    } catch (err) {
      answer = { undelivered: `send failed: ${errText(err)}` };
    }
    if (disposed) return;
    if (!("undelivered" in answer) && deps.note !== undefined) {
      try {
        deps.note(noteLine({ kind: "alert", alert: push.alertId, symbol: push.story.label, pass: push.pass, text }));
      } catch (err) {
        say(`the refusal of pass ${push.pass} could not be noted in the conversation: ${errText(err)}`);
      }
    }
    remembered.delete(push.pass);
    deps.record.annotated({
      t: iso(deps.now()), kind: "annotated", pass: push.pass, sessionId: "", outcome: "refused", sent: "sent" in answer ? answer.sent : [],
      text: text.slice(0, ANNOTATED_TEXT_MAX), post: NEWS_BRIEF_SOURCE,
    });
  }

  /** One brief: what it is made of, its post, its annotation record, and a refusal's reply (the module header). */
  async function brief(push: NewsPush, replyTo: string): Promise<void> {
    if (disposed) return;
    forgetOld(deps.now());
    const alerts = await alertsNow();
    const holdings = await holdingsNow();
    const names = await namesNow();
    if (disposed) return;
    const now = deps.now();
    const input: NewsBriefInput = { push, pass: push.pass, names, holdings, alerts, now };
    const post = newsBriefPost(input);
    remembered.set(push.pass, { story: push.story, given: newsBriefGiven(input), at: now });
    let result: PostResult;
    try {
      result = await deps.lane.post({ ...post, replyTo, ...(push.urgent === true ? { urgent: true } : {}) });
    } catch (err) {
      result = { refused: "error", line: notAnnotatedLine(errText(err)) };
    }
    /* the lane's shutdown answers a post under way: nothing of it reaches the phone or the records */
    if (disposed) return;
    /* the day the post was made, not the day it was answered: a refusal answered past 00:00 ET is the day before's */
    if ("refused" in result && result.refused === "budget") spentOn = etDate(new Date(now));
    const head: Omit<AlertAnnotation, "result"> = { t: iso(deps.now()), kind: "annotation", pass: push.pass, alerts: [push.alertId], post: NEWS_BRIEF_SOURCE };
    deps.record.annotation("opened" in result ? { ...head, result: "opened", sessionId: result.sessionId } : { ...head, result: "refused", reason: result.refused });
    if ("refused" in result) await refusal(push, replyTo, result.line);
  }

  function noteLine(line: DeskLine): DeskLine {
    if (line.kind !== "alert" || line.pass === undefined) return line;
    const r = remembered.get(line.pass);
    if (r === undefined) return line;
    remembered.delete(line.pass);
    return { ...line, label: NEWS_BRIEF_SOURCE, text: `${newsNoteLines(r.story, namesListed(line.text, r.given))}\n\n${line.text}` };
  }

  async function settled(): Promise<void> {
    /* a job queued while the chain is awaited extends it: wait again until it stands still */
    for (let seen = chain; ; seen = chain) {
      await seen;
      if (seen === chain) return;
    }
  }

  return {
    async load(records) {
      const now = deps.now();
      let n: number;
      /* given the records, counted at the call, before any await: the word asked next already reads it */
      if (records !== undefined) n = briefsToday(records, now);
      else {
        try {
          n = briefsToday((await readRecords(deps.home, ALERTS_FILE, isObject)).records, now);
        } catch (err) {
          say(`${ALERTS_FILE} could not be read (${errText(err)}); the day's briefs count from 0`);
          n = 0;
        }
      }
      const today = dayOf(now);
      today.count = Math.max(today.count, n);
    },

    briefWord(push) {
      if (disposed) return null;
      const now = deps.now();
      const today = dayOf(now);
      let on: boolean;
      try {
        on = deps.briefOn() === true;
      } catch (err) {
        say(`the rule could not be read (${errText(err)}); the push gets no brief`);
        return null;
      }
      const word = newsBriefWord(push, { on, today: today.count });
      if (word !== NEWS_BRIEF_FOLLOWS) return word;
      /* the cap spent today: the day is full, nothing promised or counted */
      if (spentOn === today.date) return NEWS_BRIEF_FULL;
      today.count += 1;
      promised.set(push.story.id, now);
      return word;
    },

    onPushed(push) {
      const wasPromised = promised.delete(push.story.id);
      const delivered = push.delivered;
      if (!wasPromised || push.decision !== "push" || delivered === null || disposed) return;
      chain = chain.then(() => brief(push, delivered.id)).catch((err: unknown) => {
        say(`the brief of pass ${push.pass} failed: ${errText(err)}`);
      });
    },

    noteLine,
    settled,

    dispose() {
      disposing ??= (async () => {
        disposed = true;
        let wait: NodeJS.Timeout | undefined;
        const bound = new Promise<void>((done) => { wait = setTimeout(done, NEWS_BRIEFS_DISPOSE_MS); wait.unref?.(); });
        await Promise.race([settled(), bound]);
        clearTimeout(wait);
      })();
      return disposing;
    },
  };
}
