// face/src/watch.ts
/** The watch row (P3): the desk's eye on the operator's book between turns. It polls the Market's read for the US
 * shares and the A shares the book names, judges the operator's levels and rules on each print (src/watch-eval.ts),
 * sends each alert to the phone itself, the plan verbatim (src/alert-text.ts), posts its annotation to the
 * annotation lane - a why post for a US price move, a plan check otherwise - and alerts on a held name's new US filings (src/edgar.ts, src/filings.ts). Nothing here
 * places, cancels or proposes an order (B2).
 *
 * ONE WATCH PER HOME (ruling 7). `watch.lease` (`{ pid, since, beat }`, `0600`) names the face that watches; it
 * beats every {@link LEASE_BEAT_MS}. A lease whose pid is gone (`ESRCH` or `EPERM`) or whose beat is
 * {@link LEASE_STALE_MS} old is taken over - a check and a write under P0's lock on the file, then a re-read, so of
 * two faces only the pid the re-read names watches. Another face's live lease leaves this one `held-elsewhere`,
 * which it says once per ET date; the lease is retried each tick and released at `dispose` when it is this face's.
 * A lease step that throws (`EACCES`, `EROFS`, the lock's timeout) leaves the watch `lease-failed`, the reason in the
 * status's `leaseError`: it polls nothing and says so once per ET date; the next tick tries again. Either line waits
 * for a book that names something to watch, a check re-read only when a book file's stamp or the ET date changed.
 *
 * THE TICK, every {@link WATCH_TICK_MS}, each step caught - one `gravit-face: desk: watch <step>: <reason>` line per
 * distinct failure - and the next tick always armed: the lease - the tick ends there when it fails or another face
 * holds it; the ET date's line memories; a round of the sends that failed, when one is due (A SEND THAT FAILED,
 * below); the files (ruling 8:
 * `desk/levels.yml`, every `strategies/<name>/levels.yml`, `desk/holdings.yml`, `desk/rules.yml`, re-read on an
 * mtime or size change and on each new ET date, a broken file keeping its last good load, one line per distinct
 * change); the follow store asked, nothing waiting for its answer (see THE FOLLOWS); an expired mute lifted; nothing
 * to watch is `idle`, and the tick stops there - no calendar, no poll, no
 * line; the ledgers, read once before any pass is judged (`alerts.jsonl` into src/watch-eval.ts `rebuildDay`,
 * `filings.jsonl` into src/filings.ts `baselineFrom`; an unreadable `alerts.jsonl` judges nothing until it reads,
 * with one line; its orphans handled at that first read, see below); each
 * market, its calendar's answer for its own date, its window (a US share's from 04:00 ET of its date to the close
 * plus 4 h, 20:00 ET or 17:00 on an early close, its session handed over with the date of the one before it; an A
 * share's, ruling 2, 10 minutes before the open to a minute after the close) and a poll when due by its cadence
 * (ruling 3), never two in flight per market; a due batch; the
 * filings (ruling 9), one single-flight poll when due, aborted at 120 s; and the news step's tick.
 *
 * THE NEWS STEP (src/news-step.ts, spec 2026-12-04 §5.5-§5.12) runs the book's news rule when the watch is given the
 * Market's news reads ({@link WatchDeps.newsRead}): a news rule, or a follow the watch holds, is something to watch
 * then, and only then. Its module
 * loads with the watch's first tick that watches, and the step is made before the alert ledger's first read, which is
 * its one `rebuild` - the ledger's records of the stories' 72 hours (src/news-ledger.ts `NEWS_STORY_WINDOW_MS`), not
 * the watch's 48, but the orphans found lost, which never went; each delivered record the orphans' replay writes is
 * handed to it after (`delivered`). It is ticked after the filings, only while the book has a news rule or the watch
 * holds a follow, and polls at its own cadence.
 * It lends the step the watch's seams: the send chain, `deliver`, the note, OFF and MUTE, the phone lines (once a key,
 * as the watch's own), the failure lines (`watch news <step>: <reason>`), the quotes, the US calendar and the alert
 * records - its alerts and their delivered records kept with the rest and appended to `alerts.jsonl`. A news alert (key
 * `news:<story>`) is the step's alone: no price gate, cap, batch or cooldown key of the watch's counts or holds it, and
 * a market's `today` leaves it out; a reply's context, the status's `recent` and the orphans read it as any alert. The
 * window, the news budget and the Account's holdings are cut at {@link NEWS_SEAM_MS} on the watch's clock, each then
 * answering what the step takes for unknown. `dispose` stops the step first and waits for it with the chains.
 *
 * THE FOLLOWS (plan 3; spec §5.3, §5.15). In a watch given the news reads and the follow store's read
 * ({@link WatchDeps.newsHooks} `follows`), each tick asks the store once, after the files, and nothing waits for the
 * answer - not the tick, the price watch or the step's poll, which takes the follows the watch holds; a store still
 * answering is not asked again, so a hung one is asked once. Only the step's first poll of the run waits, for the
 * store's first ask to settle - an answer, a load error or the cut, so the wait is the cut plus up to one tick at most
 * (the step is ticked at the watch's next tick after it settles): after an answer it takes the follows the store
 * holds, and after a load error or the cut it takes none (none is held yet), never for want of an ask. An answer is
 * the follows held; a read past the cut ({@link NEWS_SEAM_MS}) keeps the follows last held, with one failure line, the
 * cut in the status and nothing on the phone; a store that cannot be loaded keeps them too, as a book file keeps its
 * last good load: its sentence in the status and, once an ET date, one phone line (src/follow-shape.ts `followsUnreadableLine`) that says how many
 * follows held go on, or that none is judged - no failure line. A follow held is something to watch: the step runs
 * the book's news rule with the follows joining it, and with no news rule the rule follows imply (`IMPLIED_NEWS_RULE`:
 * no symbols, no market-wide news, a brief); with the last follow gone and no news rule the watch is idle again. The
 * Account's holdings reader (`holdings`, src/news-holdings.ts `createAccountHoldings`) is asked only while the news
 * rule's symbols say `holdings`: its US symbols are the step's `accountSymbols`, and the status's `holdings` says `ok`,
 * or why the names are none or the ones it kept. With no follow, the store's read is all a tick adds.
 *
 * A PASS is one market's poll - one snapshot over that market's ids alone - or one filings poll. Its hits are judged
 * synchronously and go on the send chain in order: the flags read once (OFF and MUTE, then the budget when an alert
 * would be annotated), each hit recorded with its gate's decision, each send delivered and its delivery recorded - or,
 * failed in transport, held to be tried again (A SEND THAT FAILED) - and
 * then its posted alerts - an annotated hit that is a US price move (a why post: its headlines from the Market since
 * its reference close, its 8-K filings of the last 24 h and the stories gravit pushed in the last 24 h - `news.jsonl`'s,
 * each kept only when a push alert of it the watch keeps reached the phone, or was held for quiet hours and a catch-up
 * brought it or still may - each read bounded at {@link WHY_READ_MS}, and the read-through it asks for,
 * {@link WatchDeps.readThrough}) or has a plan to
 * check; an A-share move with no plan is posted nothing - on a buffer that a second chain no pass waits on (ruling 5)
 * drains: it waits for the lane to be idle, then posts the whole buffer as one to the annotation lane (src/annotator.ts,
 * spec §16 H1), so passes that come while a turn runs are folded into one post and one `annotation` record; a batch
 * the hour's cap held gets no post. The lane's run comes back as one `annotated` record ({@link WatchHandle.noteAnnotated});
 * a news brief, posted on a lane of its own by its runner (src/news-brief-lane.ts), comes back as its `annotation` record,
 * naming the push ({@link WatchHandle.noteAnnotation}), and its `annotated` one, both marked `post: "news-brief"`; a send
 * that dispose cuts off is recorded `{ undelivered: "the face shut down" }`, never delivered. A price alert the
 * phone got is asked after for the owner's lessons ({@link WatchDeps.lessons}), beside the send chain, its block a reply
 * on it - no send and no post waits for that ask. A failed poll - rejected, or every quote
 * `unavailable` - judges nothing and says so once per session date per market; a watched symbol unpriced on its
 * first {@link UNPRICED_POLLS} polls of a session date says so once (ruling 16).
 *
 * THE ORPHANS (spec §16 H2). A `send` written with no `delivered` after it is an alert a restart caught between its
 * decision and its send. At the ledger's first read each is handled once, on the send chain ahead of any pass: one
 * younger than src/watch-eval.ts `ALERT_REPLAY_MS` is delivered late (alert-text.ts `lateAlertText`) and recorded
 * `replayed`, with no annotation post - a check would read a market that has moved; the older ones are one line
 * (`lostAlertsLine`) and each a `{ undelivered: "lost to a restart" }` record marked `lost`, left out of the hour's
 * cap though still in their keys' cooldowns. Whatever `deliver` answers is recorded, a pause's hold among them - but a
 * failure in transport, which waits to be tried again as below: a replay under its restart line, the lost line as a
 * line owed. Once dispose has begun nothing more is sent or recorded, and what is left stays an orphan.
 *
 * A SEND THAT FAILED. A delivery that failed in transport is not the send's last word. src/watch-eval.ts
 * `transportFailureOf` says how it failed: `unreached`, a connection the account's port refused (`send failed: the
 * account could not be asked: … ECONNREFUSED`, as while it restarts), which cannot have sent anything; `unanswered`,
 * the account asked and silent (`… the account did not answer in 30 s`, a connection closed under the request, `the
 * outlet did not answer in 60 s`), which may have. Any other answer is final: a hold, `paused`, `no phone`, `the face
 * shut down`, and every other `send failed: …` - the account's own refusal in its words, the same at every try. On a
 * transport failure no `delivered` record is written; the alert waits in memory, and a tick tries it again, late
 * (alert-text.ts `lateAlertText`, `send`): an unreached one `ALERT_RETRY_MS` (20 s) later, as long as it fails so; an
 * unanswered one at most `ALERT_UNANSWERED_TRIES` (two) more times, a minute and then two later, and then not at all.
 * After any such failure no waiting send is tried for that first wait: a dead or hung account is asked once a round,
 * not once a send - one round at a time on the send chain, in the order they failed, each stopping at its first
 * failure. A round reads OFF and MUTE once: muted, a waiting alert is recorded `{ undelivered: "muted" }` and a batch
 * dropped, none sent. Sent, or answered any other way, the alert is recorded as a replay is - `replayed`, with
 * `retried` the last failure's reason - with no post, no lessons and no note; still unsent `ALERT_REPLAY_MS` after its
 * decision, it is recorded `lost` with its last reason and given back its place in the hour's cap, and the alerts a
 * round gives up are owed one line (`lostAlertsLine`, `send`), which waits as any send does - tried until it is
 * answered or `LOST_LINE_MS` (an hour) has passed, an unanswered one at most twice more - then dropped with one log
 * line. A replay at the first read goes the
 * same way under its restart line; a batch is sent again as it was and, past the window, recorded with its last reason
 * and no line. The tries stop at dispose - nothing more is recorded, so the next first read takes an alert as an
 * orphan and a batch's alerts as held - and when another face holds the lease, which takes them as its orphans: this
 * face drops each with one log line. A tick that cannot write the lease stops before the retry step, so a send can
 * wait past its ten minutes, and is given up at the first round after the lease is back. At most the hour's sends
 * wait. A try after an unanswered send can be a second copy, marked late - a send carries nothing that makes it once
 * (src/phone.ts), the risk the orphans' replay takes too - so a hung account that sends everything when it wakes
 * gives the phone at most three copies of one alert, two of them late; a line owed whose account was silent is in
 * memory alone, and a restart before it goes drops it.
 *
 * THE CUT REASONS. An alert that said `reason follows` or `annotation follows` promised the phone a reply, and a stop
 * - a crash, or a graceful one: src/annotator.ts sends and notes nothing for a turn it cuts - can leave it with none.
 * At the ledger's first read, after the orphans, src/watch-eval.ts `findCutReasons` names each such pass with no
 * `annotated` record: one whose `annotation` was `opened`, and one never posted - an alert whose `delivered` record
 * keeps the `note` its text ended with (sent or queued, never late), named by no `annotation`: its post was on the
 * buffer, or waiting on the lane, when the face stopped. A refusal the lane answers once dispose has begun is left
 * unrecorded for this, as its line could not go. Each is closed once, on the send chain: younger than
 * src/watch-eval.ts `CUT_LINE_MS`, one line as a reply under its first alert, as the lane's reply would have gone
 * (alert-text.ts `cutReasonLine`: `a restart cut the desk's reason for NVDA watch-nvda 10:15 ET; reply to the alert to
 * ask again`); then, young or old, an `annotated` record of outcome `restart` - its line's ids, the line - which is the
 * once: no later read finds it again. A line that fails in transport writes no record and waits as a failed send does
 * (A SEND THAT FAILED) until `CUT_LINE_MS` from the cut, when the record goes alone. A reply to the line or the alert carries both (`contextFor`). An older
 * `delivered` record names no note, so a post a stop cut before this change is not guessed at; and a turn whose reply
 * went just before a crash, its record not yet written, gets the line after its reply.
 *
 * A SHARES PAST THE XSHG TABLE. A failed A-share calendar answer once the Beijing date is past `XSHG_COVERED` is no
 * missing calendar: the session is 09:30-15:00 Beijing on a weekday, marked `uncovered`, said once per Beijing date.
 *
 * MODULE WEIGHT. src/desk.ts imports this file on first use, after src/schedule.ts, and only for its types
 * otherwise (tests/desk-weight.test.ts). This file names src/news-step.ts, src/news-judge.ts and src/news-read.ts for
 * their types alone and loads the step with a dynamic import, in a watch given the news reads; of the news modules it
 * takes a value only from src/news-ledger.ts, which is light, and of the follows' only from the leaf
 * src/follow-shape.ts; src/news-holdings.ts, heavy, it names for a type.
 * @module
 */
