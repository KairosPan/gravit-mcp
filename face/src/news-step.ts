// face/src/news-step.ts
/**
 * The news step (spec 2026-12-04-followed-company-news-design.md §5.5-§5.12; plan 2's decisions): the one module that
 * polls the Market's news bus, matches its items to the names the news rule follows, dedupes them, has the judge read
 * them, and sends one push a story. src/watch.ts drives it from its tick and lends it its own seams: the send chain, the
 * alert records, the phone lines (`say`, once a key) and the failure lines (`fail`, once a distinct failure).
 *
 * THE TICK. With no news rule nothing is read and the status says `rule: false`. Nothing is read either before the
 * watch hands the alert ledger's first read ({@link NewsStep.rebuild}): the cap, the updates and the catch-up rest on
 * it; the rebuild ends by handing `rebuilt` (plan 4: the news briefs' count of the day) the news alerts it keeps and
 * their delivered records - a copy, each alert the watch found lost left out - synchronously, never awaited, a hook
 * that throws or rejects one `fail` line and nothing more. Else a tick starts a poll when none is in flight and
 * {@link NEWS_POLL_MS} have passed since the last began; the cap's line when src/news-gate.ts `newsBatchDue`; and the
 * catch-up check, at most every {@link CATCH_UP_CHECK_MS} while some story waits for it (`heldForCatchUp`).
 *
 * THE FIRST POLL OF A RUN reads `news.jsonl` and `news.cursor`, keeps the records of the last 72 hours (and every one it
 * writes since, old ones dropped), and makes its `NewsDay` with `rebuildNewsDay` over the `news:` alerts `rebuild`
 * handed it - kept, with each alert and delivered record the step makes since, and each delivered record of a kept alert
 * the watch hands it after (`delivered`, its orphan replay's), for `heldForCatchUp` and an update's reply. The read
 * squares `news.jsonl` with those alerts, which a kill between the send job's appends to the two files leaves out of
 * step: each item a kept news alert names is held as seen for 48 hours from the alert, as a recorded id is, with no
 * record written for it, and the story a push alert names is written from its trigger when the file holds none; an
 * alert the watch found lost (its delivered record says `lost to a restart`: never sent) holds, writes or names
 * nothing, and counts for nothing - the cap's hour, a story's updates, the catch-up and an update's `上一条` read the
 * kept alerts without it, at every restart as at the first, whose rebuild left it out. A story record that no item
 * record and no kept alert names (its job cut before both) is left out of what the step keeps, the judge's stories
 * included, and the file is not rewritten. The catch-up's last try is the time of the newest `catch-up` record that
 * was one (it has a `delivery`; a dropped one tried nothing), so a restart adds no try and waits for none the run would
 * not have. The first poll of each ET date drops what the step keeps of earlier dates: the keys of the lines said, and
 * the stories' update counts. An unreadable `news.jsonl` is `NEWS_LINES.ledgerUnreadable`, said once in the run
 * (THE STEP'S OWN LINES, below); nothing is read from the bus or judged until it reads. No cursor, a torn one or one
 * that cannot be read starts the run seeding: it reads the bus from 0, records `seeded` each item that matches or
 * passes the prefilter and is no copy (a copy is still `dup`), and sends nothing. Seeding lasts while a source that is not `off` says `not read yet` - the
 * Market's readers start some seconds apart, and each says it until its first read ends: Nasdaq's after its first
 * symbol's read, a flash reader's after its first poll, failed or not - and in any case ends at the first answer
 * {@link NEWS_SEED_WAIT_MS} or more after the run's first: each answer meanwhile is seeded (its ids and title keys held,
 * the next read after it) and writes no cursor, so a restart seeds again; the answer that ends seeding is seeded too,
 * and the cursor is written after it. A bus whose sources have all read seeds its first answer and ends seeding at once.
 * So what the bus holds by then is seeded, and a first page that comes after - Nasdaq's later symbols, a reader whose
 * first poll failed, a source still unread at the bound - is read as any answer: its items of the last
 * {@link NEWS_STALE_MS} are judged and may be pushed.
 *
 * THE NAMES are `buildNewsNames` over the rule, the book, the follows and the Account's symbols (a hook that rejects is
 * none, and one line) and the Market's names - asked again (`names(busSymbols(…))`, never with an empty list) when the US
 * symbols or the ET date change, or {@link NEWS_NAMES_RETRY_MS} after a failed read, which keeps the last answer; the
 * status's `namesError` says why the last read failed, until a read answers or there is no US symbol to ask about. In
 * the status a follow's row carries its id, a follow of an unlisted company or of a person never warns of no Chinese
 * name (it has no listing to name), each name's `last` is src/news-ledger.ts `lastSentByAbout` over the stories kept,
 * and `marketLast` is the last market-wide story sent.
 *
 * SEEDING A NEW FOLLOW (spec §5.3b "When it counts"; plan 3's decision 9): what the bus already holds about a name newly
 * followed is recorded `seeded`, never judged. The step keeps the follow keys of the last answer read with the follows,
 * the run's seeding answers included; the run's first such answer takes them as they are. At any later answer a follow
 * key not among them, nor a key the poll before judged as the rule's, the book's or the Account's (a US follow of a
 * ticker the rule names was judged all along), is new and makes a seed read: the bus read once from 0, the answer split
 * at the read position - at or below it, an item is read again only when it matches a new key, through the item checks
 * below, so it is `dup` or `seeded`; above it, as in any answer (while the run seeds, its own seeding seeds it). A seed
 * answer of another epoch (a Market restart) has no position: an item is seeded when every name it matches is a new
 * key; one that names an old name too is read as after any restart. At its seed answer a new key keeps the sources
 * that are not `off` and have not read - the Market hands a source's first page in the answer where it stops saying
 * `not read yet` - and is new no more: until each has read (that answer included), {@link NEWS_SEED_WAIT_MS} at most,
 * an item of one of them is seeded when every name it matches is a key that kept its source; every other item is read
 * as any. A seed read that fails records nothing and is one failure line (`news seed`): the poll reads on after its
 * position as any poll does, and the key stays new for the next. A poll whose follows read rejected keeps the keys
 * known as they were, so a torn read never makes every follow new; a follow left out of an answer's names leaves them,
 * so one followed again is seeded again. What the step keeps here is at most the follows'.
 *
 * THE POLL asks the bus after the last answer's `next` (the cursor's at a run's first poll), and again after 0 when the
 * answer is of another epoch (a Market restart); a seed read asks once, after 0. The status's `bus` is `not read yet`
 * until a read answers or fails; one that cannot be read leaves it its reason; after {@link NEWS_BUS_DOWN_MS} of
 * failures the phone hears `NEWS_LINES.busDown` once an ET date. An answer in which a keyed source (Benzinga, Finnhub)
 * says `refused` puts `NEWS_LINES.keyRefused` on the phone once an ET date a source (one that answers again and is
 * refused again that date says nothing more): of the source's reason, outside text, only an HTTP status is read, as a
 * number; `off` (no key set), `unavailable` and a keyless source say nothing. The Market's hold lapses at 00:00 ET and
 * its reader is refused again within a minute, inside most quiet windows, so the line is said by the first poll after
 * the window (THE STEP'S OWN LINES, below). Each item, in `seq` order, against the memory
 * `newsMemoryOf` rebuilds from the records at each poll and this poll's own sightings: (1) an id the memory, a kept
 * news alert of the last 48 hours or the queue holds is passed over, unrecorded, and so is a seed answer's item at or
 * below the read position that matches no new follow key; (2) an item that matches no name passes only the
 * market-wide prefilter - the rule's `market`, a market-wide source, a macro word in its title, and a second signal:
 * `importance "high"`, a Finnhub or Benzinga source, or another source's item of the same title key first seen within
 * {@link NEWS_SECOND_SIGNAL_MS} (every market-wide item with a macro word that is not stale is remembered for it - a
 * restart's backlog, re-read with a fresh first sight, is no one's signal - and the copies that failed it alone are
 * then recorded `dup` of the key's first) - else it is unrecorded; (3) an item whose title key is held (never the
 * empty key; an `unjudged` item holds its id, never its key) is `dup`, `of` the key's first item and in its story; (4)
 * a seeding poll's, and one seeded for a follow (SEEDING A NEW FOLLOW), is `seeded`; (5) one more than
 * {@link NEWS_STALE_MS} old at the poll's first sight is `stale`; (6) the rest are queued, the id and the title key
 * held at once.
 *
 * THE BATCHES. Before a poll's batches are taken, each candidate of either queue more than {@link NEWS_STALE_MS} old by
 * then (queued while the rule was out or said no market-wide news, or the bus was down) is recorded `stale`, never
 * judged (one with no usable time is judged as now); and, at a poll whose names are whole (no hook's read rejected),
 * each name candidate none of whose names is still one - its follow stopped while it waited - is recorded `skip`,
 * `no longer watched`, never judged; at another it waits. Each poll judges the 20 oldest name candidates; the
 * market-wide ones the first poll, then every {@link NEWS_MARKET_BATCH_MS}, while the poll's rule says `market` (under
 * the rule implied by follows alone they wait); an empty batch makes no call. The news budget is read once a poll that
 * judges: past 80%, every queued market-wide candidate but 财联社's `importance "high"` ones is `unjudged`; spent, no
 * call is made and `NEWS_LINES.budgetSpent` is said once an ET date. A call is
 * `judge({ system, user: judgeInput(…), signal })`, given the stories of 72 hours on the batch's names (a market-wide
 * batch: the ET day's market-wide stories) and the day's price and filing alerts on their US symbols - on every US
 * symbol of the names when a candidate matches a follow with no US listing (spec §5.6: a headline that only reports the
 * operator's other shares falling is no news) -, each candidate by its local id (`c1`, `c2`, … in the batch's order:
 * no source's id reaches the model, and a verdict goes back to its candidate by position); its answer read only when
 * it was answered, and one `news-judge` line goes to `events.jsonl`. An answer cut short with whole objects at its
 * start is `judged` and partial: a candidate it never reached goes back to the head of its queue unrecorded, once
 * (remembered by id), and missed a second time is `skip`, `judge-missing`. A batch without a judgment - no judge, a
 * failed, timed-out or malformed call (one that throws or rejects is a failed call, its message the error, and one
 * line), or the budget spent - pushes each name candidate matched by tag or name whose title, cleaned as a judged line
 * is and cut at {@link NEWS_UNJUDGED_TITLE_MAX} code points, holds a hard word - that cleaned line (a story
 * `judged: false`, of `其他重大` and `媒体报道`) - and records the rest - a title whose only hard word sat inside a link
 * among them - `unjudged`; {@link JUDGE_FAILS_LINE} such batches in a row, the budget's aside, say
 * `NEWS_LINES.judgeFailing` once an ET date. A batch or a send that throws anywhere else once its candidates have left
 * the queue records each one with no record yet `unjudged`, the error's message on one line its reason, and one `fail`
 * line; the poll goes on.
 *
 * A VERDICT whose `about` does not fit its candidate (a name candidate's must be a key it matched, a market-wide one's
 * `market`; `none` fits both), or that a whole answer leaves out, is `skip`, `judge-missing`. `skip` and `same` are
 * recorded; `push` opens a story and sends; `update` sends on its story, its line the fact when the judge gave no line,
 * unless the story had {@link NEWS_UPDATES_PER_DAY} updates this ET date that count (sent, or held by the window: an
 * update held by the cap, MUTE or OFF counts for nothing): then it is `held`, `past 3 updates today`, with no alert. A
 * `same` that names a story a candidate of the batch opens is recorded with that story's push.
 *
 * A SEND is prepared off the send chain - the price (the name's US quote; a follow listed abroad, `followPrice` under
 * its listing's label, `00700.HK`, with no quote asked - `no price read for <LISTING>` with no hook; or SPY and QQQ, or
 * `休市` on a closed US day; each read cut at {@link NEWS_QUOTE_WAIT_MS}; an unlisted company has no price but `未上市`
 * and a person `人物`, the brief's word joined to it by ` · ` (spec §5.7), never a line saying it has no US listing; the
 * alert's `quote` a US quote's alone, its `market` `us`), the quiet window (read at most once a poll, the read its own
 * lines made if they made one: THE STEP'S OWN LINES), the sources (the candidate, the batch's candidates in its story,
 * and their copies recorded `dup`) - then one job on the chain:
 * the flags (OFF, then MUTE), the window (not for an urgent rule), the cap (`newsGate`), an update's `noteUpdate` when
 * its hold lets it count (src/news-gate.ts `updateCounts`, the rule a restart's rebuild reads); `briefWord` for a
 * name's push or update (told its hold); `newsText` (an update's `上一条` the line the operator last received of the
 * story: its latest kept alert sent, or held by the window and since caught up); then, once the text is built, the
 * story record of a story it opens, the alert through `record` (`key "news:<story>"`, `label "news"`, `symbol` the
 * message's label), the items' records (`push` or `update`, or `held` with the hold as its reason); then a send is
 * delivered (an update as a reply to its story's first push's first message), its `delivered` recorded and, unless
 * refused, noted in gravit's conversation - the message, a blank line and src/news-brief.ts `newsNoteLines` of its
 * story (its id and links), so a reply under it reaches gravit with them; last, `onPushed`. A job that dispose reaches
 * before its records writes none, so a restart reads its candidate again.
 *
 * THE CATCH-UP, when `catchUpDue`, is one job: under OFF or MUTE a dropped `catch-up` record; with the cap's hour full it
 * waits for the next check; else `catchUpText` as `alert` - its last line src/news-brief.ts `NEWS_BRIEF_INVITE` when
 * the rule in force says `brief` and a held story is about a name (its label not `NEWS_MARKET_LABEL`) - counted
 * (`countSend`) unless refused, and its `catch-up` record in the same job, right after the answer - a crash between the
 * two sends it once more after the restart; one not refused is then noted in gravit's conversation, `label "news
 * catch-up"` under the catch-up's id: its text, every held story's id line (oldest first, as the text lists them), then
 * their sources lines while the note stays within {@link NEWS_NOTE_MAX} - the last ones left out past it, one line saying
 * how many, so no cut takes an id - and, when it went out with message ids, handed the watch (`caughtUp`: those ids, its
 * text and the id lines) for a reply's context.
 * THE CAP'S LINE, when due: `newsBatchLine` as `alert` (`urgent` when any held alert was), or dropped under OFF or MUTE,
 * and a `news-batch` record.
 *
 * THE STEP'S OWN LINES - the ledger that does not read, the bus down, a keyed source refused, the budget spent, the
 * judge failing - are said outside the quiet window, an urgent rule's too: while the window holds an `alert` at the
 * poll's time a line owed is not said and not marked said, and the first poll after the window that finds it so says
 * it (each is asked only while it holds: a ledger read that fails, a bus read failed {@link NEWS_BUS_DOWN_MS}, an answer
 * with the source refused, a batch the spent budget or the failing judge leaves unjudged), so a bus back or a judge
 * answering again by then says nothing. The window is read only while a line is owed, and at most once a poll, that
 * read shared with the poll's sends; one that cannot be read holds nothing (spec §5.9).
 *
 * THE CURSOR is one job after the poll's jobs, written once `news.jsonl` has its records, held back to before the
 * oldest candidate still queued (to 0 for one of an earlier epoch), so a restart reads that candidate again.
 *
 * Every `now` is the tick's `at` or the clock's; no timer but the clock's. `tick` never rejects; every piece of work it
 * starts - the poll, the catch-up check, the cap's line, their jobs on the send chain and the ledgers' appends - is
 * awaited by `settled`. `dispose` aborts the judge's call and every read in flight: no job runs after it, and a poll
 * stops at its next step.
 *
 * MODULE WEIGHT. Heavy: only src/watch.ts loads it (tests/desk-weight.test.ts lists it).
 * @module
 */