import { lstat, mkdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { withFileLock, writeFileAtomic } from "./atomic-write.ts";
import {
  alertText, annotationPost, batchText, cutReasonLine, lateAlertText, lostAlertsLine, priceStamp, stateBody, WATCH_LINES, whyPost, type DeskStateView, type LateCause,
  type NearView, type WhyContext,
} from "./alert-text.ts";
import { listChannelDirs } from "./channels.ts";
import {
  ALERTS_FILE, appendChain, clearMute, deskDir, deskTime, EVENTS_FILE, FILINGS_FILE, NEWS_TOKENS_DEFAULT, readMuteState, readOffState, readRecords, WATCH_LEASE_FILE,
  type BudgetState, type MuteState, type NewsBudgetState,
} from "./desk.ts";
import {
  levelDistancePct, loadHoldings, loadLevels, loadRules, newsRuleOf, resolveSymbols, type Holding, type Level, type LevelKind, type LoadRefusal, type LoadResult, type NewsRule,
  type Rule,
} from "./desk-book.ts";
import type { DeliverOpts, DeliverResult, DeskConversation, PostResult } from "./desk-conversation.ts";
import type { Annotator } from "./annotator.ts";
import type { DeskClock, DeskTurnRecord } from "./desk-session.ts";
import type { DeskLine } from "./conversation.ts";
import type { SourceRef } from "./desk-sources.ts";
import { createEdgar, type Edgar, type EdgarFetch, type EdgarResult, type Filing } from "./edgar.ts";
import { bjDate, etDate } from "./et.ts";
import { FOLLOWS_FILE, followsUnreadableLine, IMPLIED_NEWS_RULE } from "./follow-shape.ts";
import {
  allRefused, baselineFrom, diffFilings, FILINGS_ABORT_MS, FILINGS_LOOKBACK_DAYS, FILINGS_STOP_AFTER_MS, filingSymbols, inFilingWindow, isFilingRecord, pollDue,
  seenKey, type Baseline, type FilingRecord,
} from "./filings.ts";
import { HttpError } from "./http.ts";
import { nyInstant, sessionBefore, sessionFor, xnysPrevious, xnysWindow, type DayAnswer, type DeskCalendars, type MarketSession } from "./market-clock.ts";
import type { NewsAnswer } from "./market-news.ts";
import type { MarketQuoteSource } from "./market-quotes.ts";
import type { AlertLessonsAnswer } from "./memory-alert.ts";
import type { AccountHoldings } from "./news-holdings.ts";
import type { NewsJudgeCall } from "./news-judge.ts";
import { isNewsRecord, NEWS_FILE, NEWS_STORY_WINDOW_MS, storiesOf, type NewsStory } from "./news-ledger.ts";
import type { FollowName } from "./news-match.ts";
import type { NewsBusRead, NewsNamesRead } from "./news-read.ts";
import type { NewsStatus, NewsStep, NewsStepDeps } from "./news-step.ts";
import type { QuietRead } from "./quiet-hours.ts";
import { READ_THROUGH_NEVER, type ReadThroughAsk, type ReadThroughEvent, type ReadThroughLane } from "./readthrough-lane.ts";
import { idOf, type Market } from "./symbols.ts";
import {
  AFTER_HOURS_MS, ALERT_REPLAY_MS, ALERT_RETRY_MS, ALERT_UNANSWERED_BACKOFF_MS, ALERT_UNANSWERED_TRIES, alertId, batchDue, batchId, CLOSE_PRINT_MS, CUT_LINE_MS, emptyDay,
  evaluatePass, findCutReasons, findOrphans, gate, isAlertRecord, LOST_LINE_MS, passId, priceKeys, REBUILD_WINDOW_MS, rebuildDay, snapOf, takeBatch, transportFailureOf,
  watchQuoteOf, type TransportFailure,
  type AlertAnnotation, type AlertBatch, type AlertDelivered, type AlertHit, type AlertRecord, type CutReason, type Hit, type NewsTrigger, type PriceKey, type WatchDay, type WatchQuote,
} from "./watch-eval.ts";
import { XSHG_COVERED } from "./xshg-clock.ts";

/** How often the watch ticks: which polls are due, the lease, the files, the batch, the mute, the filings. */
export const WATCH_TICK_MS = 5_000;
/** A US poll's cadence: the proxy's 20 s explore cache (ruling 3). */
export const WATCH_US_POLL_MS = 20_000;
/** An A-share poll's cadence: two of the Account's 5 s China quote lives. */
export const WATCH_CN_POLL_MS = 10_000;
/** The most US symbols polled. */
export const WATCH_US_MAX = 40;
/** The most A-share symbols polled. */
export const WATCH_CN_MAX = 60;
/** How long before an A-share open its polls begin. A US share's begin at 04:00 ET of the session date. */
export const WATCH_LEAD_MS = 600_000;
/** How long after an A-share close they go on. A US share's go on to the close plus 4 h (20:00 ET, or 17:00 on an
 * early close): src/watch-eval.ts `AFTER_HOURS_MS`. */
export const WATCH_TAIL_MS = 60_000;
/** How often the face that watches rewrites its lease's beat. */
export const LEASE_BEAT_MS = 30_000;
/** How old a beat makes a lease stale. */
export const LEASE_STALE_MS = 120_000;
/** The most near levels the status and the desk state carry. */
export const NEAR_MAX = 10;
/** The most levels the status's `marks` carries, for the Markets rows. */
export const MARKS_MAX = 100;
/** The most of a rule's own names the status's `rules` carries. */
export const RULE_SYMBOLS_MAX = 50;
/** How long the desk state waits for each market's snapshot. */
export const STATE_QUOTES_TIMEOUT_MS = 3_000;
/** How many polls of a session date a watched symbol may go unpriced before it is said. */
export const UNPRICED_POLLS = 3;

/** How near a level is "near", in percent of its last price (ruling 6). */
const NEAR_PCT = 2;
/** How long a why post waits for each of its reads - the headlines, the filings, the stories pushed, all at once -
 * before it says so and goes. */
export const WHY_READ_MS = 10_000;
/** How far back a why post's stories gravit pushed reach, by when each story opened (spec §5.13). */
export const WHY_PUSHED_MS = 86_400_000;
/** What the Account answers a send it holds for quiet hours: the alert waits for the catch-up (src/news-gate.ts). */
const QUIET_HOURS = "quiet hours";
/** How old a news alert held for quiet hours may be and still wait for the catch-up: src/news-gate.ts
 * `CATCH_UP_MAX_AGE_MS` (16 h), mirrored - importing the gate would load it with every watch, not with the news step
 * alone (see MODULE WEIGHT); tests/watch-news.test.ts pins a hold exactly that old against the gate's own. */
const CATCH_UP_MAX_AGE_MS = 57_600_000;
/** What a why post says of its filings with no SEC contact. */
export const WHY_NO_SEC = "no SEC contact: ALPHA_EDGAR_USER_AGENT is not set";
/** The forms a why post's filings read asks for, whatever the filing rules name. */
const WHY_FORMS: readonly string[] = ["8-K", "8-K/A"];
/** How far back a why post's filings reach, by their acceptance time. */
const WHY_FILINGS_MS = 24 * 3_600_000;
/** How long `dispose` waits for the passes, the posts and the chains. */
const DISPOSE_WAIT_MS = 2_000;
/** How long the news step's window, news budget and plan 3 reads may take, on the watch's clock, before the watch answers
 * for them: above the Account identity read's own 7 s cut (src/account-proxy.ts `ACCOUNT_ABORT_MS`). */
export const NEWS_SEAM_MS = 10_000;
/** How many alerts the status's `recent` lists. */
const RECENT_MAX = 10;
/** How long the watch keeps its records and its dated line memories in memory, for a reply's context and the
 * orphans; the crossing state is rebuilt from {@link REBUILD_WINDOW_MS} of the ledger, apart from it. */
const MEMORY_MS = 48 * 3_600_000;
const DAY_MS = 86_400_000;
const BIN = "gravit-face";
const MARKETS: readonly Market[] = ["us", "cn"];

/* ---------- the shapes ---------- */

/** What {@link installWatch} needs. `quotes` is the one source for both markets; `calendars` the desk's two;
 * `deliver` and `budget` the desk conversation's, `post` and `idle` the annotation lane's (src/annotator.ts) - with no
 * `idle` a post waits for nothing but the one before it; `news` the Market's headline read (src/market-news.ts), for
 * a why post - none, each symbol's headlines unavailable; `edgar`, SEC's fetch and contact - none, no filings and a
 * why post's filings unavailable; `readThrough` the read-through lane (src/readthrough-lane.ts), which a why post asks
 * whether each fallen company's event was given a direction - none, no read-through; `newsRead`, `judge`,
 * `newsBudget`, `quiet` and `newsHooks`, the news step's (see THE NEWS STEP in the module header); `pid` this face's
 * (`process.pid`), `alive` whether a pid lives (`process.kill(pid, 0)`), `tickMs`, `log`. */
export interface WatchDeps {
  home: string;
  root: string;
  quotes?: MarketQuoteSource;
  calendars: DeskCalendars;
  clock: DeskClock;
  deliver: DeskConversation["deliver"];
  /** Note an alert or a batch `deliver` did not refuse as a line in gravit's one conversation (src/conversation.ts
   * `note`, through src/desk.ts); none when absent - and never a late send (a replay, or a send tried again) or a lost
   * line. */
  note?: (line: DeskLine) => void;
  /** The annotation lane's post; none in gravit-mcp's desk (it has no model): an alert then carries no note and nothing
   * is posted. */
  post?: Annotator["post"];
  /** The day's budget the lane spends; read only with `post`. */
  budget?: () => Promise<BudgetState>;
  edgar?: { fetch: EdgarFetch; userAgent: string };
  news?: (symbols: readonly string[], since: string) => Promise<Map<string, NewsAnswer>>;
  idle?: () => Promise<void>;
  readThrough?: Pick<ReadThroughLane, "ready" | "given">;
  /** The owner's lessons on a price alert the phone got (src/memory-alert.ts `createAlertLessons`), asked beside the
   * send chain once its delivery is recorded - never for a filing, a batch or a late send; none, nothing asked. */
  lessons?: (hit: AlertHit) => Promise<AlertLessonsAnswer | undefined>;
  /** The Market's news bus and names reads (src/news-read.ts): given, the watch runs the news step over the book's news
   * rule; none, no news step, and a news rule is nothing to watch. */
  newsRead?: { bus: NewsBusRead; names: NewsNamesRead };
  /** The news judge's call (src/news-judge.ts `newsJudgeCall`); none, every batch goes without a judgment. */
  judge?: NewsJudgeCall;
  /** The news judge's budget (src/desk.ts `readNewsBudget`), cut at {@link NEWS_SEAM_MS}: then never spent, with
   * `error` saying so; none, never spent. */
  newsBudget?: () => Promise<NewsBudgetState>;
  /** The quiet window (src/quiet-hours.ts `quietOfIdentity` over the Account's identity read), cut at
   * {@link NEWS_SEAM_MS}: then unknown, and a push goes; none, unknown. */
  quiet?: () => Promise<QuietRead>;
  /** Plans 3 and 4's hooks (see THE FOLLOWS in the module header): `follows`, the follow store's read, the watch's own -
   * asked once a tick, one read at a time, the step handed the follows it holds; `holdings`, the Account's holdings
   * reader, asked only while the news rule's symbols say `holdings`, its `usSymbols` the step's `accountSymbols` cut at
   * {@link NEWS_SEAM_MS} (a rejection: the step takes none, with one line) and its `read` the status's reason; and
   * `followPrice`, `briefWord`, `onPushed` and `rebuilt`, handed to the step as they are. */
  newsHooks?: Pick<NewsStepDeps, "follows" | "followPrice" | "briefWord" | "onPushed" | "rebuilt"> & { holdings?: Pick<AccountHoldings, "read" | "usSymbols"> };
  pid?: number;
  alive?: (pid: number) => boolean;
  tickMs?: number;
  log?: (line: string) => void;
}

/** One of the watch's files as it was last read: `missing` with no file, `error` for one refused whole - its
 * last good load kept, `entries` counting that - and `loadedAt` its last good load. */
export interface WatchFileStatus {
  file: string;
  kind: "levels" | "holdings" | "rules";
  missing?: true;
  entries: number;
  refusals: LoadRefusal[];
  error?: string;
  loadedAt?: string;
}

/** One alert as the status lists it: `feed` the print's, `latencyMs` the delivered record's `tradeMs` - `null` when
 * the send was queued or never went. */
export interface AlertSummary {
  id: string;
  t: string;
  market: Market;
  symbol: string;
  label: string;
  gap: boolean;
  price: number | null;
  feed: string | null;
  outcome: "pending" | "sent" | "queued" | "undelivered" | "suppressed";
  suppressed?: string;
  latencyMs: number | null;
  receivedMs?: number;
}

/** One market's part of the status. `off`: no source, the source `unavailable`, or no symbol in the market. */
export interface MarketWatchStatus {
  state: "off" | "no-calendar" | "closed" | "waiting" | "polling" | "after-close";
  session?: { date: string; open: string; close: string };
  watched: number;
  notWatched: string[];
  lastPollAt?: string;
  /** When the last poll that priced a quote began (as `lastPollAt` stamps it), kept across failed polls; absent before the first in this run. */
  lastGoodPollAt?: string;
  lastError?: string;
  uncovered?: true;
  today: { sent: number; suppressed: Record<"cooldown" | "cap" | "muted" | "off" | "window", number>; repeats: number };
}

/** A level for the Markets rows: its distance from its symbol's last polled price, `null` before one. */
export interface WatchMark {
  market: Market;
  symbol: string;
  kind: LevelKind;
  level: string;
  when: Level["when"];
  plan: string;
  file: string;
  distancePct: number | null;
}

/** One rule as the status lists it: `pct` a move rule's `move_pct` or a gap rule's `gap_pct`, `forms` a filing rule's,
 * `market` a news rule's; `symbols` the names its own list gives, at most {@link RULE_SYMBOLS_MAX}, and `holdings` and
 * `levels` whether it also follows those files. */
export interface RuleStatus {
  id: string;
  kind: "move_pct" | "gap" | "filing" | "news";
  pct?: number;
  forms?: string[];
  market?: boolean;
  symbols: string[];
  holdings: boolean;
  levels: boolean;
}

/** What the watch reports: `/data/desk/status`'s `watch`. `rules` in file order; `levels` the levels loaded across the
 * level files. */
export interface WatchStatus {
  state: "starting" | "idle" | "held-elsewhere" | "lease-failed" | "watching" | "stopped";
  markets: Record<Market, MarketWatchStatus>;
  holder?: { pid: number; since: string };
  /** Why the lease step failed, while `lease-failed`: its code, else its message. */
  leaseError?: string;
  muted?: MuteState;
  files: WatchFileStatus[];
  near: NearView[];
  marks: WatchMark[];
  pending: number;
  recent: AlertSummary[];
  filings: { state: "off" | "no-contact" | "polling" | "refused-today"; symbols: number; aShares: number; seeded: number; lastPollAt?: string; lastError?: string };
  rules: RuleStatus[];
  levels: number;
  ledgerError?: string;
}

/** One annotation run's end, as the annotation lane (src/annotator.ts) reports it and `alerts.jsonl` keeps it (spec §16
 * H1): the pass it checked, its session, its turn's outcome, the ids of the messages its reply went out as
 * (`<network>:<id>`; an older record's numbers read as `telegram:<n>`) - none when the reply was held back or queued -
 * the reply, at most 2,000 characters, and `directions`, the ids of the read-through blocks appended to it - absent when
 * none. `sources` are the refs of gravit's own 来源 blocks, parsed whole before the cut - absent when none - and `cut` is
 * `true` when the reply was longer than 2,000 characters, absent otherwise. `post` marks a news brief's run
 * (src/news-brief-lane.ts), its pass its `annotation` record's; absent on a why post's or a plan check's. The watch
 * writes one itself, outcome `restart`, for a pass a restart cut (the module header's THE CUT REASONS): `sessionId`
 * `""` when its post never opened, `sent` its line's ids - none when no line went - and `text` the line. */
export type AnnotatedRecord = {
  t: string;
  kind: "annotated";
  pass: string;
  sessionId: string;
  outcome: DeskTurnRecord["outcome"] | "restart";
  sent: string[];
  text: string;
  directions?: string[];
  sources?: SourceRef[];
  cut?: true;
  post?: "news-brief";
};

/** A message id as the watch keeps it, `<network>:<the network's own id>`. */
const MESSAGE_ID_RE = /^[a-z]{1,16}:\S{1,64}$/;

/** `x` as a message id: a `<network>:<id>` string as it is, a number an older record holds as Telegram's -
 * `telegram:<n>` (spec §8) - and `undefined` for anything else. */
export function messageIdOf(x: unknown): string | undefined {
  if (typeof x === "number") return Number.isSafeInteger(x) && x >= 0 ? `telegram:${x}` : undefined;
  return typeof x === "string" && MESSAGE_ID_RE.test(x) ? x : undefined;
}

/** A record's `sent` as message ids ({@link messageIdOf}); `undefined` when it is not a list of them. */
function idsOf(sent: unknown): string[] | undefined {
  if (!Array.isArray(sent)) return undefined;
  const ids = sent.map(messageIdOf);
  return ids.every((id): id is string => id !== undefined) ? ids : undefined;
}

/** `r` with the message ids it holds as strings: an older record's numbers become `telegram:<n>`. A `sent` that is not
 * a list of ids is left as it is - {@link WatchHandle.contextFor} reads no id from it. */
function withStringIds<R extends WatchRecord>(r: R): R {
  if (r.kind === "annotated") {
    /* `directions` kept only as a list of ids; anything else is dropped */
    const { directions, ...rest } = r;
    const kept = Array.isArray(directions) && directions.every((d) => typeof d === "string") ? { directions } : {};
    return { ...rest, sent: idsOf(r.sent) ?? [], ...kept } as R;
  }
  if (r.kind !== "delivered" && r.kind !== "batch") return r;
  const delivery = (r as { delivery?: unknown }).delivery;
  if (typeof delivery !== "object" || delivery === null || !("sent" in delivery)) return r;
  const ids = idsOf((delivery as { sent: unknown }).sent);
  return ids === undefined ? r : { ...r, delivery: { ...delivery, sent: ids } };
}

/** Whether `x` is an {@link AnnotatedRecord}, by the fields the watch reads back. */
export function isAnnotatedRecord(x: unknown): x is AnnotatedRecord {
  if (typeof x !== "object" || x === null) return false;
  const r = x as Record<string, unknown>;
  return r.kind === "annotated" && typeof r.t === "string" && typeof r.pass === "string" && typeof r.sessionId === "string"
    && typeof r.outcome === "string" && idsOf(r.sent) !== undefined && typeof r.text === "string";
}

/** A line of `alerts.jsonl` as the watch keeps it: src/watch-eval.ts's four kinds and the lane's `annotated`. */
type WatchRecord = AlertRecord | AnnotatedRecord;
const isWatchRecord = (x: unknown): x is WatchRecord => isAlertRecord(x) || isAnnotatedRecord(x);

/** The running watch. `tick` runs one tick now (after any under way); `stateText` the desk state, `undefined`
 * unless watching; `noteAnnotated` appends an annotation run's record to `alerts.jsonl` and keeps it in memory with
 * the rest; `noteAnnotation` does so for a news brief's `annotation` record from its runner (src/news-brief-lane.ts) when
 * it is one - marked `post: "news-brief"`, its time a time - naming only news alerts (key `news:<story>`) the watch holds
 * and did not find lost to a restart: anything else is one line (`watch news brief`) and not written, and nothing it is
 * handed throws; `contextFor` what a phone reply to the message `messageId` answers (spec §16 H1b): from the records of
 * the last {@link MEMORY_MS}, an alert's message gives that alert's text, as sent with no note - a news alert's followed
 * by its story's id line, `news story: <id>` -, and the annotation of its pass when there is one (a news push's: its
 * brief), then its lessons note (`lessons:` and the note) when one was made for it; a lessons block's message gives its
 * alert's text, as sent, and the note; an annotation's message gives its pass's alerts (each news alert's with its
 * story's id line) and the annotation; a message no alert record sent that the news step's catch-up went out as gives
 * the catch-up's text and its stories' id lines - at most {@link CONTEXT_MAX} characters, and `undefined` for a message
 * the watch did not send. The lessons and the catch-ups are kept in memory alone, not in `alerts.jsonl`, and a restart
 * forgets them. `newsStatus`
 * is the news step's status (src/news-step.ts `NewsStatus`) with the follow store's state (`follows`) once the store was
 * read and the Account's (`holdings`) once it was asked (see THE FOLLOWS), `undefined` until the step is made and in a
 * watch with no news step.
 * `dispose` stops it and releases the lease. */
export interface WatchHandle {
  tick(): Promise<void>;
  status(): WatchStatus;
  stateText(): Promise<string | undefined>;
  noteAnnotated(r: AnnotatedRecord): void;
  noteAnnotation(r: AlertAnnotation): void;
  contextFor(messageId: string): string | undefined;
  newsStatus(): NewsStatus | undefined;
  dispose(): Promise<void>;
}

/** The most a reply's context ({@link WatchHandle.contextFor}) carries, in UTF-16 code units: one Telegram message. */
const CONTEXT_MAX = 4_000;

/** How the watch's sends go (src/phone.ts): an alert of a rule marked `urgent: true` as `urgent`, which quiet hours do
 * not hold, and so a batch or a late send that carries one; every other alert, batch and late send, a lost line
 * and the watch's own lines as `alert`. */
const ALERT: DeliverOpts = { kind: "alert" };
const URGENT: DeliverOpts = { kind: "urgent" };
/* What the desk counts each send as (src/phone.ts PhoneWhat): an alert and a batch line are the watch's wiring's
 * `alert` (src/desk.ts deliverAs); its own lines, the lessons under an alert and a lost or cut line say so here. */
const NOTICE: DeliverOpts = { ...ALERT, what: "notice" };
/** How a send carrying `hits` goes - a batch, a late send: `urgent` when any of them is an urgent rule's, else
 * `alert`. */
const kindOfHits = (hits: readonly AlertHit[]): DeliverOpts => (hits.some((h) => h.urgent === true) ? URGENT : ALERT);

/** `text` cut to at most `max` UTF-16 code units, never between the two halves of a surrogate pair. */
export function cutAt(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

/** `rules` as the status lists them, in their order (see {@link RuleStatus}). */
export function rulesStatus(rules: readonly Rule[]): RuleStatus[] {
  return rules.map((r) => ({
    id: r.id,
    kind: r.kind,
    ...(r.kind === "move_pct" ? { pct: r.movePct } : r.kind === "gap" ? { pct: r.gapPct } : r.kind === "filing" ? { forms: [...r.forms] } : { market: r.market }),
    symbols: r.symbols.symbols.slice(0, RULE_SYMBOLS_MAX),
    holdings: r.symbols.holdings,
    levels: r.symbols.levels,
  }));
}

/** The lease's contents. */
interface Lease { pid: number; since: string; beat: string }

/** One of the watch's book files. */
interface BookFile<T> {
  file: string;
  path: string;
  kind: WatchFileStatus["kind"];
  load: (path: string, file: string, today: string) => Promise<LoadResult<T>>;
  /** What lstat said last time (mtime, size, inode - or missing), and the ET date it was read on. */
  stamp?: string;
  date?: string;
  /** The last good load's entries and sha256. */
  good: T[];
  sha?: string;
  status: WatchFileStatus;
}

/** A hit before the gate: its record but for the decision, and a decision taken before the gate (a filing's
 * window or cooldown). */
type Pending = { record: Omit<AlertHit, "decision" | "suppressed" | "id">; pre?: "window" | "cooldown" };

/** A pass's posted alerts waiting for the annotation lane: its pass, its hits, the message its post replies to, and
 * whether any of its hits is an urgent rule's. */
type PostEntry = { pass: string; hits: AlertHit[]; replyTo: string | undefined; urgent: boolean };

/** A send owed the phone whose send failed in transport (the module header's A SEND THAT FAILED): an alert - first
 * sent, or sent late at the ledger's first read, as `cause` says; a batch, its record but for its delivery, with the
 * alerts it lists; the line naming alerts lost for `cause`, owed `since` they were given up; or the line of a reason a
 * restart cut (THE CUT REASONS). */
type Owed =
  | { kind: "alert"; hit: AlertHit; cause: LateCause }
  | { kind: "batch"; rec: Omit<AlertBatch, "delivery" | "dropped">; held: AlertHit[] }
  | { kind: "lost"; hits: AlertHit[]; cause: LateCause; since: number }
  | { kind: "cut"; cut: CutReason };
/** An owed send waiting: `reason` its last failure's, `next` when it is tried next (never, past its tries of the
 * unanswered class), `unanswered` how many of its tries the account did not answer. */
type Unsent = Owed & { reason: string; next: number; unanswered: number };

/* ---------- small helpers ---------- */

const iso = (ms: number): string => new Date(ms).toISOString();
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const codeOf = (err: unknown): unknown => (err as { code?: unknown } | null | undefined)?.code;
/** A failure as a line names it: its code when it has one, else its message. */
const reasonOf = (err: unknown): string => {
  const code = codeOf(err);
  return typeof code === "string" ? code : errText(err);
};
const isAbsent = (err: unknown): boolean => codeOf(err) === "ENOENT" || codeOf(err) === "ENOTDIR";
const marketDate = (m: Market, at: number): string => (m === "us" ? etDate(new Date(at)) : bjDate(new Date(at)));
const levelText = (l: Pick<Level, "price" | "range">): string => (l.range !== undefined ? `${l.range[0]}-${l.range[1]}` : String(l.price));
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Whether `pid` lives: `process.kill(pid, 0)` answers without throwing. `ESRCH` (gone) and `EPERM` (another user's
 * process, so not a face on this home) are both no. */
export function pidAlive(pid: number, kill: (pid: number, signal: 0) => unknown = (p, s) => process.kill(p, s)): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The lease's text as a lease, or `undefined` for anything else. */
function leaseOf(text: string): Lease | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const { pid, since, beat } = (parsed ?? {}) as Partial<Record<keyof Lease, unknown>>;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  if (typeof since !== "string" || typeof beat !== "string" || !Number.isFinite(Date.parse(beat))) return undefined;
  return { pid, since, beat };
}

/** The lease on disk; `undefined` with none or one that is no lease. A read that fails otherwise rejects. */
async function readLease(path: string): Promise<Lease | undefined> {
  try {
    return leaseOf(await readFile(path, "utf8"));
  } catch (err) {
    if (isAbsent(err)) return undefined;
    throw err;
  }
}

/** One refusal as a `watch-load` event lists it, as the phone line does. */
function refusalText(r: LoadRefusal): string {
  const place = r.index === undefined ? "" : `#${r.index + 1}${r.symbol !== undefined ? ` ${r.symbol}` : ""}: `;
  return `${place}${r.reason}`;
}

/** The ET date `days` before `date`. */
function daysBefore(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}

/** The A-share session past the XSHG table: 09:30-15:00 Beijing on a weekday of the Beijing date of `at`. */
function cnPastSession(at: number): MarketSession | "closed" {
  const date = bjDate(new Date(at));
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (wd === 0 || wd === 6) return "closed";
  return { date, open: `${date}T01:30:00Z`, close: `${date}T07:00:00Z`, early: false };
}

const emptyToday = (): MarketWatchStatus["today"] => ({ sent: 0, suppressed: { cooldown: 0, cap: 0, muted: 0, off: 0, window: 0 }, repeats: 0 });

/* ---------- the watch ---------- */

/**
 * Install the watch: its boot - the ledgers read, then the first tick - on the clock's next timer turn, and a tick
 * every `tickMs` after (see the module header).
 * @param deps - see {@link WatchDeps}.
 */
export function installWatch(deps: WatchDeps): WatchHandle {
  const { home, root, clock } = deps;
  const pid = deps.pid ?? process.pid;
  const alive = deps.alive ?? ((p: number) => pidAlive(p));
  const tickMs = deps.tickMs ?? WATCH_TICK_MS;
  const log = deps.log ?? ((line: string): void => { console.error(line); });
  const dir = deskDir(home);
  const leasePath = join(dir, WATCH_LEASE_FILE);
  const alerts = appendChain(home, ALERTS_FILE, { log });
  const filingsLedger = appendChain(home, FILINGS_FILE, { log });
  const events = appendChain(home, EVENTS_FILE, { log });
  const edgar: Edgar | undefined = deps.edgar === undefined ? undefined : createEdgar({ fetch: deps.edgar.fetch, userAgent: deps.edgar.userAgent, now: () => clock.now() });

  /* ---- what the watch knows ---- */
  let state: WatchStatus["state"] = "starting";
  let holder: { pid: number; since: string } | undefined;
  let leaseBeat: number | undefined;
  let leaseError: string | undefined;
  let muted: MuteState | undefined;
  let day: WatchDay = emptyDay();
  let alertsRead = false;
  let ledgerError: string | undefined;
  let baseline: Baseline = { seeded: new Set(), seen: new Set() };
  let filingsRead = false;
  /** The alert records of the last {@link MEMORY_MS}: the rebuild's, then this run's, in order. */
  let records: WatchRecord[] = [];
  /** Each delivered record by its alert's id. */
  const deliveries = new Map<string, AlertDelivered>();
  /** The last priced print of each `market:symbol`. */
  const lastQuotes = new Map<string, WatchQuote>();
  const markets: Record<Market, MarketWatchStatus> = { us: { state: "off", watched: 0, notWatched: [], today: emptyToday() }, cn: { state: "off", watched: 0, notWatched: [], today: emptyToday() } };
  const inflight: Record<Market, boolean> = { us: false, cn: false };
  const lastStart: Partial<Record<Market, number>> = {};
  /** Each market's watched symbols by session date: how many polls answered, and whether one priced it. */
  const unpriced: Record<Market, { date?: string; seen: Map<string, { polls: number; priced: boolean }> }> = { us: { seen: new Map() }, cn: { seen: new Map() } };
  /** Each market's repeats its keys' cooldowns swallowed on a session date, as this run counted them. */
  const repeats: Record<Market, { date?: string; n: number }> = { us: { n: 0 }, cn: { n: 0 } };
  const filings: WatchStatus["filings"] = { state: "off", symbols: 0, aShares: 0, seeded: 0 };
  let filingsInflight = false;
  let filingsLastStart: number | undefined;
  let filingsRefusedOn: string | undefined;
  let filingsAbort: AbortController | undefined;
  /** The news step once made, and its module's load (see THE NEWS STEP). */
  let newsStep: NewsStep | undefined;
  let newsLoad: Promise<void> | undefined;
  /** The follows the watch holds (see THE FOLLOWS): the store's last answer, kept through a cut and a load error. */
  let followsHeld: readonly FollowName[] = [];
  /** The store's state for the status: `ok` once it answered, else why its last read failed; none before the first. */
  let followsState: string | undefined;
  /** The follows step's ask, until the store answers or the cut; and the store's read itself, until it settles - one at a
   * time, which the ask and {@link bookHasWatch} share. */
  let followsAsk: Promise<void> | undefined;
  let followsRead: Promise<readonly FollowName[]> | undefined;
  /** Whether the follows step's first ask of the run has settled - an answer, a load error or the cut: until then the
   * news step is not ticked, so its first poll takes the follows for none only after a load error or the cut (none is
   * held yet), never for want of an ask; the wait is the cut plus up to one tick at most. */
  let followsSettled = false;
  /** The Account's holdings as last asked, for the status: `ok`, or why the names are none or kept ones; none until the
   * Account is asked, and none again once the news rule no longer says `holdings`. */
  let holdingsState: string | undefined;

  /* ---- the book ---- */
  const bookFile = <T>(file: string, kind: WatchFileStatus["kind"], load: BookFile<T>["load"]): BookFile<T> => ({
    file, path: join(root, ...file.split("/")), kind, load, good: [], status: { file, kind, entries: 0, refusals: [] },
  });
  const holdingsFile = bookFile<Holding>("desk/holdings.yml", "holdings", (p, f) => loadHoldings(p, f));
  const levelsFile = bookFile<Level>("desk/levels.yml", "levels", (p, f, today) => loadLevels(p, f, today));
  const rulesFile = bookFile<Rule>("desk/rules.yml", "rules", (p, f) => loadRules(p, f));
  const strategyFiles = new Map<string, BookFile<Level>>();
  let filesRead = false;
  let book: { holdings: Holding[]; levels: Level[]; rules: Rule[] } = { holdings: [], levels: [], rules: [] };
  let keys: PriceKey[] = [];

  /* ---- the line memories: once ever (the files', the ledger's), once a dated key (the rest) ---- */
  const saidEver = new Set<string>();
  const saidOn = new Map<string, number>();
  const failed = new Set<string>();
  let lastEt: string | undefined;

  /* ---- the lessons a reply carries, in memory alone and lost at a restart: each note made by its alert's id, and
   * each message id a block went out as against its alert's id and that note ---- */
  const lessonsNotes = new Map<string, { text: string; at: number }>();
  const lessonsSent = new Map<string, { alert: string; text: string; at: number }>();
  /* ---- the news step's catch-ups this run, by each message id one went out as: its text and its stories' id lines, a
   * reply's context. In memory alone and lost at a restart: the watch's boot read is alerts.jsonl and filings.jsonl, not
   * news.jsonl, and a `catch-up` record keeps no text, so after a restart a reply under one carries no context ---- */
  const catchUps = new Map<string, { text: string; at: number }>();

  /* ---- the sends that failed in transport, by their alert's or batch's id (`lost:` and `cut:` for the lines) in the
   * order they failed, and whether a round is on the send chain (A SEND THAT FAILED) ---- */
  const unsent = new Map<string, Unsent>();
  let retryQueued = false;
  /* before it, no waiting send is tried: a failure in transport is the account's, not one send's (scheduleOwed) */
  let quietUntil = 0;

  /* ---- the chains: sends in order, posts on their own, and every pass and poll in flight ---- */
  let sendChain: Promise<void> = Promise.resolve();
  let postChain: Promise<void> = Promise.resolve();
  const flights = new Set<Promise<void>>();
  let tickChain: Promise<void> = Promise.resolve();
  let ticking: Promise<void> | undefined;
  let timer: unknown;
  let stopped = false;
  let disposing: Promise<void> | undefined;

  /** One line per distinct failure of a step; the step's next success says nothing. */
  const fail = (step: string, err: unknown): void => {
    const line = `${BIN}: desk: watch ${step}: ${reasonOf(err)}`;
    if (failed.has(line)) return;
    failed.add(line);
    log(line);
  };
  /** An alert the phone got, noted in the conversation (`deps.note`); a note that throws is one line. */
  const noteLine = (line: DeskLine): void => {
    if (deps.note === undefined) return;
    try {
      deps.note(line);
    } catch (err) {
      fail("note", err);
    }
  };
  /** Queue `job` behind every send before it; it never rejects. */
  const onSendChain = (job: () => Promise<void>): void => {
    sendChain = sendChain.then(job).catch((err: unknown) => { fail("send", err); });
  };
  /** Send `text` once for `key`: `ever` for a memory that never lapses. */
  const sayOnce = (key: string, text: string, opts: { ever?: boolean; at: number; replyTo?: string }): void => {
    if (opts.ever === true ? saidEver.has(key) : saidOn.has(key)) return;
    if (opts.ever === true) saidEver.add(key);
    else saidOn.set(key, opts.at);
    const replyTo = opts.replyTo;
    onSendChain(async () => {
      if (stopped) return;
      await deps.deliver(text, replyTo === undefined ? NOTICE : { ...NOTICE, replyTo });
    });
  };
  const track = (work: Promise<void>): void => {
    flights.add(work);
    void work.finally(() => { flights.delete(work); });
  };

  /* ---------- the lease ---------- */

  const stale = (l: Lease, at: number): boolean => !alive(l.pid) || at - Date.parse(l.beat) >= LEASE_STALE_MS;

  /** The lease step: whether this face holds the lease after it, beating or taking it over as due. */
  async function leaseStep(at: number): Promise<boolean> {
    if (leaseBeat !== undefined && at - leaseBeat < LEASE_BEAT_MS) return true;
    await mkdir(dir, { recursive: true });
    const seen = await readLease(leasePath);
    if (seen !== undefined && seen.pid !== pid && !stale(seen, at)) return heldBy(seen, at);
    await withFileLock(leasePath, async () => {
      if (stopped) return;
      const current = await readLease(leasePath);
      if (current !== undefined && current.pid !== pid && !stale(current, at)) return;
      const since = current?.pid === pid ? current.since : iso(at);
      await writeFileAtomic(leasePath, `${JSON.stringify({ pid, since, beat: iso(at) } satisfies Lease)}\n`, { mode: 0o600 });
    });
    const after = await readLease(leasePath);
    if (after?.pid !== pid) return after === undefined ? false : heldBy(after, at);
    leaseBeat = at;
    holder = { pid, since: after.since };
    return true;
  }

  /** Another face holds the lease: one log line per holder; the phone line is the tick's ({@link heldLine}). */
  function heldBy(other: Lease, at: number): false {
    void at;
    leaseBeat = undefined;
    holder = { pid: other.pid, since: other.since };
    const line = `${BIN}: desk: another face (pid ${other.pid}) runs the watch on this home; this one does not`;
    if (!failed.has(line)) {
      failed.add(line);
      log(line);
    }
    return false;
  }

  /** The last {@link bookHasWatch} answer: the stamps it was read under, its ET date and the strategies it listed. */
  let bookCheck: { stamp: string; date: string; names: string[]; answer: boolean } | undefined;

  /** The book files' stamps (mtime, size, inode - or missing), the follow store's in a watch that reads it, and the
   * strategies directory's, as one string. */
  async function bookStamp(names: readonly string[]): Promise<string> {
    const paths = [
      holdingsFile.path, levelsFile.path, rulesFile.path, ...(followsHook() === undefined ? [] : [join(dir, FOLLOWS_FILE)]),
      join(root, "strategies"), ...names.map((name) => join(root, "strategies", name, "levels.yml")),
    ];
    const stamps = await Promise.all(paths.map(async (path) => {
      try {
        const s = await lstat(path);
        return `${s.mtimeMs}:${s.size}:${s.ino}`;
      } catch (err) {
        return isAbsent(err) ? "missing" : `error:${reasonOf(err)}`;
      }
    }));
    return stamps.join("|");
  }

  /** Whether the book on disk names anything to watch - a price key, a US filing symbol or, in a watch given the news
   * reads, a news rule or a follow in the store (read only when nothing else is to be watched) - saying nothing: a face
   * that does not watch never phones the book's lines, and with nothing to watch sends none. It is read afresh only
   * when a file's stamp or the strategies directory's changed, or on a new ET date; else the last answer stands. */
  async function bookHasWatch(today: string): Promise<boolean> {
    if (bookCheck !== undefined && bookCheck.date === today && (await bookStamp(bookCheck.names)) === bookCheck.stamp) return bookCheck.answer;
    const loads = async <T>(load: Promise<LoadResult<T>>): Promise<T[]> => (await load.catch(() => undefined))?.entries ?? [];
    let strategies: string[] = [];
    try {
      strategies = (await listChannelDirs(root)).filter((c) => !c.isRoot).map((c) => c.name);
    } catch (err) {
      fail("strategies", err);
    }
    const holdings = await loads(loadHoldings(holdingsFile.path, holdingsFile.file));
    const rules = await loads(loadRules(rulesFile.path, rulesFile.file));
    const levels = [
      ...await loads(loadLevels(levelsFile.path, levelsFile.file, today)),
      ...(await Promise.all(strategies.map((name) => loads(loadLevels(join(root, "strategies", name, "levels.yml"), `strategies/${name}/levels.yml`, today))))).flat(),
    ];
    const watched = priceKeys({ holdings, levels, rules }).length > 0 || filingSymbols(rules, { holdings, levels }).polled.length > 0;
    const answer = watched || watchesNews(rules, newsRuleOf(rules) === null && (await storeHoldsFollow()));
    bookCheck = { stamp: await bookStamp(strategies), date: today, names: strategies, answer };
    return answer;
  }

  /** The held-elsewhere line, once per ET date, and only when there is something to watch (Starting). */
  async function heldLine(at: number): Promise<void> {
    if (holder === undefined || holder.pid === pid) return;
    const today = etDate(new Date(at));
    if (saidOn.has(`held:${today}`)) return;
    if (!(await bookHasWatch(today))) return;
    sayOnce(`held:${today}`, WATCH_LINES.heldElsewhere(holder.pid), { at });
  }

  /** The lease-failed line, once per ET date, and only when there is something to watch (Starting). */
  async function leaseFailedLine(at: number, reason: string): Promise<void> {
    const today = etDate(new Date(at));
    if (saidOn.has(`leaseFailed:${today}`)) return;
    if (!(await bookHasWatch(today))) return;
    sayOnce(`leaseFailed:${today}`, WATCH_LINES.leaseFailed(reason), { at });
  }

  /** Release the lease when it is this face's. */
  async function releaseLease(): Promise<void> {
    if (leaseBeat === undefined) return;
    leaseBeat = undefined;
    try {
      await withFileLock(leasePath, async () => {
        if ((await readLease(leasePath))?.pid === pid) await unlink(leasePath);
      });
    } catch (err) {
      fail("lease release", err);
    }
  }

  /* ---------- the files ---------- */

  /** Re-read `f` when it changed or the ET date did; whether its entries changed. */
  async function readBookFile<T>(f: BookFile<T>, today: string, at: number): Promise<boolean> {
    let stamp: string;
    try {
      const s = await lstat(f.path);
      stamp = `${s.mtimeMs}:${s.size}:${s.ino}`;
    } catch (err) {
      stamp = isAbsent(err) ? "missing" : `error:${reasonOf(err)}`;
    }
    if (stamp === f.stamp && today === f.date) return false;
    f.stamp = stamp;
    f.date = today;
    const r = await f.load(f.path, f.file, today);
    if (r.missing === true) {
      const had = f.good.length > 0;
      f.good = [];
      f.sha = undefined;
      f.status = { file: f.file, kind: f.kind, missing: true, entries: 0, refusals: [] };
      return had;
    }
    if (r.error !== undefined) {
      const { missing: _missing, ...last } = f.status;
      f.status = { ...last, entries: f.good.length, refusals: [], error: r.error };
      if (!saidEver.has(`file:${f.file}:error:${r.error}`)) events.append({ t: iso(at), kind: "watch-load", file: f.file, loaded: f.good.length, refused: [], error: r.error });
      sayOnce(`file:${f.file}:error:${r.error}`, WATCH_LINES.fileRefused(f.file, r.error), { ever: true, at });
      return false;
    }
    /* the boot's first read is the baseline: a clean file then says nothing */
    const first = !filesRead;
    f.good = r.entries;
    f.status = { file: f.file, kind: f.kind, entries: r.entries.length, refusals: r.refusals, loadedAt: iso(at) };
    const sha = r.sha256 ?? "";
    if (r.refusals.length > 0) {
      const key = `file:${f.file}:${sha}:${JSON.stringify(r.refusals.map(refusalText))}`;
      if (!saidEver.has(key)) events.append({ t: iso(at), kind: "watch-load", file: f.file, loaded: r.entries.length, refused: r.refusals.map(refusalText) });
      sayOnce(key, WATCH_LINES.fileLoaded(f.file, r.entries.length, r.refusals), { ever: true, at });
    } else if (!first && sha !== f.sha) {
      const key = `file:${f.file}:${sha}`;
      if (!saidEver.has(key)) events.append({ t: iso(at), kind: "watch-load", file: f.file, loaded: r.entries.length, refused: [] });
      sayOnce(key, WATCH_LINES.fileChanged(f.file, sha, r.entries.length), { ever: true, at });
    }
    f.sha = sha;
    return true;
  }

  /** The files step: every book file re-read as due, the book and its keys rebuilt when one changed. */
  async function filesStep(at: number): Promise<void> {
    const today = etDate(new Date(at));
    const wasRead = filesRead;
    let names: string[] | undefined;
    try {
      names = (await listChannelDirs(root)).filter((c) => !c.isRoot).map((c) => c.name);
    } catch (err) {
      fail("strategies", err);
    }
    let changed = false;
    if (names !== undefined) {
      for (const name of [...strategyFiles.keys()]) {
        if (!names.includes(name)) {
          changed = changed || (strategyFiles.get(name)?.good.length ?? 0) > 0;
          strategyFiles.delete(name);
        }
      }
      for (const name of names) {
        if (!strategyFiles.has(name)) strategyFiles.set(name, bookFile<Level>(`strategies/${name}/levels.yml`, "levels", (p, f, d) => loadLevels(p, f, d)));
      }
    }
    for (const f of [holdingsFile, levelsFile, rulesFile]) {
      try {
        if (await readBookFile<unknown>(f as BookFile<unknown>, today, at)) changed = true;
      } catch (err) {
        fail(`load ${f.file}`, err);
      }
    }
    for (const f of strategyFiles.values()) {
      try {
        if (await readBookFile(f, today, at)) changed = true;
      } catch (err) {
        fail(`load ${f.file}`, err);
      }
    }
    filesRead = true;
    if (!changed && wasRead) return;
    book = {
      holdings: holdingsFile.good,
      levels: [...levelsFile.good, ...[...strategyFiles.values()].flatMap((f) => f.good)],
      rules: rulesFile.good,
    };
    keys = priceKeys(book);
  }

  const fileStatuses = (): WatchFileStatus[] => [levelsFile.status, ...[...strategyFiles.values()].map((f) => f.status), holdingsFile.status, rulesFile.status];

  /* ---------- the symbols ---------- */

  /** A market's symbols to poll, in rank: the held ones, then the levels' in file order, then the rules', sorted. */
  function rankedSymbols(m: Market): string[] {
    const keyed = new Set(keys.filter((k) => k.market === m).map((k) => k.symbol));
    const out: string[] = [];
    const add = (s: string): void => {
      if (keyed.has(s) && !out.includes(s)) out.push(s);
    };
    for (const h of book.holdings) if (h.market === m) add(h.symbol);
    for (const l of book.levels) if (l.market === m) add(l.symbol);
    for (const s of [...keyed].sort()) add(s);
    return out;
  }

  const sourceOk = (): boolean => deps.quotes !== undefined && deps.quotes.unavailable === undefined;

  /* ---------- the markets ---------- */

  /** One market's step: its calendar, its window, and its poll when due. Returns the calendar's answer, when asked. */
  async function marketStep(m: Market, at: number): Promise<DayAnswer | undefined> {
    const mk = markets[m];
    const symbols = sourceOk() ? rankedSymbols(m) : [];
    const max = m === "us" ? WATCH_US_MAX : WATCH_CN_MAX;
    mk.watched = Math.min(symbols.length, max);
    mk.notWatched = symbols.slice(max);
    if (symbols.length === 0) {
      mk.state = "off";
      delete mk.session;
      delete mk.uncovered;
      return undefined;
    }
    let answer: DayAnswer;
    try {
      answer = await deps.calendars[m].today(at);
    } catch (err) {
      answer = { ok: false, date: marketDate(m, at), error: errText(err) };
    }
    let session: MarketSession | undefined;
    let uncovered = false;
    if (!answer.ok) {
      if (m === "cn" && bjDate(new Date(at)) > XSHG_COVERED.through) {
        const past = cnPastSession(at);
        if (past !== "closed") {
          session = past;
          uncovered = true;
        }
      } else {
        mk.state = "no-calendar";
        mk.lastError = answer.error;
        delete mk.session;
        delete mk.uncovered;
        if (m === "us") sayOnce(`noCalendar:${answer.date}`, WATCH_LINES.noCalendar(answer.error), { at });
        else fail("cn calendar", new Error(`${answer.date}: ${answer.error}`));
        return answer;
      }
    } else if (answer.session !== "closed") {
      session = answer.session;
    }
    if (session === undefined) {
      mk.state = "closed";
      delete mk.session;
      delete mk.uncovered;
      return answer;
    }
    mk.session = { date: session.date, open: session.open, close: session.close };
    if (uncovered) mk.uncovered = true;
    else delete mk.uncovered;
    /* a US share from 04:00 ET of its date to the close plus 4 h; an A share ten minutes before the open to a minute
     * after the close */
    const from = m === "us" ? Date.parse(nyInstant(session.date, 4, 0)) : Date.parse(session.open) - WATCH_LEAD_MS;
    const to = Date.parse(session.close) + (m === "us" ? AFTER_HOURS_MS : WATCH_TAIL_MS);
    mk.state = at < from ? "waiting" : at >= to ? "after-close" : "polling";
    if (mk.state !== "polling") return answer;
    if (uncovered) sayOnce(`pastTable:${session.date}`, WATCH_LINES.cnPastTable(XSHG_COVERED.through), { at });
    if (mk.notWatched.length > 0) sayOnce(`overCap:${m}:${session.date}:${mk.notWatched.join(",")}`, WATCH_LINES.overCap(m, max, mk.notWatched), { at });
    const cadence = m === "us" ? WATCH_US_POLL_MS : WATCH_CN_POLL_MS;
    const last = lastStart[m];
    if (!inflight[m] && (last === undefined || at - last >= cadence)) {
      inflight[m] = true;
      lastStart[m] = at;
      mk.lastPollAt = iso(at);
      const watched = symbols.slice(0, max);
      const sessions = m === "us" ? { us: { ...session, prev: prevSession(session.date) } } : { cn: uncovered ? { ...session, uncovered: true as const } : session };
      track((async () => {
        try {
          await pricePass(m, watched, session, sessions, at);
        } catch (err) {
          fail(`${m} pass`, err);
        } finally {
          inflight[m] = false;
        }
      })());
    }
    return answer;
  }

  /** The date of the US session before `date`: the calendar's window's, else the XNYS rules' (the calendar's window
   * starts on the date it was asked for, so it rarely holds the one before); the date itself, as a last resort, when
   * neither can say - every print of the session then measures from one reference. */
  function prevSession(date: string): string {
    return sessionBefore(deps.calendars.us.window(), date) ?? xnysPrevious(date) ?? date;
  }

  /** A failed poll: its reason the market's `lastError`, said once per session date. */
  function failedPoll(m: Market, date: string, reason: string, at: number): void {
    markets[m].lastError = reason;
    sayOnce(`noPrices:${m}:${date}`, WATCH_LINES.noPrices(m, reason), { at });
  }

  /** One market's poll: one snapshot over its ids alone, mapped and judged. */
  async function pricePass(m: Market, watched: string[], session: MarketSession, sessions: Parameters<typeof evaluatePass>[3], at: number): Promise<void> {
    const source = deps.quotes;
    if (source === undefined) return;
    let payload;
    try {
      payload = await source.snapshot(watched.map((symbol) => ({ id: idOf(m, symbol), market: m, symbol })));
    } catch (err) {
      failedPoll(m, session.date, err instanceof HttpError && err.status === 429 ? "busy" : errText(err), at);
      return;
    }
    const own = payload.quotes.filter((q) => q.market === m);
    const quotes = own.map(watchQuoteOf);
    const pricedOf = (q: WatchQuote | undefined): boolean => q !== undefined && q.status !== "unavailable" && q.price !== null;
    if (!quotes.some(pricedOf)) {
      failedPoll(m, session.date, own.find((q) => q.message !== "")?.message ?? "the Market read answered no quote", at);
      return;
    }
    delete markets[m].lastError;
    markets[m].lastGoodPollAt = iso(at);
    for (const q of quotes) if (pricedOf(q)) lastQuotes.set(`${m}:${q.symbol}`, q);
    /* a symbol unpriced on its first polls of the session date (ruling 16) */
    const u = unpriced[m];
    if (u.date !== session.date) {
      u.date = session.date;
      u.seen = new Map();
    }
    for (const symbol of watched) {
      const q = quotes.find((x) => x.symbol === symbol);
      const seen = u.seen.get(symbol) ?? { polls: 0, priced: false };
      seen.polls += 1;
      if (pricedOf(q)) seen.priced = true;
      u.seen.set(symbol, seen);
      if (!seen.priced && seen.polls === UNPRICED_POLLS) {
        const reason = own.find((x) => x.symbol === symbol)?.message || "the Market read answered no quote for it";
        sayOnce(`unpriced:${m}:${session.date}:${symbol}:${reason}`, WATCH_LINES.unpriced(symbol, reason), { at });
      }
    }
    const watchedSet = new Set(watched);
    const judged = keys.filter((k) => k.market === m && watchedSet.has(k.symbol));
    const before = new Map(judged.map((k) => [k.key, day.keys.get(k.key)] as const));
    const counts = new Map([...before].map(([key, kd]) => [key, kd?.repeats ?? 0] as const));
    const hits = evaluatePass(day, judged, quotes, sessions, at);
    /* the repeats this pass swallowed, on the session date it judged: a US key's reference is the previous close in
     * pre-market and the session, so its day's repeats cannot be told by its reference */
    let swallowed = 0;
    for (const [key, kd] of before) {
      const now = day.keys.get(key);
      if (now !== undefined) swallowed += now.repeats - (now === kd ? (counts.get(key) ?? 0) : 0);
    }
    if (swallowed > 0) {
      const r = repeats[m];
      if (r.date !== session.date) {
        r.date = session.date;
        r.n = 0;
      }
      r.n += swallowed;
    }
    if (hits.length === 0) return;
    const pass = passId();
    queueHits(pass, hits.map((h) => ({ record: priceRecord(h, pass, at) })), at);
  }

  /** The holding a symbol's alert names. */
  const holdingOf = (symbol: string): AlertHit["holding"] => {
    const h = book.holdings.find((x) => x.symbol === symbol);
    return h === undefined ? null : { qty: h.qty, avgCost: h.avgCost };
  };

  /** Whether a sent alert gets a why turn (spec §5.3): a US price move, a `move` hit (labelled `gap` or not) or a
   * `gap` rule's. */
  const whyOf = (rec: AlertHit): boolean => rec.market === "us" && (rec.trigger.type === "move" || rec.trigger.type === "gap");

  /** A price hit's record, but for its id and decision. */
  function priceRecord(h: Hit, pass: string, at: number): Pending["record"] {
    return {
      t: iso(at), kind: "alert", pass, date: h.date, key: h.key.key, market: h.key.market, symbol: h.key.symbol, label: h.key.label,
      trigger: h.key.trigger, gap: h.gap, quote: snapOf(h.quote), holding: holdingOf(h.key.symbol), plan: h.key.plan, source: h.key.source,
      annotate: h.key.annotate, ref: h.ref,
      ...(h.phase !== undefined ? { phase: h.phase } : {}),
      ...(h.onePrint === true ? { onePrint: true as const } : {}),
      ...(h.key.urgent ? { urgent: true as const } : {}),
    };
  }

  /* ---------- the sends ---------- */

  /** OFF and MUTE as in force at `at`; a switch that cannot be read is one line, and not in force. */
  async function flagsAt(at: number): Promise<{ off: boolean; muted: boolean }> {
    let off = false;
    let mute = false;
    try {
      const o = await readOffState(home, () => at);
      off = o.state !== undefined && !o.expired;
    } catch (err) {
      fail("OFF", err);
    }
    try {
      const s = await readMuteState(home, () => at);
      mute = s.state !== undefined && !s.expired;
    } catch (err) {
      fail("MUTE", err);
    }
    return { off, muted: mute };
  }

  /** Record a pass's hits, deliver its sends in order, and queue its annotation - on the send chain. A send that fails
   * in transport is held to be tried again, with no `delivered` record, and is posted nothing (A SEND THAT FAILED). */
  function queueHits(pass: string, pending: Pending[], at: number): void {
    onSendChain(async () => {
      const needsGate = pending.some((p) => p.pre === undefined);
      const flags = needsGate ? await flagsAt(at) : { off: false, muted: false };
      const decided: AlertHit[] = pending.map((p) => {
        const id = alertId();
        const g = p.pre !== undefined ? { send: false as const, suppressed: p.pre } : gate(day, at, flags, id);
        const rec: AlertHit = g.send ? { ...p.record, id, decision: "send" } : { ...p.record, id, decision: "suppressed", suppressed: g.suppressed };
        records.push(rec);
        alerts.append(rec);
        return rec;
      });
      const sends = decided.filter((r) => r.decision === "send");
      if (sends.length === 0) return;
      let spent = false;
      const budget = deps.budget;
      if (deps.post !== undefined && budget !== undefined && sends.some((r) => r.annotate)) {
        try {
          spent = (await budget()).spent;
        } catch (err) {
          fail("budget", err);
        }
      }
      const delivered: { rec: AlertHit; result: DeliverResult }[] = [];
      for (const rec of sends) {
        /* dispose has begun: no deliver after it and no post, and each send left is recorded undelivered, so none
         * stays pending */
        /* a why turn for a US price move; a plan check for another annotated hit with a plan; an A-share move with
         * no plan is posted nothing (why-it-moved task 10), so nothing is said to follow, the budget or not */
        const why = whyOf(rec);
        const note = deps.post === undefined || !rec.annotate || (!why && rec.plan === null) ? "none" : spent ? "budget" : why ? "why" : "follows";
        let result: DeliverResult;
        /* whether the text was built: a throw before it is final, as no try again mends it */
        let built = false;
        if (stopped) result = { undelivered: "the face shut down" };
        else {
          /* the text built inside the try, as before: a throw is this alert's undelivered answer, never the pass's */
          let text = "";
          try {
            text = alertText(rec, clock.now(), note);
            built = true;
            result = await deps.deliver(text, rec.urgent === true ? URGENT : ALERT);
          } catch (err) {
            result = { undelivered: `send failed: ${errText(err)}` };
          }
          if (!("undelivered" in result)) noteLine({ kind: "alert", alert: rec.id, symbol: rec.symbol, label: rec.label, text });
        }
        const failure = built ? transportFailureOf(result) : undefined;
        if (failure !== undefined && "undelivered" in result) {
          holdUnsent(rec.id, { kind: "alert", hit: rec, cause: "send" }, result, failure);
          continue;
        }
        const done = clock.now();
        const sent = "sent" in result;
        const asOf = rec.quote === null ? Number.NaN : Date.parse(rec.quote.asOf);
        const received = rec.quote?.receivedAt == null ? Number.NaN : Date.parse(rec.quote.receivedAt);
        const d: AlertDelivered = {
          t: iso(done), kind: "delivered", id: rec.id, delivery: result,
          latency: { tradeMs: sent && Number.isFinite(asOf) ? done - asOf : null, receivedMs: sent && Number.isFinite(received) ? done - received : null },
          /* what the phone was promised, for the next first read should the stop cut the post (THE CUT REASONS) */
          ...(!("undelivered" in result) && (note === "why" || note === "follows") ? { note } : {}),
        };
        records.push(d);
        deliveries.set(rec.id, d);
        alerts.append(d);
        if (!("undelivered" in result)) {
          delivered.push({ rec, result });
          if (rec.trigger.type !== "filing") askLessons(rec, result);
        }
      }
      if (stopped) return;
      /* posted: an annotated alert that gets a why turn or has a plan to check - the hits whose note was not "none" */
      const posted = delivered.filter((d) => d.rec.annotate && (whyOf(d.rec) || d.rec.plan !== null));
      if (deps.post === undefined || spent || posted.length === 0) return;
      /* the post replies to the first posted alert delivered - none when the outlet queued it (ruling 16) */
      const first = posted[0];
      const replyTo = "sent" in first.result ? first.result.sent[0] : undefined;
      queuePost({ pass, hits: posted.map((d) => d.rec), replyTo, urgent: posted.some((d) => d.rec.urgent === true) });
    });
  }

  /** Ask the owner's lessons on a price alert the phone got (`deps.lessons`), beside the send chain and never on it nor
   * among the flights dispose waits for, so no send, no post and no shutdown waits for the memory: its block goes on
   * the send chain as the alert's reply (with the alert's kind; with no reply when the outlet queued the alert), and
   * the conversation is told only once that send was not refused, or once a block of the same `phoneKey` went - a
   * note with no block is told at once. One block a `phoneKey` an ET day (`lessons-phone:<phoneKey>` among the dated
   * memories; `key` stands in for an answer that gives none), marked only by a block that was not refused; one note a
   * `key` an ET day (`lessons:<key>`), marked when it is told. Nothing is sent or told once dispose has begun; a throw
   * anywhere is one `watch lessons` line. */
  function askLessons(rec: AlertHit, result: DeliverResult): void {
    const lessons = deps.lessons;
    if (lessons === undefined) return;
    /* tracked by nothing: dispose never waits for an ask, whose answer it would drop anyway */
    void (async () => {
      try {
        const replyTo = "sent" in result ? result.sent[0] : undefined;
        const kind = rec.urgent === true ? URGENT : ALERT;
        const answer = await lessons(rec);
        if (stopped || answer === undefined) return;
        const noteSaid = `lessons:${answer.key}`;
        const phoneSaid = `lessons-phone:${answer.phoneKey ?? answer.key}`;
        const tell = (): void => {
          if (answer.note === undefined || saidOn.has(noteSaid)) return;
          saidOn.set(noteSaid, clock.now());
          lessonsNotes.set(rec.id, { text: answer.note, at: clock.now() });
          noteLine({ kind: "alert", alert: rec.id, symbol: rec.symbol, lessons: true, text: answer.note });
        };
        const phone = answer.phone;
        if (phone === undefined || saidOn.has(phoneSaid)) {
          tell();
          return;
        }
        onSendChain(async () => {
          if (stopped) return;
          if (saidOn.has(phoneSaid)) {
            tell();
            return;
          }
          let sent: DeliverResult;
          try {
            sent = await deps.deliver(phone, { ...kind, what: "lessons", ...(replyTo === undefined ? {} : { replyTo }) });
          } catch (err) {
            fail("lessons", err);
            return;
          }
          if ("undelivered" in sent || stopped) return;
          saidOn.set(phoneSaid, clock.now());
          if ("sent" in sent && answer.note !== undefined) {
            for (const id of sent.sent) {
              const messageId = messageIdOf(id);
              if (messageId !== undefined) lessonsSent.set(messageId, { alert: rec.id, text: answer.note, at: clock.now() });
            }
          }
          tell();
        });
      } catch (err) {
        fail("lessons", err);
      }
    })();
  }

  /** A pass's posted alerts waiting for the annotation lane (why-it-moved task 10), and whether a drain runs. */
  const postBuffer: PostEntry[] = [];
  let draining = false;

  /** Put a pass's posted alerts on the buffer, and start the drain on the post chain unless one runs. The drain waits
   * for the lane to be idle (`deps.idle`), takes the whole buffer, posts it as one ({@link postFolded}) and goes round
   * again while entries wait - so the passes that come while a turn runs are folded into one post when it ends. No
   * wait comes before a post when the lane is idle. */
  function queuePost(entry: PostEntry): void {
    postBuffer.push(entry);
    if (draining) return;
    draining = true;
    postChain = postChain.then(async () => {
      try {
        while (postBuffer.length > 0 && !stopped) {
          await deps.idle?.().catch(() => {});
          if (stopped) break;
          const taken = postBuffer.splice(0);
          try {
            await postFolded(taken);
          } catch (err) {
            fail("post", err);
          }
        }
      } finally {
        draining = false;
      }
    }).catch((err: unknown) => { fail("post", err); });
  }

  /** One post over `entries`' hits, in order: the first entry's pass and reply, `urgent` if any entry's is - a why
   * post when any hit is a US price move, else the plan check; then one annotation record naming every alert, and a
   * refused post's line as a reply once per ET date - neither for a refusal answered once dispose has begun, which the
   * next first read closes (THE CUT REASONS). A why post asks the read-through ({@link readThroughOf}) for the
   * fallen companies with no direction on record and lists the others for the face's line; when that variant cannot be
   * built it is one line and the plain why post goes - a read-through never costs the reason. */
  async function postFolded(entries: readonly PostEntry[]): Promise<void> {
    const hits = entries.flatMap((e) => e.hits);
    const { pass, replyTo } = entries[0]!;
    const urgent = entries.some((e) => e.urgent);
    let r: PostResult;
    try {
      const ctx = hits.some(whyOf) ? await whyContext(hits) : undefined;
      if (stopped) return;
      let readThrough: { asks: ReadThroughAsk[]; later: ReadThroughEvent[] } | undefined;
      let body: ReturnType<typeof whyPost> | undefined;
      if (ctx !== undefined) {
        try {
          readThrough = await readThroughOf(hits);
          if (stopped) return;
          if (readThrough !== undefined) body = whyPost(hits, pass, clock.now(), ctx, { readThrough: readThrough.asks.map((a) => a.symbol) });
        } catch (err) {
          log(`${BIN}: desk: watch read-through: ${errText(err)}; the why post goes without it`);
          readThrough = undefined;
          body = undefined;
        }
      }
      const at = clock.now();
      body ??= ctx === undefined ? annotationPost(hits, pass, at) : whyPost(hits, pass, at, ctx);
      const post = deps.post;
      if (post === undefined) return;
      r = await post({
        ...body,
        ...(replyTo === undefined ? {} : { replyTo }),
        ...(urgent ? { urgent: true } : {}),
        ...(readThrough === undefined ? {} : { readThrough }),
      });
    } catch (err) {
      r = { refused: "error", line: `the desk could not annotate this alert: ${errText(err)}` };
    }
    /* a refusal answered once dispose has begun - the lane shut down behind it - goes unrecorded, as its line could not
     * go: the next face's first read closes the pass with its own line (THE CUT REASONS) */
    if (stopped && "refused" in r) return;
    const done = clock.now();
    const rec: AlertAnnotation = "opened" in r
      ? { t: iso(done), kind: "annotation", pass, alerts: hits.map((h) => h.id), result: "opened", sessionId: r.sessionId }
      : { t: iso(done), kind: "annotation", pass, alerts: hits.map((h) => h.id), result: "refused", reason: r.refused };
    records.push(rec);
    alerts.append(rec);
    if ("refused" in r) sayOnce(`post:${etDate(new Date(done))}:${r.line}`, r.line, { at: done, ...(replyTo === undefined ? {} : { replyTo }) });
  }

  /** A why post's read-through, or none when it has nothing to ask: with `deps.readThrough` ready, each symbol of the
   * US price moves that fell (`quote.chgPct` below 0), never an index fund (src/readthrough-lane.ts
   * `READ_THROUGH_NEVER`: a direction is for one company's own event), once in the hits' order, as
   * `{ symbol, ref, since }` - the hit's
   * reference close, else its date, and {@link sinceOf} it - asked `given`: false is an ask, true a later alert of an
   * event already given, listed as `{ symbol, ref }`; a `given` that rejects leaves the symbol out of both, with one
   * line. `undefined` with no lane, a lane not ready, or both lists empty. */
  async function readThroughOf(hits: readonly AlertHit[]): Promise<{ asks: ReadThroughAsk[]; later: ReadThroughEvent[] } | undefined> {
    const lane = deps.readThrough;
    if (lane === undefined || !lane.ready()) return undefined;
    const candidates = new Map<string, ReadThroughAsk>();
    for (const hit of hits) {
      if (!whyOf(hit) || hit.quote === null || typeof hit.quote.chgPct !== "number" || !(hit.quote.chgPct < 0)) continue;
      if (READ_THROUGH_NEVER.includes(hit.symbol)) continue;
      if (!candidates.has(hit.symbol)) candidates.set(hit.symbol, { symbol: hit.symbol, ref: hit.ref ?? hit.date, since: sinceOf(hit, hit.quote.asOf) });
    }
    const asks: ReadThroughAsk[] = [];
    const later: ReadThroughEvent[] = [];
    for (const candidate of candidates.values()) {
      let given: boolean;
      try {
        given = await lane.given(candidate.symbol, candidate.ref);
      } catch (err) {
        log(`${BIN}: desk: watch read-through: ${candidate.symbol} ${candidate.ref}: the record could not be read: ${errText(err)}`);
        continue;
      }
      if (given) later.push({ symbol: candidate.symbol, ref: candidate.ref });
      else asks.push(candidate);
    }
    return asks.length === 0 && later.length === 0 ? undefined : { asks, later };
  }

  /** The instant a US price hit's event's session began, ISO - a print at or after it is the market's reaction to the
   * event (plugins/readthrough/service-row.mjs): for a hit in after-hours, that session day's regular close plus
   * {@link CLOSE_PRINT_MS}, past the closing cross, whose change is still the whole day's; for any other, 04:00 ET of
   * the hit's date, so a print of the evening before is not taken for the reaction. When the close cannot be told,
   * `printAt`, the alert's own print. */
  function sinceOf(hit: AlertHit, printAt: string): string {
    let at: number | undefined;
    try {
      at = hit.phase === "after" ? knownCloseOf(hit.date) : Date.parse(nyInstant(hit.date, 4, 0));
    } catch {
      at = undefined;   // not a date
    }
    return at !== undefined && Number.isFinite(at) ? new Date(hit.phase === "after" ? at + CLOSE_PRINT_MS : at).toISOString() : printAt;
  }

  /** `work`, or why not: a rejection's reason, or {@link WHY_READ_MS} on the clock passing - when its signal aborts. */
  async function bounded<T>(what: string, work: (signal: AbortSignal) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
    const abort = new AbortController();
    let timer: unknown;
    const late = new Promise<{ ok: false; reason: string }>((done) => {
      timer = clock.setTimeout(() => {
        const reason = `the ${what} read passed ${WHY_READ_MS / 1000} s`;
        abort.abort(new Error(reason));
        done({ ok: false, reason });
      }, WHY_READ_MS);
    });
    try {
      const read = (async () => work(abort.signal))().then(
        (value) => ({ ok: true as const, value }),
        (err: unknown) => ({ ok: false as const, reason: `the ${what} read failed: ${errText(err)}` }),
      );
      return await Promise.race([read, late]);
    } finally {
      clock.clearTimeout(timer);
    }
  }

  /** The close instant of the US session dated `date`: the calendar's, else the XNYS rules', else `undefined`. */
  function knownCloseOf(date: string): number | undefined {
    const window = deps.calendars.us.window();
    const session = window === undefined ? undefined : sessionFor(window, date);
    if (session !== undefined && session !== "closed") return Date.parse(session.close);
    try {
      const rules = xnysWindow(date, 1).sessions[0];
      if (rules !== undefined) return Date.parse(rules.close);
    } catch {
      /* not a date */
    }
    return undefined;
  }

  /** The close instant of the US session dated `date`: {@link knownCloseOf}, else 16:00 ET. */
  function closeOf(date: string): number {
    return knownCloseOf(date) ?? Date.parse(nyInstant(date, 16, 0));
  }

  /** What a why post reads besides its alerts (spec §5.3, §5.13): the US symbols' headlines since the earliest
   * reference close of their price alerts, their 8-K filings accepted in the last 24 h - a failure said in its place -
   * and the stories gravit pushed in the last {@link WHY_PUSHED_MS} ({@link pushedStories}), absent when none was; the
   * three read at once, each bounded at {@link WHY_READ_MS}. An A share's headlines are said unavailable. */
  async function whyContext(hits: readonly AlertHit[]): Promise<WhyContext> {
    const usHits = hits.filter((h) => h.market === "us");
    const symbols = [...new Set(usHits.map((h) => h.symbol))];
    const closes = usHits.filter((h) => h.trigger.type !== "filing").map((h) => closeOf(h.ref ?? h.date)).filter(Number.isFinite);
    const since = new Date(closes.length > 0 ? Math.min(...closes) : clock.now() - WHY_FILINGS_MS).toISOString();
    const [news, filings, pushed] = await Promise.all([newsFor(symbols, since), filingsFor(symbols), pushedStories(clock.now())]);
    for (const h of hits) if (h.market !== "us" && !news.has(h.symbol)) news.set(h.symbol, { unavailable: "an A share: the headline read covers US shares" });
    return { news, filings, ...(pushed.length === 0 ? {} : { pushed }) };
  }

  /** The stories gravit pushed in the last {@link WHY_PUSHED_MS} of `now` (spec §5.13, "a cause already pushed"): the
   * stories `news.jsonl` holds opened within it (src/news-ledger.ts `storiesOf` over its records, read once), each kept
   * only when a push alert of it the watch keeps - an update's never stands for its push - reached the phone, or was
   * held for quiet hours and was brought by a catch-up that went or may still be ({@link pushReached}, which reads the
   * same records' `catch-up` lines). So never a story muted, switched off, held by the cap, lost to a restart, or
   * recorded with no push alert. The read is bounded at {@link WHY_READ_MS}; one that fails or passes it is one line and
   * none, and the why post goes without them. */
  async function pushedStories(now: number): Promise<NewsStory[]> {
    const r = await bounded("news story", async () => {
      const { records: news } = await readRecords(home, NEWS_FILE, isNewsRecord);
      /* the alert ids the ledger's catch-ups name - not the run's `catchUps`, a reply's context by message id */
      const caughtUp = { went: new Set<string>(), dropped: new Set<string>() };
      for (const c of news) {
        if (c.kind !== "catch-up") continue;
        if (c.dropped !== undefined) for (const id of c.alerts) caughtUp.dropped.add(id);
        if (c.delivery !== undefined && !("undelivered" in c.delivery)) for (const id of c.alerts) caughtUp.went.add(id);
      }
      const reached = new Set<string>();
      for (const rec of records) if (rec.kind === "alert" && pushReached(rec, now, caughtUp)) reached.add(rec.key.slice("news:".length));
      return storiesOf(news, WHY_PUSHED_MS, now).filter((s) => reached.has(s.id));
    });
    if (r.ok) return r.value;
    log(`${BIN}: desk: watch pushed stories: ${r.reason}; the why post goes without them`);
    return [];
  }

  /** Whether `alert` is a story's push (key `news:<story>`, a news trigger of decision `push`: an update is not) that
   * reached the phone or still may: sent, its delivery not refused (`sent` or `queued`, a late replay's among them); or
   * held for quiet hours - by the step's window (`suppressed: "quiet"`) or by the Account ({@link QUIET_HOURS}) - and
   * then named by a catch-up that went, or else named by no catch-up dropped under MUTE or OFF and at most
   * {@link CATCH_UP_MAX_AGE_MS} old at `now`. That last is src/news-gate.ts `heldForCatchUp`'s rule for a hold still
   * waiting (a catch-up answered undelivered clears nothing), mirrored here: the gate is the news step's, loaded with it,
   * and importing it would load it with every watch. Never a push muted, switched off or held by the cap, a send not yet
   * delivered (in flight, or left by a crash) or one lost to a restart.
   * @param caughtUp - the alert ids `news.jsonl`'s `catch-up` records name: of one that went, of one dropped. */
  function pushReached(alert: AlertHit, now: number, caughtUp: { went: ReadonlySet<string>; dropped: ReadonlySet<string> }): boolean {
    const trigger = alert.trigger as Partial<NewsTrigger> | undefined;
    if (!alert.key.startsWith("news:") || trigger?.type !== "news" || trigger.decision !== "push") return false;
    const delivery = alert.decision === "send" ? deliveries.get(alert.id)?.delivery : undefined;
    if (delivery !== undefined && !("undelivered" in delivery)) return true;
    const quiet = alert.suppressed === "quiet" || (delivery !== undefined && "undelivered" in delivery && delivery.undelivered === QUIET_HOURS);
    if (!quiet) return false;
    if (caughtUp.went.has(alert.id)) return true;
    return !caughtUp.dropped.has(alert.id) && now - Date.parse(alert.t) <= CATCH_UP_MAX_AGE_MS;
  }

  /** The symbols' headlines since `since`, or each one's reason none could be read. */
  async function newsFor(symbols: readonly string[], since: string): Promise<Map<string, NewsAnswer>> {
    const all = (unavailable: string): Map<string, NewsAnswer> => new Map(symbols.map((s) => [s, { unavailable }] as const));
    if (symbols.length === 0) return new Map();
    const read = deps.news;
    if (read === undefined) return all("the face has no headline read");
    const r = await bounded("headline", () => read(symbols, since));
    return r.ok ? r.value : all(r.reason);
  }

  /** Each symbol's 8-K filings accepted in the last 24 h (one whose acceptance time is unknown kept, its filing date
   * being inside the lookback), or its own error when EDGAR could not read it (`deadline` among them); or why none
   * could be read at all: no SEC contact, or the read's failure or deadline. A symbol read cleanly with nothing fresh
   * is left out - the post says `none`. */
  async function filingsFor(symbols: string[]): Promise<WhyContext["filings"]> {
    if (edgar === undefined) return { unavailable: WHY_NO_SEC };
    const out = new Map<string, Filing[] | { unavailable: string }>();
    if (symbols.length === 0) return out;
    const now = clock.now();
    const r = await bounded("EDGAR", (signal) => edgar.recentFilings(symbols, WHY_FORMS, daysBefore(etDate(new Date(now)), 1), { stopAfterMs: WHY_READ_MS, signal }));
    if (!r.ok) return { unavailable: r.reason };
    const fresh = r.value.filings.filter((f) => {
      if (f.accepted === null) return true;
      const t = Date.parse(f.accepted);
      return Number.isFinite(t) && now - t <= WHY_FILINGS_MS;
    });
    for (const f of fresh) {
      const had = out.get(f.symbol);
      out.set(f.symbol, [...(Array.isArray(had) ? had : []), f]);
    }
    for (const e of r.value.errors) out.set(e.symbol, { unavailable: `EDGAR could not read it: ${e.error}` });
    return out;
  }

  /** The batch step: the held alerts, once due, delivered as one line - or dropped under OFF or MUTE. A send that fails
   * in transport is held to be tried again, with no record (A SEND THAT FAILED). */
  function batchStep(at: number): void {
    if (!batchDue(day, at)) return;
    const ids = takeBatch(day);
    onSendChain(async () => {
      if (stopped) return;
      const flags = await flagsAt(at);
      const date = etDate(new Date(at));
      const base = { t: iso(at), kind: "batch" as const, id: batchId(), date, alerts: ids };
      let rec: AlertBatch;
      if (flags.off) rec = { ...base, dropped: "off" };
      else if (flags.muted) rec = { ...base, dropped: "muted" };
      else {
        const byId = new Map(records.flatMap((r) => (r.kind === "alert" ? [[r.id, r] as const] : [])));
        const held = ids.flatMap((id) => { const r = byId.get(id); return r === undefined ? [] : [r]; });
        let delivery: DeliverResult;
        let text = "";
        let built = false;
        try {
          text = batchText(held, at);
          built = held.length > 0;
          delivery = held.length === 0 ? { undelivered: "the held alerts are not in memory" } : await deps.deliver(text, kindOfHits(held));
        } catch (err) {
          delivery = { undelivered: `send failed: ${errText(err)}` };
        }
        const failure = built ? transportFailureOf(delivery) : undefined;
        if (failure !== undefined && "undelivered" in delivery) {
          holdUnsent(base.id, { kind: "batch", rec: base, held }, delivery, failure);
          return;
        }
        if (!("undelivered" in delivery)) noteBatch(base.id, held, text);
        rec = { ...base, delivery };
      }
      records.push(rec);
      alerts.append(rec);
    });
  }

  /** A batch the phone got, noted in the conversation. */
  function noteBatch(id: string, held: readonly AlertHit[], text: string): void {
    noteLine({ kind: "alert", alert: id, symbol: [...new Set(held.map((h) => h.symbol))].join(","), label: "batch", text });
  }

  /* ---------- the sends that failed (A SEND THAT FAILED) ---------- */

  /** Hold `owed` - its send failed in transport, `failure` - to be tried again, when {@link scheduleOwed} says. */
  function holdUnsent(id: string, owed: Owed, failure: { undelivered: string }, cls: TransportFailure): void {
    const u: Unsent = { ...owed, reason: failure.undelivered, next: 0, unanswered: 0 };
    scheduleOwed(u, cls, failure.undelivered);
    unsent.set(id, u);
  }

  /** When `u` is tried next after a failure of class `cls`: {@link ALERT_RETRY_MS} after one that never reached the
   * account; after one it did not answer - which it may have sent - {@link ALERT_UNANSWERED_BACKOFF_MS}, then twice
   * that, and after the {@link ALERT_UNANSWERED_TRIES}th such try again never: the send waits out its window. Every
   * other waiting send waits as long, at least - the next class's first wait - so a dead or hung account is asked once
   * a round, not once a send. */
  function scheduleOwed(u: Unsent, cls: TransportFailure, reason: string): void {
    const now = clock.now();
    u.reason = reason;
    if (cls === "unreached") u.next = now + ALERT_RETRY_MS;
    else {
      u.unanswered += 1;
      u.next = u.unanswered > ALERT_UNANSWERED_TRIES ? Number.POSITIVE_INFINITY : now + ALERT_UNANSWERED_BACKOFF_MS * 2 ** (u.unanswered - 1);
    }
    quietUntil = Math.max(quietUntil, now + (cls === "unreached" ? ALERT_RETRY_MS : ALERT_UNANSWERED_BACKOFF_MS));
  }

  /** When a waiting send's window began, and how long it is: an alert's decision and a batch's own time,
   * src/watch-eval.ts `ALERT_REPLAY_MS`; a lost line's giving up, `LOST_LINE_MS`; a cut reason's, `CUT_LINE_MS`. */
  const windowOf = (u: Unsent): { from: number; ms: number } => {
    switch (u.kind) {
      case "alert": return { from: Date.parse(u.hit.t), ms: ALERT_REPLAY_MS };
      case "batch": return { from: Date.parse(u.rec.t), ms: ALERT_REPLAY_MS };
      case "lost": return { from: u.since, ms: LOST_LINE_MS };
      case "cut": return { from: u.cut.at, ms: CUT_LINE_MS };
    }
  };
  /** Whether a waiting send has outlived its window at `at` - one whose time cannot be read has. */
  const expiredAt = (u: Unsent, at: number): boolean => {
    const w = windowOf(u);
    return !(at - w.from < w.ms);
  };

  /** A `delivered` record with no latency for alert `id` - a late send, a lost one - in memory and in the ledger, and
   * handed to the news step, which keeps a news alert's with its alert (for the catch-up and an update's reply). */
  function recordLate(id: string, delivery: DeliverResult, more: Pick<AlertDelivered, "replayed" | "retried" | "lost">): void {
    const d: AlertDelivered = { t: iso(clock.now()), kind: "delivered", id, delivery, latency: { tradeMs: null, receivedMs: null }, ...more };
    records.push(d);
    deliveries.set(id, d);
    alerts.append(d);
    try {
      newsStep?.delivered(d);
    } catch (err) {
      fail("news delivered", err);
    }
  }

  /** A batch record, in memory and in the ledger. */
  function recordBatch(rec: AlertBatch): void {
    records.push(rec);
    alerts.append(rec);
  }

  /** The line of a reason a restart cut; with an alert whose time cannot be read, one naming none. */
  function cutText(c: CutReason, now: number): string {
    const why = c.alerts.some(whyOf);
    try {
      return cutReasonLine(c.alerts, why, now);
    } catch {
      return cutReasonLine([], why, now);
    }
  }

  /** The `annotated` record of outcome `restart` that closes a cut reason (THE CUT REASONS): its line's ids, the line. */
  function recordCut(c: CutReason, sent: string[], text: string): void {
    const rec: AnnotatedRecord = { t: iso(clock.now()), kind: "annotated", pass: c.pass, sessionId: c.sessionId, outcome: "restart", sent, text };
    records.push(rec);
    alerts.append(rec);
  }

  /** One try of a waiting send, late: answered other than in transport, it leaves the list and is recorded as its kind
   * is - an alert `replayed` with `retried` its last failure, a batch with its delivery, a cut reason closed with its
   * line's ids, a lost line done; failed in transport, it stays, rescheduled ({@link scheduleOwed}). A text that cannot
   * be built is final. Whether it failed in transport. */
  async function tryOwed(id: string, u: Unsent): Promise<boolean> {
    let text: string | undefined;
    let result: DeliverResult;
    try {
      const now = clock.now();
      switch (u.kind) {
        case "alert": text = lateAlertText(u.hit, now, u.cause); break;
        case "batch": text = batchText(u.held, now); break;
        case "lost": text = lostAlertsLine(u.hits, now, u.cause); break;
        case "cut": text = cutText(u.cut, now); break;
      }
      const opts: DeliverOpts = u.kind === "alert" ? kindOfHits([u.hit]) : u.kind === "batch" ? kindOfHits(u.held)
        : { ...(u.kind === "lost" ? ALERT : kindOfHits(u.cut.alerts)), what: "line" };
      const replyTo = u.kind === "cut" ? u.cut.replyTo : undefined;
      result = await deps.deliver(text, replyTo === undefined ? opts : { ...opts, replyTo });
    } catch (err) {
      result = { undelivered: `send failed: ${errText(err)}` };
    }
    const cls = text === undefined ? undefined : transportFailureOf(result);
    if (cls !== undefined && "undelivered" in result) {
      scheduleOwed(u, cls, result.undelivered);
      unsent.set(id, u);
      return true;
    }
    unsent.delete(id);
    switch (u.kind) {
      case "alert": recordLate(id, result, { replayed: true, retried: u.reason }); break;
      case "batch":
        if (!("undelivered" in result)) noteBatch(id, u.held, text ?? "");
        recordBatch({ ...u.rec, delivery: result });
        break;
      case "cut": recordCut(u.cut, "sent" in result ? result.sent : [], text ?? cutText(u.cut, clock.now())); break;
      case "lost": break;
    }
    return false;
  }

  /** A line owed the phone, tried now - or, while the account is quiet ({@link scheduleOwed}), held for a round. */
  async function owe(id: string, u: Unsent): Promise<void> {
    if (clock.now() < quietUntil) unsent.set(id, u);
    else await tryOwed(id, u);
  }

  /** Owe the line naming `hits`, lost for `cause`: tried at the next round, and after it as any waiting send is. */
  function oweLostLine(hits: AlertHit[], cause: LateCause): void {
    unsent.set(`lost:${hits[0].id}`, { kind: "lost", hits, cause, since: clock.now(), reason: "", next: 0, unanswered: 0 });
  }

  /** A waiting send as a log line names it. */
  const owedName = (id: string, u: Unsent): string => {
    switch (u.kind) {
      case "alert": return `the alert ${id} (${u.hit.symbol} ${u.hit.label})`;
      case "batch": return `the batch ${id}`;
      case "lost": return `the line naming ${u.hits.length} lost ${u.hits.length === 1 ? "alert" : "alerts"}`;
      case "cut": return `the line of the reason a restart cut for ${u.cut.pass}`;
    }
  };

  /** A waiting alert's place in the hour's cap given back: it was counted when it was decided `send`, and it will never
   * be sent - lost, or recorded muted by a round. */
  function givePlaceBack(hit: AlertHit): void {
    const i = day.sends.indexOf(Date.parse(hit.t));
    if (i >= 0) day.sends.splice(i, 1);
  }

  /** The retry step: a round on the send chain, never two queued, once a waiting send is due - its next try's time and
   * the account's quiet passed ({@link scheduleOwed}), or past its window. */
  function retryStep(at: number): void {
    if (unsent.size === 0 || retryQueued) return;
    if (![...unsent.values()].some((u) => (at >= u.next && at >= quietUntil) || expiredAt(u, at))) return;
    retryQueued = true;
    onSendChain(async () => {
      try {
        await retryRound();
      } finally {
        retryQueued = false;
      }
    });
  }

  /** One round over the waiting sends, in the order they failed. With an alert or a batch among them OFF and MUTE are
   * read once: muted, each waiting alert is recorded `{ undelivered: "muted" }` and given back its place in the hour's
   * cap ({@link givePlaceBack}), and each batch dropped `muted` (`off`
   * under OFF; an alert under OFF is held by `deliver`'s pause), none sent. Then each past its window taken out; each
   * other due tried once, late ({@link tryOwed}), until one fails in transport again - which leaves the rest for a later
   * round; then the ones taken out given up: the alerts recorded `lost` with their last reasons, given back their
   * places in the hour's cap, and owed one line a cause ({@link oweLostLine}); a batch recorded with its last reason; a
   * cut reason closed with no line; a lost line dropped, with one line in the log. Once dispose has begun nothing more
   * is tried or recorded: what still waits has no record, for the next face's first read. */
  async function retryRound(): Promise<void> {
    if (stopped) return;
    if ([...unsent.values()].some((u) => u.kind === "alert" || u.kind === "batch")) {
      const flags = await flagsAt(clock.now());
      if (stopped) return;
      if (flags.muted || flags.off) {
        for (const [id, u] of unsent) {
          if (u.kind === "alert" && flags.muted) {
            unsent.delete(id);
            recordLate(id, { undelivered: "muted" }, {});
            givePlaceBack(u.hit);
          } else if (u.kind === "batch") {
            unsent.delete(id);
            recordBatch({ ...u.rec, dropped: flags.off ? "off" : "muted" });
          }
        }
      }
    }
    const start = clock.now();
    const expired: [string, Unsent][] = [];
    for (const [id, u] of unsent) {
      if (!expiredAt(u, start)) continue;
      unsent.delete(id);
      expired.push([id, u]);
    }
    for (const [id, u] of unsent) {
      if (stopped) return;
      if (clock.now() < quietUntil) break;
      if (clock.now() < u.next) continue;
      if (await tryOwed(id, u)) break;
    }
    if (stopped) return;
    const lost: Record<LateCause, AlertHit[]> = { restart: [], send: [] };
    for (const [id, u] of expired) {
      switch (u.kind) {
        case "alert": {
          recordLate(id, { undelivered: u.reason }, { lost: true });
          /* never sent: as the rebuild leaves a lost one out */
          givePlaceBack(u.hit);
          lost[u.cause].push(u.hit);
          break;
        }
        case "batch": recordBatch({ ...u.rec, delivery: { undelivered: u.reason } }); break;
        case "cut": recordCut(u.cut, [], cutText(u.cut, clock.now())); break;
        case "lost":
          log(`${BIN}: desk: watch: the line naming ${u.hits.length} lost ${u.hits.length === 1 ? "alert" : "alerts"} could not be sent in ${LOST_LINE_MS / 60_000} minutes (${u.reason}); it is dropped`);
          break;
      }
    }
    for (const cause of ["restart", "send"] as const) if (lost[cause].length > 0) oweLostLine(lost[cause], cause);
  }

  /* ---------- the filings ---------- */

  /** The filings step: its state, and a poll when due. */
  function filingsStep(at: number, usAnswer: DayAnswer | undefined): Promise<void> | void {
    const filingRules = book.rules.filter((r) => r.kind === "filing");
    const { polled, overCap, aShares } = filingSymbols(book.rules, { holdings: book.holdings, levels: book.levels });
    filings.symbols = polled.length;
    filings.aShares = aShares;
    filings.seeded = polled.filter((s) => baseline.seeded.has(s)).length;
    const today = etDate(new Date(at));
    if (filingRules.length === 0 || polled.length === 0) {
      filings.state = "off";
      return;
    }
    if (edgar === undefined) {
      filings.state = "no-contact";
      sayOnce(`noContact:${today}`, WATCH_LINES.filingsNoContact(), { at });
      return;
    }
    if (filingsRefusedOn === today) {
      filings.state = "refused-today";
      return;
    }
    filings.state = "polling";
    if (overCap.length > 0) sayOnce(`filingsOverCap:${today}:${overCap.join(",")}`, WATCH_LINES.filingsOverCap(overCap), { at });
    return (async () => {
      const answer = usAnswer ?? await deps.calendars.us.today(at).catch((err: unknown): DayAnswer => ({ ok: false, date: today, error: errText(err) }));
      if (!filingsRead || filingsInflight || !pollDue(at, filingsLastStart, answer)) return;
      filingsInflight = true;
      filingsLastStart = at;
      filings.lastPollAt = iso(at);
      const forms = [...new Set(filingRules.flatMap((r) => (r.kind === "filing" ? r.forms : [])))];
      const names = { holdings: book.holdings.map((h) => h.symbol), levels: book.levels.map((l) => l.symbol) };
      track((async () => {
        try {
          await filingsPass(polled, filingRules, names, forms, answer, at);
        } catch (err) {
          fail("filings pass", err);
        } finally {
          filingsInflight = false;
          filingsAbort = undefined;
        }
      })());
    })();
  }

  /** One filings poll: the result seeded or judged, each fresh filing one record and one hit per rule it matches. */
  async function filingsPass(polled: string[], rules: Rule[], names: { holdings: string[]; levels: string[] }, forms: string[], answer: DayAnswer, at: number): Promise<void> {
    if (edgar === undefined) return;
    const abort = new AbortController();
    filingsAbort = abort;
    const cut = clock.setTimeout(() => { abort.abort(new Error(`the filings poll ran past ${FILINGS_ABORT_MS / 1000} s`)); }, FILINGS_ABORT_MS);
    let result: EdgarResult;
    try {
      result = await edgar.recentFilings(polled, forms, daysBefore(etDate(new Date(at)), FILINGS_LOOKBACK_DAYS), { stopAfterMs: FILINGS_STOP_AFTER_MS, signal: abort.signal });
    } finally {
      clock.clearTimeout(cut);
    }
    if (stopped) return;
    const refused = allRefused(result, polled);
    if (refused !== undefined) {
      const today = etDate(new Date(at));
      filingsRefusedOn = today;
      filings.state = "refused-today";
      filings.lastError = refused;
      sayOnce(`filingsRefused:${today}`, WATCH_LINES.filingsRefused(refused), { at });
      return;
    }
    const firstError = result.errors[0];
    if (firstError === undefined) delete filings.lastError;
    else filings.lastError = `${firstError.symbol}: ${firstError.error}`;
    const { seed, fresh } = diffFilings(baseline, result, polled);
    for (const s of seed) {
      const rec: FilingRecord = { t: iso(at), kind: "seeded", symbol: s.symbol, accessions: s.accessions };
      filingsLedger.append(rec);
      baseline.seeded.add(s.symbol);
      for (const a of s.accessions) baseline.seen.add(seenKey(s.symbol, a));
    }
    const pending: Pending[] = [];
    const date = etDate(new Date(at));
    for (const f of fresh) {
      const rec: FilingRecord = { t: iso(at), kind: "seen", symbol: f.symbol, accession: f.accession, form: f.form, filingDate: f.filingDate, accepted: f.accepted, items: f.items, url: f.url };
      filingsLedger.append(rec);
      baseline.seen.add(seenKey(f.symbol, f.accession));
      for (const rule of rules) {
        if (rule.kind !== "filing" || !(rule.forms as readonly string[]).includes(f.form) || !resolveSymbols(rule.symbols, names).includes(f.symbol)) continue;
        const key = `filing:${rule.id}:${f.symbol}`;
        let pre: Pending["pre"];
        if (!inFilingWindow(f.accepted, answer, at)) pre = "window";
        else {
          const kd = day.keys.get(key);
          if (kd !== undefined && kd.ref === date && kd.lastHitAt !== undefined && at - kd.lastHitAt < rule.cooldownMs) pre = "cooldown";
        }
        if (pre === undefined) {
          /* a filing that reaches the gate starts its rule's cooldown; one outside the window or inside the cooldown
           * does not (the T9 review's ruling), as filingCooldowns reads the ledger back */
          const kd = day.keys.get(key);
          day.keys.set(key, { ref: date, alerted: true, repeats: kd?.ref === date ? kd.repeats : 0, lastHitAt: at });
        }
        pending.push({
          pre,
          record: {
            t: iso(at), kind: "alert", pass: "", date, key, market: "us", symbol: f.symbol, label: f.form,
            trigger: { type: "filing", rule: rule.id, form: f.form, accession: f.accession, accepted: f.accepted, filingDate: f.filingDate, items: f.items, url: f.url },
            gap: false, quote: null, holding: holdingOf(f.symbol), plan: rule.plan ?? null, source: { file: rule.file, index: rule.index }, annotate: rule.annotate,
            ...(rule.urgent ? { urgent: true as const } : {}),
          },
        });
      }
    }
    if (pending.length === 0) return;
    const pass = passId();
    queueHits(pass, pending.map((p) => ({ ...p, record: { ...p.record, pass } })), at);
  }

  /* ---------- the news step ---------- */

  /** Whether the news step has something to watch, in a watch given the news reads: a news rule in `rules`, or a follow
   * (`followed`) - every follow is judged, with a news rule or without one (spec §5.3). */
  function watchesNews(rules: readonly Rule[], followed: boolean): boolean {
    return deps.newsRead !== undefined && (newsRuleOf(rules) !== null || followed);
  }

  /** The news rule the step runs: the book's, the follows joining it; with none, the rule follows imply while the watch
   * holds a follow; else none. */
  const newsRule = (): NewsRule | null => newsRuleOf(book.rules) ?? (followsHeld.length > 0 ? IMPLIED_NEWS_RULE : null);

  /** The follow store's read, in a watch given the news reads and the hook; none otherwise. */
  function followsHook(): (() => Promise<readonly FollowName[]>) | undefined {
    return deps.newsRead === undefined ? undefined : deps.newsHooks?.follows;
  }

  /** The store's read, one at a time: a read still in flight - a hung one too - is joined, never asked again. */
  function readStore(hook: () => Promise<readonly FollowName[]>): Promise<readonly FollowName[]> {
    if (followsRead === undefined) {
      const read = Promise.resolve().then(hook);
      followsRead = read;
      const done = (): void => { if (followsRead === read) followsRead = undefined; };
      read.then(done, done);
    }
    return followsRead;
  }

  /** Whether the store holds a follow, for {@link bookHasWatch}: its read through the cut, a rejection or the cut none -
   * saying nothing. */
  async function storeHoldsFollow(): Promise<boolean> {
    const hook = followsHook();
    if (hook === undefined) return false;
    const none: readonly FollowName[] = [];
    return (await seamCut(() => readStore(hook).catch(() => none), () => none)).length > 0;
  }

  /** The follows step (see THE FOLLOWS): the store asked when no ask is under way, its answer the follows held; nothing
   * waits for it but the step's first poll. A cut keeps the follows held and is one failure line; a load error keeps
   * them too and is one phone line an ET date, saying how many are held. */
  function followsStep(at: number): void {
    const hook = followsHook();
    if (hook === undefined || followsAsk !== undefined) return;
    const late = `${NEWS_SEAM_MS / 1000} s`;
    followsAsk = seamCut<{ follows: readonly FollowName[] } | { error: string } | { cut: true }>(
      () => readStore(hook).then((follows) => ({ follows }), (err: unknown) => ({ error: errText(err) })),
      () => ({ cut: true }),
    ).then((got) => {
      if (stopped) return;
      if ("follows" in got) {
        followsHeld = got.follows;
        followsState = "ok";
      } else if ("error" in got) {
        followsState = got.error;
        sayOnce(`followsUnreadable:${etDate(new Date(at))}`, followsUnreadableLine(got.error, followsHeld.length), { at });
      } else {
        followsState = `${FOLLOWS_FILE} did not answer in ${late}`;
        fail("follows", new Error(`it did not answer in ${late}`));
      }
    }).catch((err: unknown) => { fail("follows", err); }).finally(() => {
      followsAsk = undefined;
      followsSettled = true;
    });
  }

  /** The step's `accountSymbols` over the Account's holdings reader: none unless the news rule's symbols say `holdings`;
   * else the reader's US symbols, cut at {@link NEWS_SEAM_MS}, and the status's `holdings` its state - `ok`, the reason
   * beside the names it kept through a failed refresh, or why there are none (the rejection rethrown). */
  const accountSymbolsOf = (reader: Pick<AccountHoldings, "read" | "usSymbols">) => async (): Promise<readonly string[]> => {
    if (newsRule()?.symbols.holdings !== true) {
      holdingsState = undefined;
      return [];
    }
    try {
      const { symbols, why } = await seamCut(async () => {
        const symbols = await reader.usSymbols();
        const served = await reader.read();
        return { symbols, why: served.ok ? served.stale?.reason ?? "ok" : served.reason };
      }, () => { throw new Error(`the Account did not answer in ${NEWS_SEAM_MS / 1000} s`); });
      holdingsState = why;
      return symbols;
    } catch (err) {
      holdingsState = errText(err);
      throw err;
    }
  };

  /** `work()`'s answer, or `late()`'s - a throw of it a rejection - once {@link NEWS_SEAM_MS} pass on the watch's
   * clock. */
  function seamCut<T>(work: () => Promise<T>, late: () => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = clock.setTimeout(() => {
        try {
          resolve(late());
        } catch (err) {
          reject(err);
        }
      }, NEWS_SEAM_MS);
      Promise.resolve().then(work).then(
        (value) => { clock.clearTimeout(timer); resolve(value); },
        (err: unknown) => { clock.clearTimeout(timer); reject(err); },
      );
    });
  }

  /** The news budget's cap as last answered: the cap a late read's state carries. */
  let newsCap: number | undefined;

  /** The step's seams: the news rule and the book's names, the reads, the follows held, the Account's holdings, and the
   * watch's own (see THE NEWS STEP and THE FOLLOWS). */
  function newsStepDeps(read: NonNullable<WatchDeps["newsRead"]>): NewsStepDeps {
    const { judge, newsBudget, quiet, newsHooks: hooks } = deps;
    const late = `${NEWS_SEAM_MS / 1000} s`;
    return {
      home,
      clock,
      rule: newsRule,
      book: () => ({ holdings: book.holdings.map((h) => h.symbol), levels: book.levels.map((l) => l.symbol) }),
      bus: read.bus,
      names: read.names,
      ...(judge === undefined ? {} : { judge }),
      ...(newsBudget === undefined ? {} : {
        budget: () => seamCut(async () => {
          const state = await newsBudget();
          newsCap = state.newsTokens;
          return state;
        }, (): NewsBudgetState => ({ newsTokens: newsCap ?? NEWS_TOKENS_DEFAULT, used: 0, narrowed: false, spent: false, error: `the news budget did not answer in ${late}` })),
      }),
      ...(deps.quotes === undefined ? {} : { quotes: deps.quotes }),
      calendar: deps.calendars.us,
      ...(quiet === undefined ? {} : { quiet: () => seamCut(quiet, (): QuietRead => ({ ok: false, reason: `the Account did not answer in ${late}` })) }),
      flags: flagsAt,
      deliver: deps.deliver,
      note: noteLine,
      record: (r) => {
        records.push(r);
        if (r.kind === "delivered") deliveries.set(r.id, r);
        alerts.append(r);
      },
      onSendChain,
      /* the ET date's price and filing alerts on the symbols asked: a news alert is the step's own */
      dayAlerts: (symbols, at) => {
        const date = etDate(new Date(at));
        const asked = new Set(symbols);
        return records.filter((r): r is AlertHit => r.kind === "alert" && r.market === "us" && r.date === date && !r.key.startsWith("news:") && asked.has(r.symbol));
      },
      say: (key, text, at) => { sayOnce(key, text, { at }); },
      fail,
      /* the follows the watch holds: the store is the watch's to read, so the step never waits on it */
      ...(hooks?.follows === undefined ? {} : { follows: async () => followsHeld }),
      ...(hooks?.holdings === undefined ? {} : { accountSymbols: accountSymbolsOf(hooks.holdings) }),
      ...(hooks?.followPrice === undefined ? {} : { followPrice: hooks.followPrice }),
      ...(hooks?.briefWord === undefined ? {} : { briefWord: hooks.briefWord }),
      ...(hooks?.onPushed === undefined ? {} : { onPushed: hooks.onPushed }),
      ...(hooks?.rebuilt === undefined ? {} : { rebuilt: hooks.rebuilt }),
      /* a catch-up sent: a reply under it answers its text (see `catchUps`) */
      caughtUp: ({ sent, text }) => {
        for (const id of sent) {
          const messageId = messageIdOf(id);
          if (messageId !== undefined) catchUps.set(messageId, { text, at: clock.now() });
        }
      },
    };
  }

  /** The news step made once its module has loaded, in a watch given the news reads - awaited before the alert ledger's
   * first read, so that read is its one rebuild. A module that cannot load, or a step that cannot be made, is one line
   * and no step. */
  function newsStepLoaded(): Promise<void> {
    const read = deps.newsRead;
    if (read === undefined) return Promise.resolve();
    newsLoad ??= import("./news-step.ts").then((module) => {
      if (!stopped) newsStep = module.createNewsStep(newsStepDeps(read));
    }).catch((err: unknown) => { fail("news step", err); });
    return newsLoad;
  }

  /* ---------- the ledgers ---------- */

  /** The filing keys' cooldowns as the ledger leaves them: src/watch-eval.ts rebuildDay starts a key's cooldown at its
   * date's latest record not suppressed `cooldown`; for a filing key, a record suppressed `window` starts none either,
   * so its `lastHitAt` is its date's latest record that reached the gate, or none. Price keys are rebuildDay's. */
  function filingCooldowns(rebuilt: WatchDay, read: readonly WatchRecord[]): void {
    const latest = new Map<string, number>();
    for (const r of read) {
      if (r.kind !== "alert" || !r.key.startsWith("filing:")) continue;
      if (rebuilt.keys.get(r.key)?.ref !== (r.ref ?? r.date) || r.suppressed === "cooldown" || r.suppressed === "window") continue;
      const at = Date.parse(r.t);
      if (Number.isFinite(at) && at > (latest.get(r.key) ?? Number.NEGATIVE_INFINITY)) latest.set(r.key, at);
    }
    for (const [key, kd] of rebuilt.keys) {
      if (!key.startsWith("filing:")) continue;
      const at = latest.get(key);
      if (at === undefined) delete kd.lastHitAt;
      else kd.lastHitAt = at;
    }
  }

  /** The first read's orphans, on the send chain: each young one delivered late and recorded `replayed`, never
   * posted - or, failing in transport, held to be tried again (A SEND THAT FAILED); then the lost ones as one line -
   * owed when it fails in transport - and each recorded undelivered and `lost`. Once dispose has begun nothing more is
   * sent or recorded: what is left stays an orphan for the next first read. */
  function queueOrphans({ replay, lost }: { replay: AlertHit[]; lost: AlertHit[] }): void {
    if (replay.length === 0 && lost.length === 0) return;
    onSendChain(async () => {
      for (const hit of replay) {
        if (stopped) return;
        let result: DeliverResult;
        let text: string | undefined;
        try {
          text = lateAlertText(hit, clock.now());
          result = await deps.deliver(text, kindOfHits([hit]));
        } catch (err) {
          result = { undelivered: `send failed: ${errText(err)}` };
        }
        const failure = text === undefined ? undefined : transportFailureOf(result);
        if (failure !== undefined && "undelivered" in result) {
          holdUnsent(hit.id, { kind: "alert", hit, cause: "restart" }, result, failure);
          continue;
        }
        recordLate(hit.id, result, { replayed: true });
      }
      if (lost.length === 0 || stopped) return;
      await owe(`lost:${lost[0].id}`, { kind: "lost", hits: lost, cause: "restart", since: clock.now(), reason: "", next: 0, unanswered: 0 });
      if (stopped) return;
      for (const hit of lost) recordLate(hit.id, { undelivered: "lost to a restart" }, { lost: true });
    });
  }

  /** The first read's reasons a restart cut (THE CUT REASONS), on the send chain after the orphans: each younger than
   * src/watch-eval.ts `CUT_LINE_MS` one line under its first alert, as the lane's reply would have gone, then its
   * `annotated` record `restart` - the line's ids, the line - which closes it for every later read; a line that fails
   * in transport is held, with no record, and tried again until the hour is out, when the record goes alone ({@link
   * tryOwed}). An older one, the record alone. None once dispose has begun: the next first read finds it again. */
  function queueCuts(cuts: readonly CutReason[]): void {
    if (cuts.length === 0) return;
    onSendChain(async () => {
      for (const c of cuts) {
        if (stopped) return;
        if (c.line) await owe(`cut:${c.pass}`, { kind: "cut", cut: c, reason: "", next: 0, unanswered: 0 });
        else recordCut(c, [], cutText(c, clock.now()));
      }
    });
  }

  async function ledgersStep(at: number): Promise<void> {
    if (!alertsRead) {
      try {
        const { records: read } = await readRecords(home, ALERTS_FILE, isWatchRecord);
        /* the crossing state from the ledger's five days, so a long weekend keeps Friday's after-hours alert; the
         * orphans, the reply context and the records kept from its 48 hours */
        const own = records;
        const back = [...read.filter((r) => at - Date.parse(r.t) <= REBUILD_WINDOW_MS).map(withStringIds), ...own];
        const merged = [...read.filter((r) => at - Date.parse(r.t) <= MEMORY_MS).map(withStringIds), ...own];
        const orphans = findOrphans(merged, at);
        day = rebuildDay(back, at, new Set(orphans.lost.map((r) => r.id)));
        filingCooldowns(day, back);
        records = merged;
        for (const r of merged) if (r.kind === "delivered") deliveries.set(r.id, r);
        alertsRead = true;
        ledgerError = undefined;
        /* the news step's one rebuild, before its first tick: the ledger's records of its stories' 72 hours, not the
         * watch's 48, and the run's own - but the lost alerts, which were never sent (as rebuildDay leaves them out) */
        if (newsStep !== undefined) {
          try {
            const lost = new Set(orphans.lost.map((r) => r.id));
            const forNews = [...read.filter((r) => at - Date.parse(r.t) <= NEWS_STORY_WINDOW_MS).map(withStringIds), ...own];
            newsStep.rebuild(forNews.filter((r) => !(r.kind === "alert" && lost.has(r.id))), at);
          } catch (err) {
            fail("news rebuild", err);
          }
        }
        queueOrphans(orphans);
        queueCuts(findCutReasons(merged, at));
      } catch (err) {
        ledgerError = reasonOf(err);
        sayOnce(`ledger:${ledgerError}`, `the alert ledger ${join(dir, ALERTS_FILE)} cannot be read (${ledgerError}), so the watch sends nothing until it can`, { ever: true, at });
      }
    }
    if (!filingsRead) {
      try {
        baseline = baselineFrom((await readRecords(home, FILINGS_FILE, isFilingRecord)).records);
        filingsRead = true;
      } catch (err) {
        fail("filings ledger", err);
      }
    }
  }

  /* ---------- the tick ---------- */

  /** A new ET date: the dated line memories and the records older than {@link MEMORY_MS} let go. */
  function datesStep(at: number): void {
    const today = etDate(new Date(at));
    if (today === lastEt) return;
    lastEt = today;
    for (const [key, t] of saidOn) if (at - t > MEMORY_MS) saidOn.delete(key);
    for (const [id, n] of lessonsNotes) if (at - n.at > MEMORY_MS) lessonsNotes.delete(id);
    for (const [id, s] of lessonsSent) if (at - s.at > MEMORY_MS) lessonsSent.delete(id);
    for (const [id, c] of catchUps) if (at - c.at > MEMORY_MS) catchUps.delete(id);
    records = records.filter((r) => at - Date.parse(r.t) <= MEMORY_MS);
    for (const [id, d] of deliveries) if (at - Date.parse(d.t) > MEMORY_MS) deliveries.delete(id);
  }

  /** Both markets and the filings shown off: nothing is polled. */
  function marketsOff(): void {
    for (const m of MARKETS) {
      markets[m].state = "off";
      markets[m].watched = 0;
      markets[m].notWatched = [];
    }
    filings.state = "off";
  }

  /** The mute step: an expired mute lifted, and the status's mute read - idle or watching. */
  async function muteStep(at: number): Promise<void> {
    try {
      const m = await readMuteState(home, () => at);
      if (m.state !== undefined && m.expired) {
        await clearMute(home, "expiry", () => at);
        muted = undefined;
      } else {
        muted = m.state;
      }
    } catch (err) {
      fail("mute", err);
    }
  }

  async function runTick(): Promise<void> {
    if (stopped) return;
    const at = clock.now();
    let held = false;
    let leaseFailure: string | undefined;
    try {
      held = await leaseStep(at);
    } catch (err) {
      fail("lease", err);
      leaseFailure = reasonOf(err);
    }
    if (stopped) return;
    leaseError = leaseFailure;
    if (leaseFailure !== undefined) {
      state = "lease-failed";
      marketsOff();
      try {
        await leaseFailedLine(at, leaseFailure);
      } catch (err) {
        fail("lease line", err);
      }
      return;
    }
    if (!held) {
      if (holder !== undefined && holder.pid !== pid) {
        state = "held-elsewhere";
        /* the face that holds the lease now takes these as orphans at its ledger's first read: tried from here too,
         * they could go twice */
        for (const [id, u] of unsent) log(`${BIN}: desk: watch: another face holds the lease, so this one drops ${owedName(id, u)}, which waited to be sent again`);
        unsent.clear();
        try {
          await heldLine(at);
        } catch (err) {
          fail("held line", err);
        }
      }
      return;
    }
    datesStep(at);
    try {
      retryStep(at);
    } catch (err) {
      fail("retry", err);
    }
    try {
      await filesStep(at);
    } catch (err) {
      fail("files", err);
    }
    try {
      followsStep(at);
    } catch (err) {
      fail("follows", err);
    }
    await muteStep(at);
    const filingsAny = filingSymbols(book.rules, { holdings: book.holdings, levels: book.levels }).polled.length > 0;
    const newsAny = watchesNews(book.rules, followsHeld.length > 0);
    if (keys.length === 0 && !filingsAny && !newsAny) {
      state = "idle";
      marketsOff();
      return;
    }
    state = "watching";
    await newsStepLoaded();
    await ledgersStep(at);
    if (!alertsRead) return;
    let usAnswer: DayAnswer | undefined;
    for (const m of MARKETS) {
      try {
        const answer = await marketStep(m, at);
        if (m === "us") usAnswer = answer;
      } catch (err) {
        fail(`${m} market`, err);
      }
    }
    try {
      batchStep(at);
    } catch (err) {
      fail("batch", err);
    }
    try {
      await filingsStep(at, usAnswer);
    } catch (err) {
      fail("filings", err);
    }
    if (!newsAny) return;
    /* the store's first answer, or its cut, before the step's first poll: a poll handed no follow for want of a read
     * would make every follow new at the next, and what came in while the face was down would be seeded, not judged */
    if (followsHook() !== undefined && !followsSettled) return;
    try {
      newsStep?.tick(at);
    } catch (err) {
      fail("news", err);
    }
  }

  /** One tick, after any under way. */
  const tick = (): Promise<void> => {
    const run = tickChain.then(runTick).catch((err: unknown) => { fail("tick", err); });
    tickChain = run;
    ticking = run;
    void run.finally(() => { if (ticking === run) ticking = undefined; });
    return run;
  };
  /** The timer's tick: the next armed first, and none started while one is under way. */
  const onTimer = (): Promise<void> | undefined => {
    if (stopped) return undefined;
    timer = clock.setTimeout(onTimer, tickMs);
    return ticking ?? tick();
  };
  timer = clock.setTimeout(onTimer, 0);

  /* ---------- the status ---------- */

  /** A market's alerts today, its price and filing alerts alone: a news alert (key `news:<story>`) is the news step's,
   * and `quiet`, which it alone is held for, is no market's count. */
  function todayOf(m: Market, at: number): MarketWatchStatus["today"] {
    const date = marketDate(m, at);
    const today = emptyToday();
    for (const r of records) {
      if (r.kind !== "alert" || r.market !== m || r.date !== date || r.key.startsWith("news:")) continue;
      if (r.decision === "send") today.sent += 1;
      else if (r.suppressed !== undefined && r.suppressed !== "quiet") today.suppressed[r.suppressed] += 1;
    }
    if (repeats[m].date === date) today.repeats = repeats[m].n;
    return today;
  }

  /** The levels within {@link NEAR_PCT} of their symbol's price in `prices`, nearest first, at most {@link NEAR_MAX}. */
  function nearOf(prices: Map<string, WatchQuote>, at: number): NearView[] {
    const near: NearView[] = [];
    for (const l of book.levels) {
      const q = prices.get(`${l.market}:${l.symbol}`);
      if (q === undefined || q.price === null || !(q.price > 0)) continue;
      const d = levelDistancePct(l, q.price);
      if (Math.abs(d) > NEAR_PCT) continue;
      const snap = snapOf(q);
      near.push({
        market: l.market, symbol: l.symbol, kind: l.kind, level: levelText(l), when: l.when, last: q.price, at: snap === null ? "" : priceStamp(snap, at),
        distancePct: round2(d), plan: l.plan, file: l.file,
      });
    }
    return near.sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct)).slice(0, NEAR_MAX);
  }

  function marksOf(): WatchMark[] {
    const marks: WatchMark[] = book.levels.map((l) => {
      const q = lastQuotes.get(`${l.market}:${l.symbol}`);
      const d = q?.price !== null && q?.price !== undefined && q.price > 0 ? round2(levelDistancePct(l, q.price)) : null;
      return { market: l.market, symbol: l.symbol, kind: l.kind, level: levelText(l), when: l.when, plan: l.plan, file: l.file, distancePct: d };
    });
    const rank = (m: WatchMark): number => (m.distancePct === null ? Number.POSITIVE_INFINITY : Math.abs(m.distancePct));
    return marks.sort((a, b) => rank(a) - rank(b)).slice(0, MARKS_MAX);
  }

  function recentOf(): AlertSummary[] {
    const out: AlertSummary[] = [];
    for (let i = records.length - 1; i >= 0 && out.length < RECENT_MAX; i--) {
      const r = records[i];
      if (r.kind !== "alert") continue;
      const d = deliveries.get(r.id);
      const outcome: AlertSummary["outcome"] = r.decision === "suppressed" ? "suppressed"
        : d === undefined ? "pending"
          : "undelivered" in d.delivery ? "undelivered"
            : "sent" in d.delivery ? "sent" : "queued";
      out.push({
        id: r.id, t: r.t, market: r.market, symbol: r.symbol, label: r.label, gap: r.gap, price: r.quote?.price ?? null, feed: r.quote?.feed ?? null, outcome,
        ...(r.suppressed === undefined ? {} : { suppressed: r.suppressed }),
        latencyMs: d?.latency.tradeMs ?? null,
        ...(d?.latency.receivedMs === null || d?.latency.receivedMs === undefined ? {} : { receivedMs: d.latency.receivedMs }),
      });
    }
    return out;
  }

  function status(): WatchStatus {
    const at = clock.now();
    const marketsNow = {} as Record<Market, MarketWatchStatus>;
    for (const m of MARKETS) marketsNow[m] = { ...structuredClone(markets[m]), today: todayOf(m, at) };
    return {
      state,
      markets: marketsNow,
      ...(holder === undefined ? {} : { holder: { ...holder } }),
      ...(leaseError === undefined ? {} : { leaseError }),
      ...(muted === undefined ? {} : { muted: { ...muted } }),
      files: fileStatuses().map((f) => structuredClone(f)),
      near: nearOf(lastQuotes, at),
      marks: marksOf(),
      pending: day.pending.length,
      recent: recentOf(),
      filings: { ...filings },
      rules: rulesStatus(book.rules),
      levels: book.levels.length,
      ...(ledgerError === undefined ? {} : { ledgerError }),
    };
  }

  /* ---------- the desk state ---------- */

  /** `work`, or why not within {@link STATE_QUOTES_TIMEOUT_MS} on the clock. */
  function within<T>(work: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
    return new Promise((done) => {
      const t = clock.setTimeout(() => { done({ ok: false, reason: `it did not answer in ${STATE_QUOTES_TIMEOUT_MS / 1000} s` }); }, STATE_QUOTES_TIMEOUT_MS);
      work.then(
        (value) => { clock.clearTimeout(t); done({ ok: true, value }); },
        (err: unknown) => { clock.clearTimeout(t); done({ ok: false, reason: err instanceof HttpError && err.status === 429 ? "busy" : errText(err) }); },
      );
    });
  }

  async function stateText(): Promise<string | undefined> {
    if (state !== "watching") return undefined;
    const at = clock.now();
    const prices = new Map<string, WatchQuote>();
    const missing: Partial<Record<Market, string>> = {};
    await Promise.all(MARKETS.map(async (m) => {
      /* the holdings first, then the levels in file order, as the watch ranks them; the snapshot asks at most the
       * market's watch cap, a symbol past it takes its last polled price, and those with none are counted */
      const symbols = [...new Set([...book.holdings.filter((h) => h.market === m).map((h) => h.symbol), ...book.levels.filter((l) => l.market === m).map((l) => l.symbol)])];
      if (symbols.length === 0) return;
      const max = m === "us" ? WATCH_US_MAX : WATCH_CN_MAX;
      const asked = symbols.slice(0, max);
      const past = symbols.slice(max);
      const source = deps.quotes;
      const name = m === "us" ? "US" : "A-share";
      const reasons: string[] = [];
      if (source === undefined || source.unavailable !== undefined) {
        reasons.push(`${name} unavailable: ${source?.unavailable ?? "no quote source"}`);
      } else {
        const got = await within(source.snapshot(asked.map((symbol) => ({ id: idOf(m, symbol), market: m, symbol }))));
        if (!got.ok) reasons.push(`${name} unavailable: ${got.reason}`);
        else for (const q of got.value.quotes) if (q.market === m && q.quote_status !== "unavailable" && q.price !== null) prices.set(`${m}:${q.symbol}`, watchQuoteOf(q));
      }
      let unpricedPast = 0;
      for (const symbol of past) {
        const last = lastQuotes.get(`${m}:${symbol}`);
        if (last === undefined) unpricedPast += 1;
        else prices.set(`${m}:${symbol}`, last);
      }
      if (unpricedPast > 0) reasons.push(`${unpricedPast} ${name} ${unpricedPast === 1 ? "symbol" : "symbols"} past the cap of ${max} not priced`);
      if (reasons.length > 0) missing[m] = reasons.join("; ");
    }));
    const sent = MARKETS.reduce((n, m) => n + todayOf(m, at).sent, 0);
    const suppressed = MARKETS.reduce((n, m) => n + Object.values(todayOf(m, at).suppressed).reduce((a, b) => a + b, 0), 0);
    const view: DeskStateView = {
      holdings: book.holdings.map((h) => {
        const q = prices.get(`${h.market}:${h.symbol}`);
        const snap = q === undefined ? null : snapOf(q);
        return { market: h.market, symbol: h.symbol, qty: h.qty, avgCost: h.avgCost, last: q?.price ?? null, at: snap === null ? null : priceStamp(snap, at), chgPct: q?.changePct ?? null };
      }),
      near: nearOf(prices, at),
      alerts: { sent, suppressed },
      ...(muted === undefined ? {} : { muted: muted.until === undefined ? "with no end" : `until ${deskTime(new Date(muted.until), new Date(at))}` }),
      ...(Object.keys(missing).length === 0 ? {} : { prices: MARKETS.flatMap((m) => missing[m] ?? []).join("; ") }),
    };
    return stateBody(view);
  }

  /* ---------- a reply's context (spec §16 H1b) ---------- */

  /** What a phone reply to `messageId` (`<network>:<id>`) answers: see {@link WatchHandle.contextFor}. Newest record
   * first, so a message id Telegram numbered afresh finds the latest send. */
  function contextFor(messageId: string): string | undefined {
    try {
      return contextOf(messageId);
    } catch (err) {
      fail("context", err);
      return undefined;
    }
  }

  /** {@link contextFor}'s work. A record the ledger kept in a shape `alertText` cannot read - the rebuild checks only
   * the fields it reads - is skipped, as if the watch had not sent it; the next record that sent the message is tried. */
  function contextOf(messageId: string): string | undefined {
    const at = clock.now();
    const live = records.filter((r) => at - Date.parse(r.t) <= MEMORY_MS).reverse();
    const sentIt = (sent: unknown): boolean => Array.isArray(sent) && sent.some((id) => messageIdOf(id) === messageId);
    const hitOf = (id: string): AlertHit | undefined => live.find((r): r is AlertHit => r.kind === "alert" && r.id === id);
    const annotatedOf = (pass: string): AnnotatedRecord | undefined => live.find((r): r is AnnotatedRecord => r.kind === "annotated" && r.pass === pass);
    const noteOf = (a: AnnotatedRecord | undefined): string[] => (a === undefined || a.text === "" ? [] : [`annotation:\n${a.text}`]);
    /** The alert's text as sent with no note; `undefined` for a hit in a shape it cannot be read from. */
    const textOf = (hit: AlertHit): string | undefined => {
      try {
        return alertText(hit, at, "none");
      } catch {
        return undefined;
      }
    };
    /** The lessons note made for alert `id`, while the watch keeps it. */
    const lessonsOf = (id: string): string[] => {
      const note = lessonsNotes.get(id);
      return note === undefined || at - note.at > MEMORY_MS ? [] : [`lessons:\n${note.text}`];
    };
    /** A news alert's story id, the note's first line (src/news-brief.ts `newsNoteLines`), so a reply carries it after a
     * restart has taken the note: none for any other alert. */
    const storyOf = (hit: AlertHit): string[] => (hit.key.startsWith("news:") ? [`news story: ${hit.key.slice("news:".length)}`] : []);
    let parts: string[] | undefined;
    const block = lessonsSent.get(messageId);
    if (block !== undefined && at - block.at <= MEMORY_MS) {
      /* a reply to a lessons block: its alert as sent, then the note */
      const hit = hitOf(block.alert);
      const text = hit === undefined ? undefined : textOf(hit);
      return cutAt([...(text === undefined ? [] : [text]), `lessons:\n${block.text}`].join("\n\n"), CONTEXT_MAX);
    }
    for (const r of live) {
      if (r.kind === "delivered" && typeof r.delivery === "object" && r.delivery !== null && sentIt((r.delivery as { sent?: unknown }).sent)) {
        const hit = hitOf(r.id);
        const text = hit === undefined ? undefined : textOf(hit);
        if (hit === undefined || text === undefined) continue;
        const post = live.find((p): p is AlertAnnotation => p.kind === "annotation" && Array.isArray(p.alerts) && p.alerts.includes(hit.id));
        /* with no post named it, its own pass's annotation when that pass has no post at all: one a restart cut before
         * it opened (THE CUT REASONS), an older record */
        const pass = post?.pass ?? (live.some((p) => p.kind === "annotation" && p.pass === hit.pass) ? undefined : hit.pass);
        parts = [text, ...storyOf(hit), ...noteOf(pass === undefined ? undefined : annotatedOf(pass)), ...lessonsOf(hit.id)];
        break;
      }
      if (r.kind === "annotated" && sentIt(r.sent)) {
        const post = live.find((p): p is AlertAnnotation => p.kind === "annotation" && p.pass === r.pass);
        /* a pass with no post of its own - one a restart cut before it opened, an older record - gives its sent
         * alerts, in order */
        const ids = Array.isArray(post?.alerts) ? post.alerts
          : live.flatMap((h) => (h.kind === "alert" && h.pass === r.pass && h.decision === "send" ? [h.id] : [])).reverse();
        const texts = ids.flatMap((id) => { const hit = hitOf(id); const text = hit === undefined ? undefined : textOf(hit); return hit === undefined || text === undefined ? [] : [text, ...storyOf(hit)]; });
        parts = [...texts, ...noteOf(r)];
        break;
      }
    }
    if (parts === undefined || parts.length === 0) {
      /* no alert record sent it: a catch-up of the news step's, this run, answers its text and its stories' ids */
      const caught = catchUps.get(messageId);
      return caught === undefined || at - caught.at > MEMORY_MS ? undefined : cutAt(caught.text, CONTEXT_MAX);
    }
    return cutAt(parts.join("\n\n"), CONTEXT_MAX);
  }

  /* ---------- a news brief's records (its runner, src/news-brief-lane.ts) ---------- */

  /** `r` as {@link WatchHandle.noteAnnotation} keeps it - its own fields alone - or why it is not kept: not a news brief's
   * `annotation` record ({@link isAlertRecord}, its time one that parses, marked `post: "news-brief"`, its `reason` and
   * `sessionId` text when given), or one naming no alert, or an alert that is no news alert the watch holds or that its
   * delivered record says was lost to a restart - so a price or filing alert's reply never reads a brief. */
  function briefAnnotationOf(r: unknown): AlertAnnotation | string {
    if (!isAlertRecord(r) || r.kind !== "annotation" || r.post !== "news-brief" || !Number.isFinite(Date.parse(r.t))
      || !(r.reason === undefined || typeof r.reason === "string") || !(r.sessionId === undefined || typeof r.sessionId === "string")) {
      return "a record that is no news brief's annotation";
    }
    const of = `the news brief's annotation of pass ${JSON.stringify(r.pass)}`;
    if (r.alerts.length === 0) return `${of} names no alert`;
    const lost = (id: string): boolean => {
      const delivery: unknown = deliveries.get(id)?.delivery;
      return typeof delivery === "object" && delivery !== null && (delivery as { undelivered?: unknown }).undelivered === "lost to a restart";
    };
    const held = (id: string): boolean => records.some((x) => x.kind === "alert" && x.id === id && x.key.startsWith("news:")) && !lost(id);
    const unknown = r.alerts.filter((id) => !held(id));
    if (unknown.length > 0) return `${of} names ${unknown.map((id) => JSON.stringify(id)).join(", ")}: no news alert the watch holds, or one lost to a restart`;
    return {
      t: r.t, kind: "annotation", pass: r.pass, alerts: [...r.alerts], result: r.result,
      ...(r.reason === undefined ? {} : { reason: r.reason }), ...(r.sessionId === undefined ? {} : { sessionId: r.sessionId }), post: "news-brief",
    };
  }

  /* ---------- the handle ---------- */

  return {
    tick,
    status,
    stateText,
    noteAnnotated(r) {
      records.push(r);
      alerts.append(r);
    },
    /* outside input to the ledger: kept and written through the watch's own append only as a news brief's, never thrown */
    noteAnnotation(r) {
      try {
        const rec = briefAnnotationOf(r);
        if (typeof rec === "string") {
          fail("news brief", `${rec}; not written`);
          return;
        }
        records.push(rec);
        alerts.append(rec);
      } catch (err) {
        fail("news brief", err);
      }
    },
    contextFor,
    /* the step's, with the store's state once it was read and the Account's once it was asked */
    newsStatus: () => {
      const s = newsStep?.status();
      if (s === undefined) return undefined;
      return { ...s, ...(holdingsState === undefined ? {} : { holdings: holdingsState }), ...(followsState === undefined ? {} : { follows: followsState }) };
    },
    dispose() {
      disposing ??= (async () => {
        /* the news step first: its reads and its judge's call aborted, and no job of its runs after this */
        newsStep?.dispose();
        stopped = true;
        clock.clearTimeout(timer);
        filingsAbort?.abort(new Error("the face is shutting down"));
        let wait: NodeJS.Timeout | undefined;
        const bound = new Promise<void>((done) => { wait = setTimeout(done, DISPOSE_WAIT_MS); wait.unref?.(); });
        const settled = (async () => {
          await tickChain;
          await Promise.all([...flights]);
          await newsStep?.settled();
          await sendChain;
          await postChain;
          await Promise.all([alerts.settled(), filingsLedger.settled(), events.settled()]);
        })();
        await Promise.race([settled, bound]);
        clearTimeout(wait);
        await releaseLease();
        state = "stopped";
      })();
      return disposing;
    },
  };
}