import { join } from "node:path";
import type { DeskLine } from "./conversation.ts";
import { appendChain, deskDir, EVENTS_FILE, readRecords, type DeskEvent, type NewsBudgetState } from "./desk.ts";
import type { Book, NewsRule } from "./desk-book.ts";
import type { DeliverResult, DeskConversation } from "./desk-conversation.ts";
import type { DeskClock } from "./desk-session.ts";
import { etDate } from "./et.ts";
import { listingLabel } from "./follow-listing.ts";
import type { MarketCalendar } from "./market-clock.ts";
import { NO_QUOTES, type MarketQuote, type MarketQuotePayload, type MarketQuoteSource } from "./market-quotes.ts";
import { NEWS_BRIEF_INVITE, newsNoteLines } from "./news-brief.ts";
import {
  catchUpDue, countSend, emptyNewsDay, heldForCatchUp, NEWS_PER_HOUR, NEWS_UPDATES_PER_DAY, newsBatchDue, newsGate, noteUpdate, rebuildNewsDay, takeNewsBatch,
  updateCounts, updatesToday, type HeldStory, type NewsDay,
} from "./news-gate.ts";
import {
  checkVerdicts, cleanText, JUDGE_BATCH_MAX, judgeInput, localId, NEWS_JUDGE_SYSTEM, type JudgeCallResult, type JudgeVerdict, type NewsJudgeCall,
} from "./news-judge.ts";
import {
  catchUpId, isNewsRecord, lastSentByAbout, NEWS_FILE, NEWS_ID_WINDOW_MS, NEWS_STORY_WINDOW_MS, newsBatchId, newsMemoryOf, readCursor,
  storiesWithSourceIdsOf, storyId, writeCursor, type NewsCursor, type NewsItemRecord, type NewsRecord, type NewsStory, type NewsStoryRecord,
  type NewsStoryWithIds,
} from "./news-ledger.ts";
import { hardWordOf, isMarketWideSource, macroWordOf, matchItem, titleKey, type FollowName, type NewsMatch, type NewsName } from "./news-match.ts";
import { buildNewsNames, busSymbols, NEWS_SYMBOLS_MAX } from "./news-names.ts";
import type { NewsBusRead, NewsNamesRead } from "./news-read.ts";
import {
  catchUpText, KEYED_NEWS_SOURCES, marketPriceLine, NEWS_LINES, NEWS_MARKET_LABEL, NEWS_PERSON, NEWS_UNLISTED, newsBatchLine, newsText, priceLine, type KeyedNewsSource,
  type NewsMessage, type NewsStamp, type PriceRead,
} from "./news-text.ts";
import type { BusAnswer, BusItem, NamesAnswer, NewsSourceId, SourceState } from "./news-wire.ts";
import { quietHolds, type QuietRead } from "./quiet-hours.ts";
import { idOf } from "./symbols.ts";
import { alertId, HOUR_MS, isAlertRecord, passId, snapOf, watchQuoteOf, type AlertDelivered, type AlertHit, type NewsTrigger, type QuoteSnap } from "./watch-eval.ts";

/** How often the bus is polled. */
export const NEWS_POLL_MS = 30_000;
/** How often the market-wide candidates are judged, in a batch of their own. */
export const NEWS_MARKET_BATCH_MS = 120_000;
/** An item older than this at the poll's first sight of it is `stale`, never judged (plan 2's decision 3). */
export const NEWS_STALE_MS = 1_800_000;
/** The age past which a message says how old its item was at first sight; src/news-text.ts `sourcesLine` says it, given
 * the age in whole minutes. */
export const NEWS_AGE_NOTE_MS = 600_000;
/** How recently another source's copy of a market-wide macro headline must have been first seen to be its second
 * signal. */
export const NEWS_SECOND_SIGNAL_MS = 900_000;
/** How long the bus may fail before the phone hears of it, once an ET date. */
export const NEWS_BUS_DOWN_MS = 600_000;
/** How long a message's price read may take before the message says the price is unavailable. */
export const NEWS_QUOTE_WAIT_MS = 3_000;
/** How long after a failed names read the names are asked again. */
export const NEWS_NAMES_RETRY_MS = 600_000;
/** How often, at most, the catch-up is checked while stories wait for it. */
export const CATCH_UP_CHECK_MS = 60_000;
/** How many batches in a row without a judgment, the budget's aside, put one line on the phone, once an ET date. */
export const JUDGE_FAILS_LINE = 3;
/** How long after the run's first bus answer seeding lasts at most while a source still reads its first page: the
 * answer at or past it is the last seeded, whatever its sources say. */
export const NEWS_SEED_WAIT_MS = 180_000;
/** The most code points of a title pushed without a judgment, cleaned as the judge's strings are (src/news-judge.ts
 * `cleanText`): no link or markup survives. */
export const NEWS_UNJUDGED_TITLE_MAX = 200;
/** The longest note gravit's conversation keeps whole: src/conversation.ts `NOTE_TEXT_MAX`, mirrored (that module is the
 * router conversation's, with dsh's agent behind it: too heavy for the step) and pinned equal by tests/news-step.test.ts. */
export const NEWS_NOTE_MAX = 4_000;
/** A held story's sources line in the catch-up's note when the records no longer hold the story. */
const STORY_GONE = "story no longer held";
/** The catch-up note's last line when the sources of its last `n` stories did not fit. */
const sourcesLeftOut = (n: number): string =>
  `the sources of the last ${n} ${n === 1 ? "story" : "stories"} above are left out: news_stories with story returns them`;

/** A story's push or update as it was sent or held. Plan 4's brief starts from one. */
export interface NewsPush {
  story: NewsStory;
  decision: "push" | "update";
  judged: boolean; // false for the fallback push made without a judgment
  alertId: string; // the alert record's id in alerts.jsonl; its key is "news:<story id>"
  pass: string; // that alert record's pass: the brief's records name it
  urgent?: true; // the rule said urgent: the alert went urgent, and so does its brief; absent otherwise
  text: string; // the message as sent
  delivered: { id: string; network: string } | null; // null when held, muted, off or capped
  held?: "quiet" | "cap" | "muted" | "off";
  summaries: { id: string; outlet: string; summary: string }[]; // each by its item's id
  sourceIds: string[]; // the item id of each of story.sources, in its order (src/news-ledger.ts storiesWithSourceIdsOf)
}

/** What `briefWord` is told of a push: asked before its alert record, its text and its delivery exist. */
type NewsBriefAsk = Omit<NewsPush, "text" | "delivered" | "alertId" | "pass" | "urgent" | "sourceIds">;

/** What the step needs; the watch hands it its own seams (see the module header). */
export interface NewsStepDeps {
  home: string;
  clock: DeskClock;
  rule: () => NewsRule | null;
  book: () => Book;
  bus: NewsBusRead;
  names: NewsNamesRead;
  /** None: every batch goes without a judgment. */
  judge?: NewsJudgeCall;
  /** None: never spent. */
  budget?: () => Promise<NewsBudgetState>;
  quotes?: Pick<MarketQuoteSource, "snapshot">;
  /** The US one: a closed day prints `SPY / QQQ 休市`. */
  calendar?: Pick<MarketCalendar, "today">;
  /** None: the window is unknown, and a push goes. */
  quiet?: () => Promise<QuietRead>;
  flags: (at: number) => Promise<{ off: boolean; muted: boolean }>;
  deliver: DeskConversation["deliver"];
  note?: (line: DeskLine) => void;
  /** The watch keeps it and appends it to alerts.jsonl. */
  record: (r: AlertHit | AlertDelivered) => void;
  /** The watch's send chain. */
  onSendChain: (job: () => Promise<void>) => void;
  /** The ET day's price and filing alerts on `symbols`. */
  dayAlerts: (symbols: readonly string[], at: number) => AlertHit[];
  /** The watch's sayOnce. */
  say: (key: string, text: string, at: number) => void;
  /** The watch's one line per distinct failure. */
  fail: (step: string, err: unknown) => void;
  follows?: () => Promise<readonly FollowName[]>; // plan 3; absent means none
  accountSymbols?: () => Promise<readonly string[]>; // plan 3; absent means none
  /** Plan 3: a follow listed outside the US, its price at `at` (src/follow-listing.ts `listingPrice` through the Market);
   * absent, the price line says there is no price read for its listing. */
  followPrice?: (follow: FollowName, at: number) => Promise<PriceRead>;
  briefWord?: (push: NewsBriefAsk) => "简报随后" | "今日简报已满" | null; // plan 4; absent means null
  onPushed?: (push: NewsPush) => void; // plan 4; called after the alert and its delivered record are written
  /** Plan 4: at the end of {@link NewsStep.rebuild}, a copy of the news alerts the step keeps and their delivered
   * records (the watch's first read, each alert it found lost left out) - the news briefs' count of the day reads them.
   * Called synchronously and never awaited; one that throws or rejects is one `fail` line. */
  rebuilt?: (alerts: readonly (AlertHit | AlertDelivered)[]) => void;
  /** Plan 4: a catch-up `deliver` sent with message ids - those ids and its text, a blank line and every held story's
   * id line - for the watch's context of a reply under it. Called once, synchronously, never awaited; a throw is one
   * `fail` line. Never for a catch-up refused, dropped or queued with no id. */
  caughtUp?: (c: { sent: readonly string[]; text: string }) => void;
}

/** The step as the Desk's status reads it. A follow's row carries its id (`follow`); `marketLast` is the last
 * market-wide story sent; `namesError` why the Market's names read last failed, until one answers. */
export interface NewsStatus {
  rule: boolean;
  marketWide: boolean;
  brief: boolean;
  names: { key: string; label: string; from: NewsName["from"]; follow?: string; matchedBy: string[]; noChineseName: boolean; last?: { t: string; line: string } }[];
  marketLast?: { t: string; line: string };
  bus: "ok" | string; // "ok", "not read yet" before the first read, or the reason it cannot be read
  sources: SourceState[];
  /** How many names' US symbols the bus read leaves out - past its {@link NEWS_SYMBOLS_MAX}, or refused by the Market's
   * rule (src/news-names.ts `busSymbols`): matched by name, not asked per symbol. */
  perSymbolLeftOut: number;
  lastPollAt?: string;
  queued?: { names: number; market: number };
  budget?: NewsBudgetState;
  ledgerError?: string;
  namesError?: string;
  holdings?: "ok" | string; // plan 3
  follows?: "ok" | string; // plan 3: the store's state
}

/** The running step (see the module header). */
export interface NewsStep {
  /** Never rejects; its work is tracked for {@link settled}. */
  tick(at: number): void;
  /** The alert ledger's first read, from the watch: its `news:` alerts and their delivered records are kept. */
  rebuild(alerts: readonly unknown[], at: number): void;
  /** A delivered record the watch wrote after the rebuild (its orphan replay's): kept with its alert when the step keeps
   * that alert, else nothing. Nothing is written; it never throws. */
  delivered(r: AlertDelivered): void;
  status(): NewsStatus;
  /** Aborts the judge's call and the reads in flight; no job runs after it. */
  dispose(): void;
  settled(): Promise<void>;
}

/* ---------- the status ---------- */

/** Whether a name is listed somewhere, so a Chinese name could be asked of it: every name but a follow of an unlisted
 * company or of a person (spec §5.14: the warning is a listed name's). */
const isListed = (n: NewsName): boolean => n.follow === undefined || (n.follow.listing !== "unlisted" && n.follow.listing !== null);

/**
 * The step's status.
 * @param input - the rule, the names, each name's last story sent (`t` and line, by key; `market` for the market-wide
 *   stories), the bus's state and the sources', and the optional fields as the step has them.
 * @returns each name with its label, where it came from, its follow's id when it is a follow's row, what it is matched
 *   by (its US symbol, then its names), whether it is a listed name with no Chinese name and its last story; the last
 *   market-wide story (`marketLast`); `perSymbolLeftOut`, the US symbols `busSymbols` leaves out - past
 *   {@link NEWS_SYMBOLS_MAX} in the names' order, or refused by the Market's rule; each optional field only when given.
 */
export function newsStatusOf(input: {
  rule: NewsRule | null; names: readonly NewsName[]; last: ReadonlyMap<string, { t: string; line: string }>; bus: string; sources: readonly SourceState[];
  lastPollAt?: string; queued?: { names: number; market: number }; budget?: NewsBudgetState; ledgerError?: string; namesError?: string;
}): NewsStatus {
  const { rule, names, last } = input;
  const symbols = new Set<string>();
  for (const n of names) if (n.usSymbol !== undefined) symbols.add(n.usSymbol);
  /* a market-wide story's about is "market", never a name's key */
  const market = last.get("market");
  return {
    rule: rule !== null,
    marketWide: rule?.market === true,
    brief: rule?.brief === true,
    names: names.map((n) => {
      const story = last.get(n.key);
      return {
        key: n.key, label: n.label, from: n.from, ...(n.follow === undefined ? {} : { follow: n.follow.id }),
        matchedBy: [...(n.usSymbol === undefined ? [] : [n.usSymbol]), ...n.names.map((x) => x.text)],
        noChineseName: isListed(n) && !n.names.some((x) => x.lang === "zh"), ...(story === undefined ? {} : { last: { t: story.t, line: story.line } }),
      };
    }),
    ...(market === undefined ? {} : { marketLast: { t: market.t, line: market.line } }),
    bus: input.bus,
    sources: [...input.sources],
    perSymbolLeftOut: symbols.size - busSymbols(names).length,
    ...(input.lastPollAt === undefined ? {} : { lastPollAt: input.lastPollAt }),
    ...(input.queued === undefined ? {} : { queued: { ...input.queued } }),
    ...(input.budget === undefined ? {} : { budget: input.budget }),
    ...(input.ledgerError === undefined ? {} : { ledgerError: input.ledgerError }),
    ...(input.namesError === undefined ? {} : { namesError: input.namesError }),
  };
}

/** Each step's view of what it keeps that a long run could grow, for {@link newsStepMemory}. */
const memories = new WeakMap<NewsStep, () => { said: string[]; updates: { story: string; date: string; n: number }[] }>();

/**
 * For the tests: what `step` keeps that a long run could grow - the keys of the phone lines it said, and each story's
 * update count on its ET date. Read-only; `undefined` for a step this module did not make.
 * @param step - a step {@link createNewsStep} made.
 */
export function newsStepMemory(step: NewsStep): { said: string[]; updates: { story: string; date: string; n: number }[] } | undefined {
  return memories.get(step)?.();
}

/* ---------- the shapes the step keeps ---------- */

/** A candidate waiting for its batch: the item, the names it matched (none: market-wide), its title key, the poll's
 * first sight of it (ms) and the epoch it came in. */
interface Candidate {
  item: BusItem;
  matches: NewsMatch[];
  market: boolean;
  key: string;
  seen: number;
  epoch: string;
}

/** A market-wide item with a macro word, remembered for the second signal: first seen at `seen`, and whether it was
 * recorded (or queued) then. */
interface MacroSighting { item: BusItem; key: string; seen: number; recorded: boolean }

/** A send a batch decided: a story it opens - judged (`push`, `market`) or not (`unjudged`) - with the batch's
 * candidates the judge put in it; or an update of a story. */
type OpenSend = { kind: "open"; c: Candidate; story: NewsStoryRecord; shape: "push" | "market" | "unjudged"; why?: string; mates: Candidate[] };
type UpdateSend = { kind: "update"; c: Candidate; story: string; about: string; line: string; fact: string };
type Send = OpenSend | UpdateSend;

/** One poll's context: its time, its rule, whether its names are whole (no hook's read rejected), the quiet window
 * read at most once in the poll (`quietOnce`: by the first of its own lines owed and its sends to ask), and that read
 * as its sends hold it. */
interface PollCtx { at: number; rule: NewsRule; whole: boolean; quietOnce: () => Promise<QuietRead>; quiet?: QuietRead }

/** A send's price: the line, and the quote's snap for the alert. `mark` when the line is no price but what a follow
 * with none is (`未上市`, `人物`): the brief's word is then joined to it, not a line of its own. */
interface Price { line: string; snap: QuoteSnap | null; mark?: true }

/** What an answer seeds of the follows (see the module header's SEEDING A NEW FOLLOW): the follow keys new at it, read
 * from 0 (none when it is no seed answer); the read position it splits at, at or below which an item is read again only
 * for them (none for an answer of another epoch); and, by follow key, the sources that had not read at its seed answer
 * and whose items matching it are still seeded. */
interface Seed { fresh: ReadonlySet<string>; upTo: number | undefined; slow: ReadonlyMap<string, ReadonlySet<NewsSourceId>> }

/** One symbol's read from a quotes snapshot: the whole quote - its price line reads its facts, the alert's snap the
 * rest - or why there is none. A `PriceRead` (src/news-text.ts) wherever a price line takes it. */
type QuoteRead = { quote: MarketQuote } | { unavailable: string };

/** Why a hold kept a push from the phone. */
type Hold = NonNullable<NewsPush["held"]>;

/** What the Market's news bus says of a source whose reader has not ended its first read (market/src/live/news-bus.ts
 * `NOT_READ_YET`). */
const SOURCE_NOT_READ_YET = "not read yet";
/** What src/watch.ts records as the delivery of an alert its first read found lost (`queueOrphans`): sent more than ten
 * minutes before the restart and never delivered. */
const LOST_TO_A_RESTART = "lost to a restart";
/** The sources of `answer` that are not `off` and have not ended their first read: the Market's readers run only for a
 * while after a read and start some seconds apart, so at a first start their first pages come over several answers,
 * each in the answer where its source stops saying so. */
const unread = (answer: BusAnswer): NewsSourceId[] => answer.sources.flatMap((s) => (s.state !== "off" && s.reason === SOURCE_NOT_READ_YET ? [s.id] : []));
/** Whether some source of `answer` that is not `off` has not ended its first read ({@link unread}). */
const stillReading = (answer: BusAnswer): boolean => unread(answer).length > 0;
/** The status a refused keyed source's reason names, as the Market writes it (market/src/live/news-keys.ts
 * `KEYED_WORDS.refused`: `(HTTP <n>)`, none for the stream's refusal) - the first such, an HTTP status (100 to 599) -
 * or `undefined`. A number alone leaves the reason, which is outside text: none of its text reaches the phone. */
function refusedStatus(reason: string | undefined): number | undefined {
  const m = reason === undefined ? null : /\(HTTP ([1-5]\d\d)\)/.exec(reason);
  return m === null ? undefined : Number(m[1]);
}

const JUDGE_MISSING = "judge-missing";
/** Why a candidate whose names all left the poll's names is never judged. */
const NO_LONGER_WATCHED = "no longer watched";
const PAST_UPDATES = "past 3 updates today";
const NARROWED = "the news budget is past 80%";
const SPENT = "the news budget is spent";
const NO_JUDGE = "no judge is wired";
/** The longest reason a thrown error gives the candidates it abandoned, in code points. */
const THROWN_REASON_MAX = 200;
/** What a read stopped by dispose answers. */
const STOPPED: unique symbol = Symbol("stopped");
/** What a quote read cut at {@link NEWS_QUOTE_WAIT_MS} answers. */
const LATE: unique symbol = Symbol("late");

const iso = (ms: number): string => new Date(ms).toISOString();
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** A failure as a line names it: its code when it has one, else its message. */
const reasonOf = (err: unknown): string => {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" ? code : errText(err);
};
const outletOf = (source: NewsSourceId, outlet: string): string => (outlet === "" ? source : outlet);
/** A thrown error's message as a record's reason: each run of control and separator characters one space, cut at
 * {@link THROWN_REASON_MAX} code points. */
const thrownReason = (err: unknown): string => Array.from(errText(err).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")).slice(0, THROWN_REASON_MAX).join("");
/** A kept record's news trigger: an alert's whose trigger is a news one naming its story and its items (alerts.jsonl's
 * triggers are not checked on read), else `undefined`. */
function newsTriggerOf(r: AlertHit | AlertDelivered): NewsTrigger | undefined {
  if (r.kind !== "alert") return undefined;
  const t: unknown = r.trigger;
  if (typeof t !== "object" || t === null) return undefined;
  const { type, story, items } = t as Record<string, unknown>;
  return type === "news" && typeof story === "string" && Array.isArray(items) && items.every((i) => typeof i === "string") ? (t as NewsTrigger) : undefined;
}

/* ---------- the step ---------- */

/**
 * The news step (see the module header).
 * @param deps - see {@link NewsStepDeps}.
 */
export function createNewsStep(deps: NewsStepDeps): NewsStep {
  const { home, clock } = deps;
  const ledgerLog = (step: string) => (line: string): void => { deps.fail(step, line); };
  const newsFile = appendChain(home, NEWS_FILE, { log: ledgerLog("news ledger") });
  const events = appendChain(home, EVENTS_FILE, { log: ledgerLog("news events") });
  const abort = new AbortController();
  let stopped = false;
  const flights = new Set<Promise<void>>();

  /* ---- what the step knows ---- */
  /** The `news:` alerts and their delivered records: the watch's first read, then this run's, the last 72 hours. */
  let alertRecords: (AlertHit | AlertDelivered)[] = [];
  let alertsKnown = false;
  /** `news.jsonl`'s records of the last 72 hours: the first read's, then every one written since. */
  let records: NewsRecord[] = [];
  let ledgerRead = false;
  let ledgerError: string | undefined;
  let ledgerSaid = false;
  let day: NewsDay = emptyNewsDay();
  /** Where the next poll reads from: the last answer's epoch and `next` (the cursor's at a run's first poll). */
  let readFrom: NewsCursor | undefined;
  let seeding = false;
  /** When the run's first bus answer came: seeding lasts {@link NEWS_SEED_WAIT_MS} from it at most. */
  let firstAnswerAt: number | undefined;
  /** The cursor last written, as `<epoch>:<next>`. */
  let cursorWritten: string | undefined;
  let names: NewsName[] = [];
  let marketNames: NamesAnswer = {};
  let namesAsked: { symbols: string; date: string; failedAt?: number } | undefined;
  /** Why the last names read failed, until a read answers or there is no US symbol to ask about: the status says it. */
  let namesError: string | undefined;
  /** The follow keys the last answer read with the follows was matched with, but those still new (their seed read
   * failed); `undefined` until the run's first such answer. At most the follows'. */
  let followKeysBefore: Set<string> | undefined;
  /** Each follow key seeded at an answer in which a source that was not `off` had not read: those sources, and that
   * answer's time. At most the follows'. */
  const keySeeds = new Map<string, { sources: Set<NewsSourceId>; at: number }>();
  const queue: { names: Candidate[]; market: Candidate[] } = { names: [], market: [] };
  /** The ids of the candidates a partial answer never reached, put back in their queue once; forgotten by the first
   * poll's batches that find one no longer queued (recorded since). */
  const missedOnce = new Set<string>();
  let macroSeen: MacroSighting[] = [];
  let polling = false;
  let lastPollStart: number | undefined;
  let lastPollAt: string | undefined;
  let lastMarketBatch: number | undefined;
  let bus = "not read yet";
  let busDownSince: number | undefined;
  let sources: SourceState[] = [];
  let budget: NewsBudgetState | undefined;
  let judgeFails = 0;
  let checking = false;
  let lastCatchUpCheck: number | undefined;
  let lastTry: { at: number } | undefined;
  /** The phone lines said, by key: each once. */
  const said = new Set<string>();
  /** The ET date of the last poll: at the first poll of another, what the step keeps of earlier dates is dropped. */
  let pollDate: string | undefined;

  /* ---- small seams ---- */

  const track = (work: Promise<unknown>): void => {
    const flight = work.then(() => undefined, (err: unknown) => { deps.fail("news", err); });
    flights.add(flight);
    void flight.finally(() => { flights.delete(flight); });
  };
  /** `text` said once for `key`. */
  const sayOnce = (key: string, text: string, at: number): void => {
    if (said.has(key)) return;
    said.add(key);
    try {
      deps.say(key, text, at);
    } catch (err) {
      deps.fail("news say", err);
    }
  };
  /** A record on `news.jsonl`, kept in memory too. */
  const write = (r: NewsRecord): void => {
    records.push(r);
    newsFile.append(r);
  };
  /** An alert or delivered record, kept and handed to the watch. */
  const recordAlert = (r: AlertHit | AlertDelivered): void => {
    alertRecords.push(r);
    try {
      deps.record(r);
    } catch (err) {
      deps.fail("news record", err);
    }
  };
  const noteLine = (line: DeskLine): void => {
    if (deps.note === undefined) return;
    try {
      deps.note(line);
    } catch (err) {
      deps.fail("news note", err);
    }
  };
  /** `p`, or {@link STOPPED} as soon as dispose begins. */
  function untilStopped<T>(p: Promise<T>): Promise<T | typeof STOPPED> {
    if (abort.signal.aborted) {
      p.catch(() => undefined);
      return Promise.resolve(STOPPED);
    }
    return new Promise((resolve, reject) => {
      const onAbort = (): void => { resolve(STOPPED); };
      abort.signal.addEventListener("abort", onAbort, { once: true });
      p.then(
        (v) => { abort.signal.removeEventListener("abort", onAbort); resolve(v); },
        (e: unknown) => { abort.signal.removeEventListener("abort", onAbort); reject(e); },
      );
    });
  }
  /** `p`, or {@link LATE} at `ms` on the clock, or {@link STOPPED} at dispose. */
  function cut<T>(p: Promise<T>, ms: number): Promise<T | typeof LATE | typeof STOPPED> {
    let timer: unknown;
    const late = new Promise<typeof LATE>((resolve) => { timer = clock.setTimeout(() => { resolve(LATE); }, ms); });
    return untilStopped(Promise.race([p, late])).finally(() => { clock.clearTimeout(timer); });
  }
  /** One job on the watch's send chain, tracked for {@link NewsStep.settled}; resolves when it has run, never rejects. */
  function onChain(job: () => Promise<void>): Promise<void> {
    const ran = new Promise<void>((resolve) => {
      try {
        deps.onSendChain(async () => {
          try {
            await job();
          } catch (err) {
            deps.fail("news send", err);
          } finally {
            resolve();
          }
        });
      } catch (err) {
        deps.fail("news send", err);
        resolve();
      }
    });
    track(ran);
    return ran;
  }
  async function flagsOf(at: number): Promise<{ off: boolean; muted: boolean }> {
    try {
      return await deps.flags(at);
    } catch (err) {
      deps.fail("news flags", err);
      return { off: false, muted: false };
    }
  }
  async function readQuiet(): Promise<QuietRead> {
    if (deps.quiet === undefined) return { ok: false, reason: "no quiet window is wired" };
    try {
      const read = await untilStopped(deps.quiet());
      return read === STOPPED ? { ok: false, reason: "the face shut down" } : read;
    } catch (err) {
      deps.fail("news quiet", err);
      return { ok: false, reason: errText(err) };
    }
  }
  /** One of the step's own lines, `text` once for `key` - unless the poll's quiet window holds an `alert` at `at`: then
   * nothing, and nothing marked said, so a poll after the window says it, if it finds it so then (each caller asks only
   * while its line holds: a bus read failed ten minutes, a batch the judge failed or the spent budget left unjudged, a
   * ledger that does not read, a keyed source refused). The window is read only while the line is owed, and once a poll
   * (`quietOnce`); one that cannot be read holds nothing (spec §5.9). Whether the line has been said. */
  async function sayOutsideQuiet(key: string, text: string, at: number, quietOnce: () => Promise<QuietRead>): Promise<boolean> {
    if (said.has(key)) return true;
    const quiet = await quietOnce();
    if (stopped || (quiet.ok && quietHolds("alert", at, quiet.quiet))) return false;
    sayOnce(key, text, at);
    return true;
  }
  /** A plan 3 hook's list: none when it is absent; `undefined` when it rejected (one line) or dispose began. */
  async function hookList<T>(step: string, hook: (() => Promise<readonly T[]>) | undefined): Promise<readonly T[] | undefined> {
    if (hook === undefined) return [];
    try {
      const got = await untilStopped(hook());
      return got === STOPPED ? undefined : got;
    } catch (err) {
      deps.fail(step, err);
      return undefined;
    }
  }
  const labelOf = (about: string): string => (about === "market" ? NEWS_MARKET_LABEL : names.find((n) => n.key === about)?.label ?? about);
  const storyRecordOf = (id: string): NewsStoryRecord | undefined => records.find((r): r is NewsStoryRecord => r.kind === "story" && r.id === id);
  /** Story `id` as the records leave it with `extra` written too, with its sources' item ids. */
  const storyNow = (id: string, extra: readonly NewsRecord[], at: number): NewsStoryWithIds | undefined =>
    storiesWithSourceIdsOf([...records, ...extra], NEWS_STORY_WINDOW_MS, at).find((s) => s.story.id === id);

  /* ---------- the ledger ---------- */

  /** The first read: `news.jsonl`, `news.cursor`, the day, the catch-up's last try. Whether `news.jsonl` read. */
  async function readLedger(at: number, quietOnce: () => Promise<QuietRead>): Promise<boolean> {
    let read: NewsRecord[];
    try {
      read = (await readRecords(home, NEWS_FILE, isNewsRecord)).records;
    } catch (err) {
      ledgerError = reasonOf(err);
      if (!ledgerSaid) ledgerSaid = await sayOutsideQuiet("news-ledger", NEWS_LINES.ledgerUnreadable(join(deskDir(home), NEWS_FILE), ledgerError), at, quietOnce);
      return false;
    }
    if (stopped) return false;
    ledgerError = undefined;
    let cursor: NewsCursor | undefined | { torn: string };
    try {
      cursor = await readCursor(home);
    } catch (err) {
      deps.fail("news cursor", err);
      cursor = { torn: reasonOf(err) };
    }
    if (cursor === undefined || "torn" in cursor) seeding = true;
    else {
      readFrom = cursor;
      cursorWritten = `${cursor.epoch}:${cursor.next}`;
    }
    records = [...read, ...records];
    if (!stopped) reconcile();
    prune(at);
    day = rebuildNewsDay(keptAlerts(), records, at);
    /* a try is a catch-up that was delivered or refused; a dropped one tried nothing, as in the run */
    for (const r of records) {
      if (r.kind === "catch-up" && r.delivery !== undefined && (lastTry === undefined || Date.parse(r.t) > lastTry.at)) lastTry = { at: Date.parse(r.t) };
    }
    ledgerRead = true;
    return true;
  }

  /** The kept news alerts and their delivered records, but each alert the watch found lost - its delivered record
   * {@link LOST_TO_A_RESTART}, which the watch hands from the restart after the one that found it - with its records:
   * never sent, it holds no id, writes no story, names none and counts for nothing (the cap's hour, a story's updates,
   * the catch-up, an update's `上一条`), at every restart as at the first, whose rebuild left it out. */
  function keptAlerts(): (AlertHit | AlertDelivered)[] {
    const lost = new Set<string>();
    for (const r of alertRecords) if (r.kind === "delivered" && (r.delivery as { undelivered?: unknown }).undelivered === LOST_TO_A_RESTART) lost.add(r.id);
    return lost.size === 0 ? alertRecords : alertRecords.filter((r) => !lost.has(r.id));
  }

  /** The kept news alerts ({@link keptAlerts}), each with its trigger. */
  function keptNews(): { t: string; trigger: NewsTrigger }[] {
    return keptAlerts().flatMap((r) => {
      const trigger = newsTriggerOf(r);
      return trigger === undefined ? [] : [{ t: r.t, trigger }];
    });
  }

  /** At the first read, `news.jsonl` squared with the kept news alerts ({@link keptNews}), which a kill between the
   * send job's appends to the two files can leave out of step: the story record a push alert names written from its
   * trigger when the file holds none (`t` the alert's, `firstItem` its first item; a trigger that cannot make one,
   * none), and each story record that no item record and no kept alert names left out of the records kept. Run over
   * the whole file as read, before the cut to 72 hours, so it answers as the whole ledger does. The alerts' items are
   * held by {@link sightItems}. */
  function reconcile(): void {
    const triggers = keptNews();
    const opened = new Set(records.flatMap((r) => (r.kind === "story" ? [r.id] : [])));
    for (const { t, trigger } of triggers) {
      const firstItem = trigger.items[0];
      if (trigger.decision !== "push" || opened.has(trigger.story) || firstItem === undefined) continue;
      const story: NewsStoryRecord = {
        t, kind: "story", id: trigger.story, about: trigger.about, label: trigger.label, category: trigger.category, certainty: trigger.certainty,
        line: trigger.line, firstItem, ...(trigger.judged === false ? { judged: false as const } : {}),
      };
      if (!isNewsRecord(story)) continue;
      opened.add(story.id);
      write(story);
    }
    const named = new Set(triggers.map(({ trigger }) => trigger.story));
    for (const r of records) if (r.kind === "item" && r.story !== undefined) named.add(r.story);
    records = records.filter((r) => r.kind !== "story" || named.has(r.id));
  }

  /** The records and the alerts kept cut to the last 72 hours. */
  function prune(at: number): void {
    records = records.filter((r) => at - Date.parse(r.t) <= NEWS_STORY_WINDOW_MS);
    alertRecords = alertRecords.filter((r) => at - Date.parse(r.t) <= NEWS_STORY_WINDOW_MS);
  }

  /* ---------- the names and the bus ---------- */

  /** The names for this poll, the Market's names asked when due, whether the follows were read and whether every hook
   * was (a read that rejected is none for the poll); `undefined` once dispose has begun. */
  async function namesFor(at: number, rule: NewsRule): Promise<{ names: NewsName[]; followsRead: boolean; whole: boolean } | undefined> {
    const follows = await hookList("news follows", deps.follows);
    const held = await hookList("news holdings", deps.accountSymbols);
    const accountSymbols = held ?? [];
    const input = { rule, book: deps.book(), follows: follows ?? [], accountSymbols };
    const symbols = busSymbols(buildNewsNames({ ...input, marketNames: {} }));
    const date = etDate(new Date(at));
    const asked = namesAsked;
    const changed = asked === undefined || asked.symbols !== symbols.join(",") || asked.date !== date;
    const retry = asked?.failedAt !== undefined && at - asked.failedAt >= NEWS_NAMES_RETRY_MS;
    /* no US symbol: nothing to ask, and no reason a read failed stays - nor its mark, so the symbols are asked as they
     * return */
    if (symbols.length === 0) {
      namesError = undefined;
      if (asked?.failedAt !== undefined) namesAsked = undefined;
    } else if (changed || retry) {
      let answer: NamesAnswer | { unreachable: string };
      try {
        const got = await untilStopped(deps.names(symbols));
        if (got === STOPPED) return undefined;
        answer = got;
      } catch (err) {
        answer = { unreachable: errText(err) };
      }
      const why = (answer as { unreachable?: unknown }).unreachable;
      if (typeof why === "string") {
        namesAsked = { symbols: symbols.join(","), date, failedAt: at };
        namesError = why;
        deps.fail("news names", why);
      } else {
        marketNames = answer as NamesAnswer;
        namesAsked = { symbols: symbols.join(","), date };
        namesError = undefined;
      }
    }
    return { names: buildNewsNames({ ...input, marketNames }), followsRead: follows !== undefined, whole: follows !== undefined && held !== undefined };
  }

  /** One read of the bus; `undefined` at dispose. */
  async function ask(after: number, symbols: readonly string[]): Promise<BusAnswer | { unreachable: string } | undefined> {
    try {
      const got = await untilStopped(deps.bus(after, symbols));
      return got === STOPPED ? undefined : got;
    } catch (err) {
      return { unreachable: errText(err) };
    }
  }

  /** The bus's answer after where the last one left off - from 0 again under a new epoch; a seed poll's, read once from
   * 0 - or `undefined` when it could not be read (the status says why, and the phone after ten minutes, outside the
   * quiet window) or dispose began. */
  async function readBus(at: number, symbols: readonly string[], fromZero: boolean, quietOnce: () => Promise<QuietRead>): Promise<BusAnswer | undefined> {
    const from = fromZero ? undefined : readFrom;
    let got = await ask(from?.next ?? 0, symbols);
    if (got !== undefined && !("unreachable" in got) && from !== undefined && got.epoch !== from.epoch && from.next !== 0) got = await ask(0, symbols);
    if (got === undefined) return undefined;
    if ("unreachable" in got) {
      bus = got.unreachable;
      busDownSince ??= at;
      if (at - busDownSince >= NEWS_BUS_DOWN_MS) await sayOutsideQuiet(`news-bus:${etDate(new Date(at))}`, NEWS_LINES.busDown(got.unreachable), at, quietOnce);
      return undefined;
    }
    bus = "ok";
    busDownSince = undefined;
    sources = got.sources;
    await sayRefused(got.sources, at, quietOnce);
    return got;
  }

  /** Each keyed source `states` says `refused` whose line the ET date of `at` still owes: `NEWS_LINES.keyRefused`, its
   * status the one {@link refusedStatus} reads out of its reason - outside the quiet window ({@link sayOutsideQuiet}: the
   * source stays refused all date, since the Market's hold lapses at 00:00 ET and its reader is refused again within a
   * minute, so the first poll after the window says it). */
  async function sayRefused(states: readonly SourceState[], at: number, quietOnce: () => Promise<QuietRead>): Promise<void> {
    const date = etDate(new Date(at));
    for (const s of states) {
      if (stopped) return;
      if (s.state !== "refused" || !Object.hasOwn(KEYED_NEWS_SOURCES, s.id)) continue;
      await sayOutsideQuiet(`news-refused:${s.id}:${date}`, NEWS_LINES.keyRefused(s.id as KeyedNewsSource, refusedStatus(s.reason)), at, quietOnce);
    }
  }

  /* ---------- an item's checks ---------- */

  /** An item's record. */
  function itemRecord(c: Pick<Candidate, "item" | "matches" | "key" | "seen">, decision: NewsItemRecord["decision"], extra: Partial<Pick<NewsItemRecord, "story" | "reason" | "of" | "fact">>, at: number): NewsItemRecord {
    const { item } = c;
    return {
      t: iso(at), kind: "item", id: item.id, source: item.source, outlet: item.outlet, time: item.time, seenAt: iso(c.seen), title: item.title, url: item.url,
      titleKey: c.key, matches: c.matches, decision, ...extra,
    };
  }

  /** Each item of `answer`, in `seq` order, through its checks (see the module header), a seed poll's by its `seed`. */
  function sightItems(answer: BusAnswer, rule: NewsRule, at: number, seed: Seed): void {
    const { fresh: newKeys, upTo, slow } = seed;
    /** Whether an item of `source` past the split - or any, in a seed answer of another epoch - is seeded for the follows:
     * it matches a name, and every name it matches is a key new at a seed answer of another epoch or one whose seed
     * answer found `source` not read yet; an item that names any other name too is read as any. */
    const seededPast = (source: NewsSourceId, matches: readonly NewsMatch[]): boolean =>
      matches.length > 0 && matches.every((m) => (newKeys.size > 0 && upTo === undefined && newKeys.has(m.key)) || slow.get(m.key)?.has(source) === true);
    const memory = newsMemoryOf(records, at);
    /* what is held beside the memory: the ids a kept news alert names, for an id's 48 hours from the alert as from an
     * item record (a kill inside the send job can leave an alert whose items have no record); the ids and the title
     * keys of the candidates still queued, and of this poll's sightings as they are recorded or queued - the empty key
     * never */
    const alerted = new Set(keptNews().flatMap(({ t, trigger }) => (at - Date.parse(t) <= NEWS_ID_WINDOW_MS ? trigger.items : [])));
    const idsNow = new Set<string>();
    const keysNow = new Map<string, string>();
    for (const c of [...queue.names, ...queue.market]) {
      idsNow.add(c.item.id);
      if (c.key !== "" && !keysNow.has(c.key)) keysNow.set(c.key, c.item.id);
    }
    const idHeld = (id: string): boolean => memory.ids.has(id) || alerted.has(id) || idsNow.has(id);
    /** The first item of a held key, and its story when it has one. */
    const keyHolder = (key: string): { item: string; story?: string } | undefined => {
      if (key === "") return undefined;
      const now = keysNow.get(key);
      if (now !== undefined) return { item: now };
      const first = memory.titleKeys.get(key);
      return first === undefined ? undefined : { item: first.item, ...(first.story === undefined ? {} : { story: first.story }) };
    };
    macroSeen = macroSeen.filter((m) => at - m.seen <= NEWS_SECOND_SIGNAL_MS);

    for (const item of [...answer.items].sort((a, b) => a.seq - b.seq)) {
      if (idHeld(item.id)) continue;
      const matches = matchItem(item, names);
      /* a seed answer: an item at or below the read position was read before, so it is read again only when it matches a
       * new follow key, and then seeded; past it, see seededPast */
      const below = newKeys.size > 0 && upTo !== undefined && item.seq <= upTo;
      const seeds = below ? matches.some((m) => newKeys.has(m.key)) : seededPast(item.source, matches);
      if (below && !seeds) continue;
      const key = titleKey(item.title);
      let copies: MacroSighting[] = [];
      if (matches.length === 0) {
        if (!rule.market || !isMarketWideSource(item) || macroWordOf(item.title) === undefined) continue;
        const earlier = key === "" ? [] : macroSeen.filter((m) => m.key === key && m.item.source !== item.source);
        const signal = item.importance === "high" || item.source === "finnhub" || item.source === "benzinga" || earlier.length > 0;
        /* a stale item (a restart's backlog, re-read with a fresh first sight) is no one's second signal */
        const fresh = at - Date.parse(item.time) <= NEWS_STALE_MS;
        if (fresh && !macroSeen.some((m) => m.item.id === item.id)) macroSeen.push({ item, key, seen: at, recorded: signal });
        if (!signal) continue;
        copies = earlier.filter((m) => !m.recorded && !idHeld(m.item.id));
      }
      const c = { item, matches, key, seen: at };
      const holder = keyHolder(key);
      idsNow.add(item.id);
      if (holder !== undefined) write(itemRecord(c, "dup", { of: holder.item, ...(holder.story === undefined ? {} : { story: holder.story }) }, at));
      else {
        if (key !== "") keysNow.set(key, item.id);
        if (seeding || seeds) write(itemRecord(c, "seeded", {}, at));
        else if (at - Date.parse(item.time) > NEWS_STALE_MS) write(itemRecord(c, "stale", {}, at));
        else (matches.length === 0 ? queue.market : queue.names).push({ ...c, market: matches.length === 0, epoch: answer.epoch });
      }
      /* the copies that failed the prefilter alone, recorded now as copies of the key's first */
      const first = holder ?? { item: item.id };
      for (const copy of copies) {
        copy.recorded = true;
        idsNow.add(copy.item.id);
        write(itemRecord({ item: copy.item, matches: [], key: copy.key, seen: copy.seen }, "dup", { of: first.item, ...(first.story === undefined ? {} : { story: first.story }) }, at));
      }
    }
  }

  /* ---------- seeding a new follow ---------- */

  /** The keys of the follows' rows among `list`. */
  const followKeysOf = (list: readonly NewsName[]): string[] => list.flatMap((n) => (n.follow === undefined ? [] : [n.key]));

  /** The follow keys of this poll's names that are new (see the module header): none before the run's first answer read
   * with the follows; else each not among the keys known, nor a key the poll before judged as the rule's, the book's or
   * the Account's.
   * @param before - the names of the poll before. */
  function newFollowKeys(before: readonly NewsName[]): string[] {
    const known = followKeysBefore;
    if (known === undefined) return [];
    const judged = new Set(before.flatMap((n) => (n.from === "follow" ? [] : [n.key])));
    return followKeysOf(names).filter((k) => !known.has(k) && !judged.has(k));
  }

  /** The {@link Seed} of `answer`, `keys` new at it (none when it is no seed answer): each such key remembers the
   * sources that are not `off` and have not read in it, and its time; by key, the sources a seed answer remembered less
   * than {@link NEWS_SEED_WAIT_MS} before. */
  function seedOf(keys: readonly string[], answer: BusAnswer, at: number): Seed {
    const notRead = unread(answer);
    for (const k of keys) {
      if (notRead.length > 0) keySeeds.set(k, { sources: new Set(notRead), at });
      else keySeeds.delete(k);
    }
    const slow = new Map<string, ReadonlySet<NewsSourceId>>();
    for (const [k, s] of keySeeds) if (at - s.at < NEWS_SEED_WAIT_MS) slow.set(k, s.sources);
    return { fresh: new Set(keys), upTo: readFrom !== undefined && readFrom.epoch === answer.epoch ? readFrom.next : undefined, slow };
  }

  /** After `answer`'s items: each source that has read in it (its first page was in it) is no longer remembered, nor is
   * a seed answer {@link NEWS_SEED_WAIT_MS} or more before it. */
  function heardFrom(answer: BusAnswer, at: number): void {
    const notRead = new Set(unread(answer));
    for (const [k, s] of [...keySeeds]) {
      for (const source of [...s.sources]) if (!notRead.has(source)) s.sources.delete(source);
      if (s.sources.size === 0 || at - s.at >= NEWS_SEED_WAIT_MS) keySeeds.delete(k);
    }
  }

  /** After an answer read with the follows: its follow keys known, but `stillNew` (their seed read failed); a key no
   * longer followed forgets its seed answer. */
  function noteFollowKeys(stillNew: readonly string[]): void {
    const keys = followKeysOf(names);
    followKeysBefore = new Set(keys.filter((k) => !stillNew.includes(k)));
    for (const k of [...keySeeds.keys()]) if (!keys.includes(k)) keySeeds.delete(k);
  }

  /* ---------- the batches ---------- */

  /** The `JUDGE_BATCH_MAX` oldest of `list` that `takes` takes (all by default), by their own time, taken out of it. */
  function takeOldest(list: Candidate[], takes: (c: Candidate) => boolean = () => true): Candidate[] {
    const batch = list.filter(takes).sort((a, b) => Date.parse(a.item.time) - Date.parse(b.item.time)).slice(0, JUDGE_BATCH_MAX);
    const taken = new Set(batch);
    const rest = list.filter((c) => !taken.has(c));
    list.splice(0, list.length, ...rest);
    return batch;
  }

  /** Out of `list`, as its batch is taken, each candidate whose item is more than {@link NEWS_STALE_MS} old at `at` -
   * queued long ago (the rule out for a while, the bus down) - recorded `stale` and never judged; an item with no usable
   * time is kept, judged as now. */
  function dropStale(list: Candidate[], at: number): void {
    const old = list.filter((c) => at - Date.parse(c.item.time) > NEWS_STALE_MS);
    if (old.length === 0) return;
    for (const c of old) write(itemRecord(c, "stale", {}, at));
    list.splice(0, list.length, ...list.filter((c) => !old.includes(c)));
  }

  /** Whether a name candidate still has a name among this poll's: one of its keys is a key of `names`. */
  const watched = (c: Candidate): boolean => c.matches.some((m) => names.some((n) => n.key === m.key));

  /** Out of `list`, as its batch is taken, each name candidate none of whose keys is a name of this poll - its follow
   * stopped while it waited - recorded `skip`, {@link NO_LONGER_WATCHED}, never judged. Only at a poll whose names are
   * whole: a hook whose read rejected takes no name away, and such a candidate waits for a whole poll. */
  function dropUnwatched(list: Candidate[], at: number): void {
    const gone = list.filter((c) => !watched(c));
    if (gone.length === 0) return;
    for (const c of gone) write(itemRecord(c, "skip", { reason: NO_LONGER_WATCHED }, at));
    list.splice(0, list.length, ...list.filter((c) => !gone.includes(c)));
  }

  async function readBudget(): Promise<NewsBudgetState | undefined> {
    if (deps.budget === undefined) return undefined;
    try {
      const got = await untilStopped(deps.budget());
      if (got === STOPPED) return undefined;
      budget = got;
      return got;
    } catch (err) {
      deps.fail("news budget", err);
      return undefined;
    }
  }

  /** The poll's batches: the name candidates', and the market-wide ones' when due and the poll's rule says `market`; the
   * sends they decided. */
  async function judgeBatches(ctx: PollCtx): Promise<Send[]> {
    const { at } = ctx;
    const waiting = new Set([...queue.names, ...queue.market].map((c) => c.item.id));
    for (const id of [...missedOnce]) if (!waiting.has(id)) missedOnce.delete(id);
    /* under a rule with no market-wide news (the one implied by follows alone) the market-wide candidates wait; the stale
     * sweep, at every poll, bounds the wait */
    const marketDue = ctx.rule.market && (lastMarketBatch === undefined || at - lastMarketBatch >= NEWS_MARKET_BATCH_MS);
    if (marketDue) lastMarketBatch = at;
    dropStale(queue.names, at);
    dropStale(queue.market, at);
    if (ctx.whole) dropUnwatched(queue.names, at);
    const namesBatch = takeOldest(queue.names, watched);
    const market = marketDue && queue.market.length > 0;
    if (namesBatch.length === 0 && !market) return [];
    const b = await readBudget();
    if (stopped) return [];
    const sends: Send[] = [];
    if (namesBatch.length > 0) sends.push(...(await guardBatch(namesBatch, () => judgeBatch(namesBatch, ctx, b), at)));
    if (market && !stopped) {
      if (b?.narrowed === true && !b.spent) narrow(at);
      const marketBatch = takeOldest(queue.market);
      if (marketBatch.length > 0) sends.push(...(await guardBatch(marketBatch, () => judgeBatch(marketBatch, ctx, b), at)));
    }
    return stopped ? [] : sends;
  }

  /** `judge`'s sends; when it throws, its batch abandoned ({@link abandon}) and no send. */
  async function guardBatch(batch: readonly Candidate[], judge: () => Promise<Send[]>, at: number): Promise<Send[]> {
    try {
      return await judge();
    } catch (err) {
      abandon("news batch", batch, err, at);
      return [];
    }
  }

  /** Candidates out of the queue whose batch or send threw: each one with no record yet `unjudged`, the error's message
   * (one line, cut at {@link THROWN_REASON_MAX}) its reason, and one line. Once dispose has begun nothing is recorded:
   * the cursor does not move, and a restart reads them again. */
  function abandon(step: string, cands: readonly Candidate[], err: unknown, at: number): void {
    deps.fail(step, err);
    if (stopped) return;
    const reason = thrownReason(err);
    for (const c of cands) if (!records.some((r) => r.kind === "item" && r.id === c.item.id)) write(itemRecord(c, "unjudged", { reason }, at));
  }

  /** Past 80%: every queued market-wide candidate but 财联社's important ones, `unjudged`. */
  function narrow(at: number): void {
    const kept = queue.market.filter((c) => c.item.source === "cls" && c.item.importance === "high");
    for (const c of queue.market) if (!kept.includes(c)) write(itemRecord(c, "unjudged", { reason: NARROWED }, at));
    queue.market.splice(0, queue.market.length, ...kept);
  }

  /** One batch judged - or not, when the budget is spent or the call gives no judgment - into its records and sends. */
  async function judgeBatch(batch: Candidate[], ctx: PollCtx, b: NewsBudgetState | undefined): Promise<Send[]> {
    const { at } = ctx;
    const date = etDate(new Date(at));
    if (b?.spent === true) {
      const sends = withoutJudgment(batch, SPENT, at);
      await sayOutsideQuiet(`news-budget:${date}`, NEWS_LINES.budgetSpent(b.used, b.newsTokens), at, ctx.quietOnce);
      return sends;
    }
    const given = storiesFor(batch, at);
    const got = await callJudge(batch, given, at);
    if (got === undefined) return [];
    if ("verdicts" in got) {
      judgeFails = 0;
      /* a partial answer's candidates it never reached: put back once, unrecorded, once the reached are recorded */
      const back = batch.filter((c, i) => got.unreached.has(localId(i)) && !missedOnce.has(c.item.id));
      const sends = fromVerdicts(batch, got.verdicts, given, at, new Set(back));
      if (back.length > 0) {
        for (const c of back) missedOnce.add(c.item.id);
        (back[0]!.market ? queue.market : queue.names).unshift(...back);
      }
      return sends;
    }
    judgeFails += 1;
    const sends = withoutJudgment(batch, got.reason, at);
    /* no judge wired (gravit-mcp's desk has no model) is not a judge failing: the phone is told nothing about it */
    if (judgeFails >= JUDGE_FAILS_LINE && deps.judge !== undefined) await sayOutsideQuiet(`news-judge:${date}`, NEWS_LINES.judgeFailing(got.reason), at, ctx.quietOnce);
    return sends;
  }

  /** The stories the judge is given: those of 72 hours on the batch's names; a market-wide batch's, the ET day's
   * market-wide ones. */
  function storiesFor(batch: readonly Candidate[], at: number): NewsStory[] {
    const all = [...newsMemoryOf(records, at).stories.values()];
    if (batch[0]?.market === true) {
      const today = etDate(new Date(at));
      return all.filter((s) => s.about === "market" && etDate(new Date(Date.parse(s.t))) === today);
    }
    const keys = new Set(batch.flatMap((c) => c.matches.map((m) => m.key)));
    return all.filter((s) => keys.has(s.about));
  }

  /** The judge's call on a batch and its `news-judge` line: the verdicts by local id and the local ids a partial answer
   * never reached (none for a whole answer), or why there are none; `undefined` once dispose has begun. */
  async function callJudge(
    batch: readonly Candidate[], given: readonly NewsStory[], at: number,
  ): Promise<{ verdicts: Map<string, JudgeVerdict>; unreached: ReadonlySet<string> } | { reason: string } | undefined> {
    const judge = deps.judge;
    if (judge === undefined) return { reason: NO_JUDGE };
    const matched = batch.flatMap((c) => c.matches.flatMap((m) => names.filter((n) => n.key === m.key)));
    /* a candidate about a follow with no US listing is read against the day's alerts on every US name (spec §5.6): a
     * headline that only reports the operator's other shares falling is still no news */
    const wide = matched.some((n) => n.usSymbol === undefined);
    const symbols = [...new Set((wide ? names : matched).flatMap((n) => (n.usSymbol === undefined ? [] : [n.usSymbol])))];
    let dayAlerts: AlertHit[] = [];
    try {
      if (symbols.length > 0) dayAlerts = deps.dayAlerts(symbols, at);
    } catch (err) {
      deps.fail("news day alerts", err);
    }
    const user = judgeInput({ candidates: batch.map(({ item, matches, market }) => ({ item, matches, market })), names, stories: given, dayAlerts, now: at });
    /* the call reads the signal, so dispose ends it: its tokens are still counted below. One that throws or rejects,
     * against its contract, is a failed call (spec §5.6, §5.15): the batch gets the whole fallback, and one line */
    let result: JudgeCallResult;
    try {
      result = await judge({ system: NEWS_JUDGE_SYSTEM, user, signal: abort.signal });
    } catch (err) {
      deps.fail("news judge", err);
      result = { outcome: "failed", text: "", tokens: 0, model: "unknown", error: thrownReason(err) };
    }
    let outcome: Extract<DeskEvent, { kind: "news-judge" }>["outcome"];
    let got: { verdicts: Map<string, JudgeVerdict>; unreached: ReadonlySet<string> } | { reason: string };
    if (result.outcome === "answered") {
      /* the judge knows each candidate by its local id alone; a verdict goes back to its candidate by position */
      const checked = checkVerdicts(result.text, { candidates: batch.map((_, i) => localId(i)), keys: names.map((n) => n.key), stories: given.map((s) => s.id) });
      outcome = checked.ok ? "judged" : "malformed";
      got = checked.ok ? { verdicts: checked.verdicts, unreached: new Set("partial" in checked ? checked.unreached : []) } : { reason: checked.reason };
    } else {
      outcome = result.outcome;
      got = { reason: result.outcome === "timed-out" ? "the call timed out" : result.error ?? "the call failed" };
    }
    events.append({ t: iso(at), kind: "news-judge", items: batch.length, tokens: result.tokens, model: result.model, outcome } satisfies DeskEvent);
    return stopped ? undefined : got;
  }

  /** Whether a verdict's `about` fits its candidate: `none` always; a market-wide candidate's `market`; a name
   * candidate's a key it matched. */
  const aboutFits = (c: Candidate, about: string): boolean => about === "none" || (c.market ? about === "market" : c.matches.some((m) => m.key === about));

  /** A judged batch's records and sends (see the module header's A VERDICT): each candidate's verdict by its local id,
   * the candidates in `back` (put back for the next call) passed over. */
  function fromVerdicts(batch: readonly Candidate[], verdicts: ReadonlyMap<string, JudgeVerdict>, given: readonly NewsStory[], at: number, back: ReadonlySet<Candidate>): Send[] {
    const sends: Send[] = [];
    /* the stories this batch opens, by the local id of the candidate that opened each */
    const opened = new Map<string, OpenSend>();
    const givenAbout = new Map(given.map((s) => [s.id, s.about]));
    for (const [i, c] of batch.entries()) {
      if (back.has(c)) continue;
      const v = verdicts.get(localId(i));
      if (v === undefined || !aboutFits(c, v.about)) {
        write(itemRecord(c, "skip", { reason: JUDGE_MISSING }, at));
        continue;
      }
      if (v.decision === "skip") {
        write(itemRecord(c, "skip", {}, at));
        continue;
      }
      if (v.decision === "push") {
        const story: NewsStoryRecord = {
          t: iso(at), kind: "story", id: storyId(), about: v.about, label: labelOf(v.about), category: v.category, certainty: v.certainty, line: v.line, firstItem: c.item.id,
        };
        const send: OpenSend = { kind: "open", c, story, shape: v.about === "market" ? "market" : "push", ...(v.why === undefined ? {} : { why: v.why }), mates: [] };
        opened.set(localId(i), send);
        sends.push(send);
        continue;
      }
      /* a same or an update names a given story, or a candidate of the batch that opened one */
      const mate = opened.get(v.story);
      const story = mate?.story.id ?? (givenAbout.has(v.story) ? v.story : undefined);
      if (story === undefined) write(itemRecord(c, "skip", { reason: JUDGE_MISSING }, at));
      else if (v.decision === "same") {
        if (mate !== undefined) mate.mates.push(c);
        else write(itemRecord(c, "same", { story }, at));
      } else {
        const fact = v.fact ?? "";
        sends.push({ kind: "update", c, story, about: mate?.story.about ?? givenAbout.get(story)!, line: v.line === "" ? fact : v.line, fact });
      }
    }
    return sends;
  }

  /** A batch without a judgment: each name candidate matched by tag or name whose title, cleaned as a judged line is
   * ({@link NEWS_UNJUDGED_TITLE_MAX}), holds a hard word, a push of that cleaned line; the rest - a title whose only hard
   * word sat inside a link among them - `unjudged`, `reason` why. */
  function withoutJudgment(batch: readonly Candidate[], reason: string, at: number): Send[] {
    const sends: Send[] = [];
    for (const c of batch) {
      const via = c.market ? undefined : c.matches.find((m) => m.how === "tag" || m.how === "name");
      const line = cleanText(c.item.title, NEWS_UNJUDGED_TITLE_MAX);
      if (via === undefined || hardWordOf(line) === undefined) {
        write(itemRecord(c, "unjudged", { reason }, at));
        continue;
      }
      const story: NewsStoryRecord = {
        t: iso(at), kind: "story", id: storyId(), about: via.key, label: labelOf(via.key), category: "其他重大", certainty: "媒体报道", line,
        firstItem: c.item.id, judged: false,
      };
      sends.push({ kind: "open", c, story, shape: "unjudged", mates: [] });
    }
    return sends;
  }

  /* ---------- a send ---------- */

  /** One snapshot of `symbols`, cut at {@link NEWS_QUOTE_WAIT_MS}: each one's read. */
  async function readQuotes(symbols: readonly string[]): Promise<Map<string, QuoteRead>> {
    const each = (read: QuoteRead): Map<string, QuoteRead> => new Map(symbols.map((s) => [s, read]));
    const source = deps.quotes;
    if (source === undefined) return each({ unavailable: NO_QUOTES });
    let got: MarketQuotePayload | typeof LATE | typeof STOPPED;
    try {
      got = await cut(source.snapshot(symbols.map((symbol) => ({ id: idOf("us", symbol), market: "us" as const, symbol }))), NEWS_QUOTE_WAIT_MS);
    } catch (err) {
      return each({ unavailable: errText(err) });
    }
    if (got === LATE) return each({ unavailable: `it did not answer in ${NEWS_QUOTE_WAIT_MS / 1_000} s` });
    if (got === STOPPED) return each({ unavailable: "the face shut down" });
    const payload = got;
    return new Map(symbols.map((s): [string, QuoteRead] => {
      const q = payload.quotes.find((x) => x.market === "us" && x.symbol === s);
      return [s, q === undefined ? { unavailable: "the Market named no quote for it" } : { quote: q }];
    }));
  }

  /** A follow listed outside the US, its price from `followPrice` cut at {@link NEWS_QUOTE_WAIT_MS}, or why there is
   * none. */
  async function followPriceOf(follow: FollowName, listing: string, at: number): Promise<PriceRead> {
    if (deps.followPrice === undefined) return { unavailable: `no price read for ${listing}` };
    let got: PriceRead | typeof LATE | typeof STOPPED;
    try {
      got = await cut(deps.followPrice(follow, at), NEWS_QUOTE_WAIT_MS);
    } catch (err) {
      return { unavailable: errText(err) };
    }
    if (got === LATE) return { unavailable: `it did not answer in ${NEWS_QUOTE_WAIT_MS / 1_000} s` };
    if (got === STOPPED) return { unavailable: "the face shut down" };
    return got;
  }

  /** The price a message about `about` prints: the market's SPY and QQQ (`休市` on a closed US day); the name's US
   * symbol's quote; a follow listed abroad, its own price line under its listing's label (`00700.HK`), no quote asked; an
   * unlisted company's {@link NEWS_UNLISTED} and a person's {@link NEWS_PERSON}, which are no price. The alert's snap is a
   * US quote's alone. */
  async function priceOf(about: string, at: number): Promise<Price> {
    if (about === "market") {
      let closed = false;
      if (deps.calendar !== undefined) {
        try {
          const answer = await untilStopped(deps.calendar.today(at));
          closed = answer !== STOPPED && answer.ok && answer.session === "closed";
        } catch (err) {
          deps.fail("news calendar", err);
        }
      }
      if (closed) return { line: marketPriceLine({ unavailable: "closed" }, { unavailable: "closed" }, true, at), snap: null };
      const reads = await readQuotes(["SPY", "QQQ"]);
      return { line: marketPriceLine(reads.get("SPY")!, reads.get("QQQ")!, false, at), snap: null };
    }
    const name = names.find((n) => n.key === about);
    const symbol = name?.usSymbol;
    if (symbol !== undefined) {
      const read = (await readQuotes([symbol])).get(symbol)!;
      return { line: priceLine(symbol, read, at), snap: "quote" in read ? snapOf(watchQuoteOf(read.quote)) : null };
    }
    const follow = name?.follow;
    const label = name?.label ?? about;
    if (follow === undefined || follow.listing === "US") return { line: priceLine(label, { unavailable: "it has no US listing" }, at), snap: null };
    if (follow.listing === "unlisted") return { line: NEWS_UNLISTED, snap: null, mark: true };
    if (follow.listing === null) return { line: NEWS_PERSON, snap: null, mark: true };
    const listed = follow.symbol === undefined ? label : listingLabel(follow.listing, follow.symbol);
    return { line: priceLine(listed, await followPriceOf(follow, follow.listing, at), at), snap: null };
  }

  /** A follow's mark with the brief's word joined to it, when there is one (spec §5.7: `未上市 · 简报随后`). */
  const markLine = (mark: string, briefWord: string | null): string => (briefWord === null ? mark : `${mark} · ${briefWord}`);

  /** The sources of `cands`, oldest first by the item's own time: each candidate, and each copy recorded `dup` of one. */
  function sourcesOf(cands: readonly Candidate[]): { stamps: NewsStamp[]; items: string[] } {
    const ids = new Set(cands.map((c) => c.item.id));
    const rows = [
      ...cands.map((c) => ({ id: c.item.id, outlet: outletOf(c.item.source, c.item.outlet), time: c.item.time })),
      ...records.flatMap((r) => (r.kind === "item" && r.decision === "dup" && r.of !== undefined && ids.has(r.of) ? [{ id: r.id, outlet: outletOf(r.source, r.outlet), time: r.time }] : [])),
    ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    return { stamps: rows.map(({ outlet, time }) => ({ outlet, time })), items: rows.map((r) => r.id) };
  }

  const summariesOf = (cands: readonly Candidate[]): NewsPush["summaries"] =>
    cands.flatMap((c) => (c.item.summary === "" ? [] : [{ id: c.item.id, outlet: outletOf(c.item.source, c.item.outlet), summary: c.item.summary }]));
  /** The item's age at the poll's first sight, in whole minutes; 0 for one dated ahead. */
  const ageOf = (c: Candidate): number => Math.max(0, Math.floor((c.seen - Date.parse(c.item.time)) / 60_000));

  /** What holds a send back: OFF, then MUTE, then the window (not for an urgent rule), then the cap. */
  function holdOf(flags: { off: boolean; muted: boolean }, ctx: PollCtx, id: string, market: boolean): Hold | undefined {
    if (flags.off) return "off";
    if (flags.muted) return "muted";
    if (!ctx.rule.urgent && ctx.quiet?.ok === true && quietHolds("alert", ctx.at, ctx.quiet.quiet)) return "quiet";
    return newsGate(day, ctx.at, id, market).send ? undefined : "cap";
  }

  /** The first message id the first push of `story` went out as, for an update's reply. */
  function firstMessageOf(story: string): string | undefined {
    const kept = keptAlerts();
    const first = kept.find((r): r is AlertHit => r.kind === "alert" && r.key === `news:${story}` && r.decision === "send" && (r.trigger as NewsTrigger).decision === "push");
    if (first === undefined) return undefined;
    const d = kept.find((r): r is AlertDelivered => r.kind === "delivered" && r.id === first.id);
    const id = d !== undefined && "sent" in d.delivery ? d.delivery.sent[0] : undefined;
    return typeof id === "string" ? id : undefined;
  }

  /** The line the operator last received of `story`, and its time: the `line` of its latest kept alert ({@link keptAlerts}:
   * never one the watch found lost) that was sent, or held by the window and since caught up by a catch-up that went;
   * the story record's own when there is none. */
  function lastSentOf(story: NewsStoryRecord): { t: string; line: string } {
    const caughtUp = new Set<string>();
    for (const r of records) {
      if (r.kind === "catch-up" && r.delivery !== undefined && !("undelivered" in r.delivery)) for (const id of r.alerts) caughtUp.add(id);
    }
    const kept = keptAlerts();
    for (let i = kept.length - 1; i >= 0; i--) {
      const r = kept[i]!;
      if (r.kind === "alert" && r.key === `news:${story.id}` && (r.decision === "send" || caughtUp.has(r.id))) return { t: r.t, line: (r.trigger as NewsTrigger).line };
    }
    return { t: story.t, line: story.line };
  }

  const briefWordOf = (push: NewsBriefAsk): string | null => {
    if (deps.briefWord === undefined) return null;
    try {
      return deps.briefWord(push);
    } catch (err) {
      deps.fail("news brief word", err);
      return null;
    }
  };

  /** The end of a send's job, once its text is built: the story record when it opens one, the alert, the items'
   * records, the delivery and its record and note, then `onPushed`. */
  async function finish(p: {
    ctx: PollCtx; story: NewsStoryRecord; opens?: true; view: NewsStoryWithIds; decision: "push" | "update"; judged: boolean; id: string; held: Hold | undefined;
    text: string; line: string; items: string[]; price: Price; itemRecords: NewsItemRecord[]; summaries: NewsPush["summaries"]; replyTo?: string;
  }): Promise<void> {
    const { ctx, story, held, text } = p;
    if (p.opens === true) write(story);
    const urgent = ctx.rule.urgent;
    const pass = passId();
    const trigger: NewsTrigger = {
      type: "news", story: story.id, items: p.items, category: story.category, certainty: story.certainty, about: story.about, decision: p.decision, judged: p.judged,
      label: story.label, line: p.line, text,
    };
    recordAlert({
      t: iso(ctx.at), kind: "alert", id: p.id, pass, date: etDate(new Date(ctx.at)), key: `news:${story.id}`, market: "us", symbol: story.label, label: "news",
      trigger, gap: false, quote: p.price.snap, holding: null, plan: null, source: { file: ctx.rule.file, index: ctx.rule.index },
      decision: held === undefined ? "send" : "suppressed", ...(held === undefined ? {} : { suppressed: held }), annotate: false, ...(urgent ? { urgent: true as const } : {}),
    });
    for (const r of p.itemRecords) write(r);
    let delivered: NewsPush["delivered"] = null;
    if (held === undefined) {
      let delivery: DeliverResult;
      try {
        delivery = await deps.deliver(text, { kind: urgent ? "urgent" : "alert", ...(p.replyTo === undefined ? {} : { replyTo: p.replyTo }) });
      } catch (err) {
        delivery = { undelivered: `send failed: ${errText(err)}` };
      }
      recordAlert({ t: iso(clock.now()), kind: "delivered", id: p.id, delivery, latency: { tradeMs: null, receivedMs: null } });
      /* the message, then the story's id and links: a reply under it reaches gravit with them */
      if (!("undelivered" in delivery)) noteLine({ kind: "alert", alert: p.id, symbol: story.label, label: "news", text: `${text}\n\n${newsNoteLines(p.view.story)}` });
      const first = "sent" in delivery ? delivery.sent[0] : undefined;
      if (typeof first === "string") delivered = { id: first, network: first.includes(":") ? first.slice(0, first.indexOf(":")) : first };
    }
    const pushed: NewsPush = {
      story: p.view.story, decision: p.decision, judged: p.judged, alertId: p.id, pass, ...(urgent ? { urgent: true as const } : {}), text, delivered,
      ...(held === undefined ? {} : { held }), summaries: p.summaries, sourceIds: p.view.sourceIds,
    };
    try {
      deps.onPushed?.(pushed);
    } catch (err) {
      deps.fail("news pushed", err);
    }
  }

  /** The job of a story opened: its story record, its push (or its hold), and the batch's candidates in it. */
  async function openJob(send: OpenSend, price: Price, ctx: PollCtx): Promise<void> {
    if (stopped) return;
    const flags = await flagsOf(ctx.at);
    if (stopped) return;
    const { c, story, shape, mates } = send;
    const id = alertId();
    const held = holdOf(flags, ctx, id, story.about === "market");
    const itemRecords = [
      itemRecord(c, held === undefined ? "push" : "held", { story: story.id, ...(held === undefined ? {} : { reason: held }) }, ctx.at),
      ...mates.map((m) => itemRecord(m, "same", { story: story.id }, ctx.at)),
    ];
    const view = storyNow(story.id, [story, ...itemRecords], ctx.at)!;
    const cands = [c, ...mates];
    const { stamps, items } = sourcesOf(cands);
    const summaries = summariesOf(cands);
    const judged = story.judged !== false;
    const base = { sources: stamps, age: ageOf(c), price: price.line };
    let message: NewsMessage;
    if (shape === "push") {
      const briefWord = briefWordOf({ story: view.story, decision: "push", judged, ...(held === undefined ? {} : { held }), summaries });
      /* a follow with no price: the brief's word joins its mark, the last line */
      const last = price.mark === true ? { price: markLine(price.line, briefWord), briefWord: null } : { briefWord };
      message = { kind: "push", label: story.label, category: story.category, certainty: story.certainty, line: story.line, ...base, ...last };
    } else if (shape === "market") message = { kind: "market", certainty: story.certainty, line: story.line, ...(send.why === undefined ? {} : { why: send.why }), ...base };
    else message = { kind: "unjudged", label: story.label, title: story.line, ...base };
    const text = newsText(message, ctx.at);
    await finish({ ctx, story, opens: true, view, decision: "push", judged, id, held, text, line: story.line, items, price, itemRecords, summaries });
  }

  /** The job of an update: held past three a story an ET date, else its update (or its hold) as a reply to the
   * story's first push. */
  async function updateJob(send: UpdateSend, price: Price, ctx: PollCtx): Promise<void> {
    if (stopped) return;
    const { c, fact } = send;
    const story = storyRecordOf(send.story);
    if (story === undefined) {
      deps.fail("news update", `story ${send.story} is not in news.jsonl`);
      write(itemRecord(c, "skip", { reason: JUDGE_MISSING }, ctx.at));
      return;
    }
    const date = etDate(new Date(ctx.at));
    if (updatesToday(day, story.id, date) >= NEWS_UPDATES_PER_DAY) {
      write(itemRecord(c, "held", { story: story.id, reason: PAST_UPDATES, fact }, ctx.at));
      return;
    }
    const flags = await flagsOf(ctx.at);
    if (stopped) return;
    const id = alertId();
    const held = holdOf(flags, ctx, id, story.about === "market");
    /* it counts toward the story's three when it reaches the phone, now or in the catch-up, as a restart reads it */
    if (updateCounts(held === undefined ? { decision: "send" } : { decision: "suppressed", suppressed: held })) noteUpdate(day, story.id, date);
    const previous = lastSentOf(story);
    const itemRecords = [itemRecord(c, held === undefined ? "update" : "held", { story: story.id, ...(held === undefined ? {} : { reason: held }), fact }, ctx.at)];
    const view = storyNow(story.id, itemRecords, ctx.at)!;
    const { stamps, items } = sourcesOf([c]);
    const summaries = summariesOf([c]);
    const briefWord = story.about === "market" ? null : briefWordOf({ story: view.story, decision: "update", judged: true, ...(held === undefined ? {} : { held }), summaries });
    const last = price.mark === true ? { price: markLine(price.line, briefWord), briefWord: null } : { price: price.line, briefWord };
    const text = newsText({ kind: "update", label: story.label, category: story.category, line: send.line, previous, sources: stamps, age: ageOf(c), ...last }, ctx.at);
    const replyTo = firstMessageOf(story.id);
    await finish({ ctx, story, view, decision: "update", judged: true, id, held, text, line: send.line, items, price, itemRecords, summaries, ...(replyTo === undefined ? {} : { replyTo }) });
  }

  /** A send prepared off the chain - its price, the poll's window - then its job on it. */
  async function queueSend(send: Send, ctx: PollCtx): Promise<void> {
    const price = await priceOf(send.kind === "open" ? send.story.about : send.about, ctx.at);
    if (stopped) return;
    ctx.quiet ??= await ctx.quietOnce();
    if (stopped) return;
    void onChain(async () => {
      try {
        await (send.kind === "open" ? openJob(send, price, ctx) : updateJob(send, price, ctx));
      } catch (err) {
        abandon("news send", candidatesOf(send), err, ctx.at);
      }
    });
  }

  /** The candidates a send records: its own, and an opened story's batch-mates. */
  const candidatesOf = (send: Send): Candidate[] => (send.kind === "open" ? [send.c, ...send.mates] : [send.c]);

  /* ---------- the cursor ---------- */

  /** The cursor after `answer`, held back to before the oldest candidate still queued (to 0 for one of an earlier
   * epoch), written once `news.jsonl` has the poll's records: one job after the poll's jobs. */
  function queueCursor(answer: BusAnswer): Promise<void> {
    let next = answer.next;
    for (const c of [...queue.names, ...queue.market]) next = Math.min(next, c.epoch === answer.epoch ? c.item.seq - 1 : 0);
    const cursor: NewsCursor = { epoch: answer.epoch, next: Math.max(0, next) };
    return onChain(async () => {
      if (stopped) return;
      await newsFile.settled();
      const text = `${cursor.epoch}:${cursor.next}`;
      if (text === cursorWritten) return;
      try {
        await writeCursor(home, cursor);
        cursorWritten = text;
      } catch (err) {
        deps.fail("news cursor", err);
      }
    });
  }

  /* ---------- the poll ---------- */

  /** At the first poll of an ET date: the keys of the lines said on earlier dates, and the stories' update counts of
   * earlier dates, dropped - neither is read again, and a long run would only grow them. */
  function turnDate(at: number): void {
    const date = etDate(new Date(at));
    if (date === pollDate) return;
    pollDate = date;
    for (const key of [...said]) if (!key.endsWith(`:${date}`)) said.delete(key);
    for (const [story, u] of [...day.updates]) if (u.date !== date) day.updates.delete(story);
  }

  async function poll(at: number, rule: NewsRule): Promise<void> {
    /* the quiet window, read at most once a poll: by the first of its own lines owed and its sends to ask */
    let quietRead: Promise<QuietRead> | undefined;
    const quietOnce = (): Promise<QuietRead> => (quietRead ??= readQuiet());
    if (!ledgerRead && !(await readLedger(at, quietOnce))) return;
    if (stopped) return;
    turnDate(at);
    prune(at);
    lastPollAt = iso(at);
    const built = await namesFor(at, rule);
    if (built === undefined || stopped) return;
    const before = names;
    names = built.names;
    /* a follows read that failed knows no follow: the keys known stay as they were */
    const fresh = built.followsRead ? newFollowKeys(before) : [];
    let answer = await readBus(at, busSymbols(names), fresh.length > 0, quietOnce);
    if (stopped) return;
    /* a seed read that failed: one failure line, its reason readBus's (a read from 0 that keeps failing while the reads
     * after the position answer is never silent); the poll reads on after its position, every other name served, and
     * the keys stay new */
    const seededKeys = answer === undefined ? [] : fresh;
    if (answer === undefined && fresh.length > 0) {
      deps.fail("news seed", bus);
      answer = await readBus(at, busSymbols(names), false, quietOnce);
    }
    if (answer === undefined || stopped) return;
    firstAnswerAt ??= at;
    sightItems(answer, rule, at, seedOf(seededKeys, answer, at));
    readFrom = { epoch: answer.epoch, next: answer.next };
    heardFrom(answer, at);
    if (built.followsRead) noteFollowKeys(fresh.filter((k) => !seededKeys.includes(k)));
    /* seeding lasts while a source still reads its first page, NEWS_SEED_WAIT_MS at most: each answer meanwhile is
     * seeded and writes no cursor, so a restart seeds again; the answer that ends it is seeded too, and the cursor follows */
    if (seeding) {
      if (stillReading(answer) && at - firstAnswerAt < NEWS_SEED_WAIT_MS) return;
      seeding = false;
    }
    const ctx: PollCtx = { at, rule, whole: built.whole, quietOnce };
    for (const send of await judgeBatches(ctx)) {
      if (stopped) return;
      try {
        await queueSend(send, ctx);
      } catch (err) {
        abandon("news send", candidatesOf(send), err, at);
      }
    }
    if (stopped) return;
    await untilStopped(queueCursor(answer));
    await events.settled();
  }

  /* ---------- the catch-up and the cap's line ---------- */

  const sendsInHour = (at: number): number => day.sends.filter((s) => at - s.t < HOUR_MS).length;

  /** The catch-up check: the window read, and when the catch-up is due, its job. */
  async function catchUpCheck(at: number): Promise<void> {
    const quiet = await readQuiet();
    if (stopped) return;
    const held = heldForCatchUp(keptAlerts(), records, at);
    if (!catchUpDue({ held: held.length, quiet, now: at, ...(lastTry === undefined ? {} : { lastTry }) })) return;
    await untilStopped(onChain(() => catchUpJob(at)));
  }

  /** The catch-up: dropped under OFF or MUTE; waiting while the cap's hour is full; else sent and recorded. */
  async function catchUpJob(at: number): Promise<void> {
    if (stopped) return;
    const flags = await flagsOf(at);
    if (stopped) return;
    const held = heldForCatchUp(keptAlerts(), records, at);
    if (held.length === 0) return;
    const base = { t: iso(at), kind: "catch-up" as const, id: catchUpId(), alerts: held.flatMap((h) => h.alerts), stories: held.map((h) => h.story) };
    if (flags.off || flags.muted) {
      write({ ...base, dropped: flags.off ? "off" : "muted" });
      return;
    }
    if (sendsInHour(at) >= NEWS_PER_HOUR) return;
    lastTry = { at };
    /* the invitation when the rule in force says brief and a held story is about a name: a reply under it asks for the
     * full analysis */
    const invite = briefOn() && held.some((h) => h.label !== NEWS_MARKET_LABEL);
    const text = catchUpText(held, at, invite ? { tail: NEWS_BRIEF_INVITE } : undefined);
    let delivery: DeliverResult;
    try {
      delivery = await deps.deliver(text, { kind: "alert" });
    } catch (err) {
      delivery = { undelivered: `send failed: ${errText(err)}` };
    }
    if (!("undelivered" in delivery)) countSend(day, at);
    write({ ...base, delivery });
    if ("undelivered" in delivery) return;
    const lines = catchUpLines(held, at);
    noteLine({ kind: "alert", alert: base.id, symbol: "news", label: "news catch-up", text: catchUpNote(text, lines) });
    /* the ids it went out as, for a reply's context in the watch: none for one queued with no id */
    const sent = "sent" in delivery ? delivery.sent : [];
    if (sent.length === 0 || deps.caughtUp === undefined) return;
    try {
      deps.caughtUp({ sent, text: `${text}\n\n${lines.ids.join("\n")}` });
    } catch (err) {
      deps.fail("news caught up", err);
    }
  }

  /** Whether the rule in force says `brief` (what the status's `brief` reports); a rule that cannot be read does not. */
  function briefOn(): boolean {
    try {
      return deps.rule()?.brief === true;
    } catch (err) {
      deps.fail("news rule", err);
      return false;
    }
  }

  /** Each held story's two note lines (src/news-brief.ts `newsNoteLines`), in the catch-up text's order - oldest first,
   * a time `Date` cannot read first, as src/news-text.ts `catchUpText` lists them: its id line, and its sources line or,
   * for a story the records no longer hold, {@link STORY_GONE}. */
  function catchUpLines(held: readonly HeldStory[], at: number): { ids: string[]; sources: string[] } {
    const views = storiesWithSourceIdsOf(records, NEWS_STORY_WINDOW_MS, at);
    const ms = (t: string): number => (Number.isNaN(Date.parse(t)) ? Number.NEGATIVE_INFINITY : Date.parse(t));
    const oldest = [...held].sort((a, b) => (ms(a.t) === ms(b.t) ? 0 : ms(a.t) - ms(b.t)));
    const ids: string[] = [];
    const sources: string[] = [];
    for (const h of oldest) {
      const view = views.find((v) => v.story.id === h.story)?.story;
      const [id, links] = newsNoteLines(view ?? { id: h.story, sources: [] }).split("\n");
      ids.push(id!);
      sources.push(view === undefined ? STORY_GONE : links!);
    }
    return { ids, sources };
  }

  /** The catch-up as gravit's conversation notes it (the rule the brief's note keeps, A29): its text; then every held
   * story's id line, which no cut may take; then the stories' sources lines in the same order while the whole stays
   * within {@link NEWS_NOTE_MAX}, those of the last stories left out past it, with one line saying how many and where
   * they are. */
  function catchUpNote(text: string, lines: { ids: string[]; sources: string[] }): string {
    const n = lines.sources.length;
    const noteOf = (kept: number): string => [
      text,
      lines.ids.join("\n"),
      [...lines.sources.slice(0, kept), ...(kept < n ? [sourcesLeftOut(n - kept)] : [])].join("\n"),
    ].join("\n\n");
    for (let kept = n; kept > 0; kept--) {
      const note = noteOf(kept);
      if (note.length <= NEWS_NOTE_MAX) return note;
    }
    return noteOf(0);
  }

  /** The cap's line: the held alerts as one line, or dropped under OFF or MUTE. */
  function capLine(at: number): void {
    const ids = takeNewsBatch(day);
    if (ids.length === 0) return;
    track(untilStopped(onChain(async () => {
      if (stopped) return;
      const flags = await flagsOf(at);
      if (stopped) return;
      const base = { t: iso(at), kind: "news-batch" as const, id: newsBatchId(), alerts: ids };
      if (flags.off || flags.muted) {
        write({ ...base, dropped: flags.off ? "off" : "muted" });
        return;
      }
      const urgent = keptAlerts().some((r) => r.kind === "alert" && ids.includes(r.id) && r.urgent === true);
      let delivery: DeliverResult;
      try {
        delivery = await deps.deliver(newsBatchLine(ids.length), { kind: urgent ? "urgent" : "alert" });
      } catch (err) {
        delivery = { undelivered: `send failed: ${errText(err)}` };
      }
      write({ ...base, delivery });
    })));
  }

  /* ---------- the step ---------- */

  const step: NewsStep = {
    tick(at) {
      if (stopped) return;
      try {
        const rule = deps.rule();
        if (rule === null || !alertsKnown) return;
        if (!polling && (lastPollStart === undefined || at - lastPollStart >= NEWS_POLL_MS)) {
          polling = true;
          lastPollStart = at;
          track(poll(at, rule).finally(() => { polling = false; }));
        }
        if (newsBatchDue(day, at)) capLine(at);
        if (ledgerRead && !checking && (lastCatchUpCheck === undefined || at - lastCatchUpCheck >= CATCH_UP_CHECK_MS) && heldForCatchUp(keptAlerts(), records, at).length > 0) {
          checking = true;
          lastCatchUpCheck = at;
          track(catchUpCheck(at).finally(() => { checking = false; }));
        }
      } catch (err) {
        deps.fail("news tick", err);
      }
    },
    rebuild(read, at) {
      const news = new Set<string>();
      for (const r of read) if (isAlertRecord(r) && r.kind === "alert" && r.key.startsWith("news:")) news.add(r.id);
      alertRecords = read.filter((r): r is AlertHit | AlertDelivered => isAlertRecord(r) && (r.kind === "alert" || r.kind === "delivered") && news.has(r.id));
      alertsKnown = true;
      if (ledgerRead) day = rebuildNewsDay(keptAlerts(), records, at);
      /* plan 4: the briefs' count of the day from the same kept alerts; nothing the hook does reaches the step */
      if (deps.rebuilt !== undefined) {
        try {
          const back: unknown = deps.rebuilt([...keptAlerts()]);
          if (back instanceof Promise) back.catch((err: unknown) => { deps.fail("news rebuilt", err); });
        } catch (err) {
          deps.fail("news rebuilt", err);
        }
      }
    },
    delivered(r) {
      try {
        if (alertRecords.some((a) => a.kind === "alert" && a.id === r.id)) alertRecords.push(r);
      } catch (err) {
        deps.fail("news delivered", err);
      }
    },
    status() {
      let rule: NewsRule | null = null;
      try {
        rule = deps.rule();
      } catch (err) {
        deps.fail("news rule", err);
      }
      /* each name's last line sent, by its key, over the stories the step keeps: src/news-ledger.ts' one reading of it */
      return newsStatusOf({
        rule, names: rule === null ? [] : names, last: lastSentByAbout(records, NEWS_STORY_WINDOW_MS, clock.now()), bus, sources,
        ...(lastPollAt === undefined ? {} : { lastPollAt }),
        queued: { names: queue.names.length, market: queue.market.length },
        ...(budget === undefined ? {} : { budget }),
        ...(ledgerError === undefined ? {} : { ledgerError }),
        ...(namesError === undefined ? {} : { namesError }),
      });
    },
    dispose() {
      if (stopped) return;
      stopped = true;
      abort.abort(new Error("the face shut down"));
    },
    async settled() {
      while (flights.size > 0) await Promise.allSettled([...flights]);
      await newsFile.settled();
      await events.settled();
    },
  };
  memories.set(step, () => ({ said: [...said], updates: [...day.updates].map(([story, u]) => ({ story, date: u.date, n: u.n })) }));
  return step;
}
