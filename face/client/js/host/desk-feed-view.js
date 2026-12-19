// face/client/js/host/desk-feed-view.js — the Desk Feed's cards in words (desk-feed plan 3 Task 3, spec 2026-11-23 §6): the
// page's state from the deskPage.feed slice (host/desk-feed.js) — its status, chips, days of cards, the pill over the
// arrivals, Earlier's key — and each item of GET /data/desk/feed (src/desk-feed.ts FeedItem) as a card: where an alert went
// (R5), a check's outcome (R6), its moves and marks (R7), the rule lines (R8), the fold line (R9), and the sources' rows; and
// a followed story's news card (followed-news plan 4 Task 11): its push, its story's line and sources, its updates and its
// news brief. Text from the wire (gravit's words, the ledgers', a page's outlet and title, a routine's name, a story's line
// and label) is passed as written, for the renderer to escape. A link only for http: or https:, a picture only from
// /data/desk/media/<32 hex>. Pure: no DOM, no store.
import { t, tn, sayOf } from '../i18n/words.js';
import { etDay } from '../time.js';
import { etWhen } from './desk-view.js';
import { NETWORKS } from './identity-view.js';
import { localPrice } from '../market-fmt.js';
import { heldWord } from './desk-page-view.js';
import { pictureSrc, isUnseen } from './desk-feed-items.js';

const MINUS = '−';   // the minus sign, U+2212
const SHOWN_SOURCES = 3;

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const records = v => (Array.isArray(v) ? v.filter(isRecord) : []);
const str = v => (typeof v === 'string' ? v : '');
const finite = v => typeof v === 'number' && Number.isFinite(v);
// HH:MM on New York's clock with ET, or '' for no time
const etTime = iso => (Number.isFinite(Date.parse(iso)) ? t('desk.et', { time: etWhen(iso, Date.parse(iso)) }) : '');
const networkName = net => Object.fromEntries(NETWORKS)[net] ?? null;
// a news card: an alert item carrying its story (src/desk-feed.ts FeedNews)
const isNews = it => it?.kind === 'alert' && isRecord(it.news);
// the names a card is filed under: a news card's its story's label (a ticker, a follow's name, the market-wide label), never
// its row's
const symbolsOf = it => (isNews(it) ? [str(it.news.label)].filter(Boolean) : it.kind === 'alert' ? records(it.alerts).map(r => str(r.symbol)).filter(Boolean) : []);

/** A move as the card shows it: two decimals, the minus sign for a fall and `+` for a rise, both read from the value as
 *  rounded (−0.001 is `0.00%`), and `up` or `down`; null for no number. */
export function moveTextOf(pct) {
  if (!finite(pct)) return null;
  const shown = Number(pct.toFixed(2));
  const sign = shown < 0 ? MINUS : shown > 0 ? '+' : '';
  return { text: `${sign}${Math.abs(shown).toFixed(2)}%`, dir: shown < 0 ? 'down' : 'up' };
}

/** A market's page for a row's symbol: a US share's, an A share's, else none. */
export function marketHrefOf(market, symbol) {
  const sym = str(symbol);
  if (!sym) return null;
  if (market === 'us') return `#/markets/stock:${encodeURIComponent(sym)}`;
  if (market === 'cn') return `#/markets/cn:${encodeURIComponent(sym)}`;
  return null;
}

/** Where an alert went (R5), `{ text, tone }`: a news row held for quiet hours that the morning's catch-up brought (the wire's
 *  `caughtUp`, the final review's I3) sent in the catch-up, in the sent tone; held back (why the watch held it, when it says),
 *  else sent (to its network), queued, sending (pending) or undelivered. */
export function wentOf(row) {
  if (isRecord(row) && row.caughtUp === true && row.held === 'quiet') return { text: t('desk.feed.caughtUp'), tone: 'dim' };
  if (row?.delivery === 'held' || (isRecord(row) && row.held !== undefined)) {
    const why = heldWord(str(row.held));
    return { text: why ? t('desk.feed.heldFor', { why }) : t('desk.feed.held'), tone: 'held' };
  }
  switch (row?.delivery) {
    case 'sent': {
      const network = networkName(row.network);
      return { text: network ? t('desk.feed.sentTo', { network }) : t('desk.feed.sent'), tone: 'dim' };
    }
    case 'queued': return { text: t('desk.feed.queued'), tone: 'held' };
    case 'pending': return { text: t('desk.feed.sending'), tone: 'dim' };
    case 'undelivered': return { text: t('desk.row.undelivered'), tone: 'warn' };
    default: return { text: str(row?.delivery), tone: 'dim' };
  }
}

/** A check's outcome as its word where the headline goes (R6): null for one that ended with gravit's answer (or no reason). */
export function outcomeWordOf(reason) {
  if (!isRecord(reason)) return null;
  switch (reason.outcome) {
    case 'ended': return null;
    case 'no-text': return t('desk.feed.outcomeNoText');
    case 'timed-out': return t('desk.feed.outcomeTimedOut');
    case 'refused': return t('desk.feed.outcomeRefused');
    case 'cancelled': return t('desk.feed.outcomeCancelled');
    case 'failed': return t('desk.feed.outcomeFailed');
    case 'restart': return t('desk.feed.outcomeRestart');
    default: return t('desk.feed.outcomeOther');
  }
}

/** An alert card's rule lines (R8): one per distinct rule of its move and gap rows, `Rule: <label> · ±<threshold>% move|gap`,
 *  the label alone with no threshold; none for a level, a filing or a report. */
export function ruleLinesOf(item) {
  if (item?.kind !== 'alert') return [];
  const lines = [];
  for (const r of records(item.alerts)) {
    if (r.kind !== 'move' && r.kind !== 'gap') continue;
    const label = str(r.label);
    if (!label) continue;
    const what = !finite(r.threshold) ? '' : r.kind === 'gap' ? t('desk.rule.gap', { pct: r.threshold }) : t('desk.rule.move', { pct: r.threshold });
    const rule = what ? `${label} · ${what}` : label; // words-order: a rule's label and its threshold under the visual separator
    const line = t('desk.feed.rule', { rule });
    if (!lines.includes(line)) lines.push(line);
  }
  return lines;
}

// a source's link: only one that parses as http: or https:
function linkOf(url) {
  if (typeof url !== 'string' || url === '') return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

/** A card's sources as rows: its first three, all of them `open`; `more` the key that shows the rest or folds them back, none
 *  for three or fewer. A row's `href` only for an http(s) link, `host` the wire's or the link's, `meta` the outlet and its time
 *  as written, `title` as written, and `picture` only from a stored picture's id, its `index` counting the card's pictures
 *  across all its sources (the lightbox's order). */
export function sourceRowsOf(sources, { open = false } = {}) {
  const all = records(sources);
  let pictures = 0;
  const rows = all.map(s => {
    const link = linkOf(s.url);
    const outlet = str(s.outlet);
    const title = str(s.title);
    const name = title || outlet;
    const src = pictureSrc(s.picture);
    return {
      href: link ? link.href : null,
      label: link ? t('desk.feed.openOriginal', { title: name }) : '',
      meta: str(s.time) ? `${outlet} · ${s.time}` : outlet,
      title,
      host: str(s.host) || (link ? link.hostname : null),
      picture: src ? { src, index: pictures++, label: t('desk.feed.openPicture', { title: name }), alt: name } : null,
    };
  });
  const more = all.length <= SHOWN_SOURCES ? null
    : { label: open ? t('desk.feed.fewerSources') : t('desk.feed.moreSources', { n: all.length - SHOWN_SOURCES }), expanded: open };
  return { rows: open ? rows : rows.slice(0, SHOWN_SOURCES), more };
}

const sessionWord = s => (s === 'pre' ? t('analog.timing.pre') : s === 'post' ? t('analog.timing.post') : null);
// a row's mark in the move's place: a level's label and threshold, a filing's form
const markOf = r => (r.kind === 'level' ? (finite(r.threshold) ? `${str(r.label)} ${r.threshold}` : str(r.label)) : r.kind === 'filing' ? str(r.label) : null);
const sameWord = (a, b) => a.text === b.text && a.tone === b.tone;

function alertCard(item, { unseen, open, sourcesOpen, ask }) {
  const rows = records(item.alerts);
  const words = rows.map(wentOf);
  const shared = words.length > 0 && words.every(w => sameWord(w, words[0]));
  const pending = item.pending === true;
  const reason = isRecord(item.reason) ? item.reason : null;
  const outcome = pending ? null : outcomeWordOf(reason);
  const ended = !pending && reason !== null && outcome === null;
  const went = shared ? [words[0]] : [];
  if (!pending && !reason) went.push({ text: t('desk.row.noReason'), tone: 'warn' });
  const charts = [];
  for (const r of rows) {
    const href = marketHrefOf(r.market, r.symbol);
    if (href && !charts.some(c => c.href === href)) charts.push({ label: t('desk.feed.chart', { symbol: str(r.symbol) }), href });
  }
  const dir = isRecord(item.direction) ? item.direction : null;
  const peers = dir && Array.isArray(dir.peers) ? dir.peers.filter(p => typeof p === 'string' && p) : [];
  const folded = isRecord(item.folded) && finite(item.folded.count) && item.folded.count > 0
    ? tn('desk.feed.folded', item.folded.count, { time: etTime(item.folded.lastT) }) : null;
  return {
    kind: 'alert', id: item.id, kindWord: t('desk.feed.alert'), time: etTime(item.t), unseen, went,
    rows: rows.map((r, i) => {
      const mark = markOf(r);
      return {
        symbol: str(r.symbol), href: marketHrefOf(r.market, r.symbol), move: mark === null ? moveTextOf(r.movePct) : null, mark,
        price: finite(r.price) ? localPrice(r.price) : null, session: sessionWord(r.session), went: shared ? null : words[i],
        cause: str(r.cause) || null,
      };
    }),
    checking: pending, outcome,
    headline: ended ? str(reason.headline) : null,
    basis: ended && typeof reason.basis === 'string' ? reason.basis : null,
    readThrough: dir ? {
      chip: `${t('desk.feed.readThrough')} · ${peers.length ? peers.join(t('common.list.sep')) : t('desk.feed.noDirection')}`, // words-order: a chip's name and its peers under the visual separator
      logic: str(dir.logic), verdict: str(dir.verdict),
    } : null,
    sources: sourceRowsOf(reason?.sources, { open: sourcesOpen }), open,
    more: {
      text: ended ? str(reason.text) : null,
      rules: ruleLinesOf(item),
      pages: reason && finite(reason.pages) && reason.pages > 0 ? tn('desk.feed.pages', reason.pages) : null,
      cut: ended && reason.cut === true ? t('desk.feed.cut') : null,
      session: reason && str(reason.sessionId) ? `#/history/${encodeURIComponent(reason.sessionId)}` : null,
    },
    folded, charts, ask,
  };
}

// what a market-wide story is about (src/desk-feed.ts FeedNews.about), and how a follow's id starts (src/follow-shape.ts)
const MARKET_WIDE = 'market';
const FOLLOW_ID = 'f_';

// the US ticker a news card's story is about, for its market page: none for a market-wide story or a follow's id (a follow
// with no US listing). The push row's market and symbol make no link: its symbol is the story's label, its market always us
const tickerOf = about => (about !== '' && about !== MARKET_WIDE && !about.startsWith(FOLLOW_ID) ? about : null);

// the brief's own sources part (read out of its text on the server) as the brief wrote it: its head as written (the wire's
// `sourcesHead`, none when it wrote none), then a line a source, `<outlet> <time> · <title>` (no title, no ` · <title>`), the
// whole line a link only for http(s); null for no source
function briefSourcesOf(reason) {
  const lines = records(reason.sources).flatMap(s => {
    const link = linkOf(s.url);
    const text = [[str(s.outlet), str(s.time)].filter(Boolean).join(' '), str(s.title)].filter(Boolean).join(' · '); // words-order: a source's outlet and time, then its title, as the brief writes them
    return text ? [{ text, href: link ? link.href : null }] : [];
  });
  return lines.length ? { head: str(reason.sourcesHead) || null, lines } : null;
}

// a news card (followed-news plan 4 Task 11, the approved boards): the push's kind, time and delivery word; the story's label,
// `category · certainty` (the certainty alone for a market-wide story, A19; Not judged by gravit for a push without a judgment
// instead) and the price at the push; the story's line, how late it was pushed, the brief's first line (or gravit writing it,
// or the word that it did not come), each update a row with its own word, the story's sources at New York's HH:MM; More the
// brief after its first line, its own sources part as it wrote it before the face's invitation, and its session - none when
// it holds nothing. Never "no reason": a market-wide or unpromised push has no brief by design
function newsCard(item, { unseen, open, sourcesOpen, ask }) {
  const n = item.news;
  const row = records(item.alerts)[0] ?? null;
  const pending = item.pending === true;
  const reason = isRecord(item.reason) ? item.reason : null;
  const ended = !pending && reason !== null && reason.outcome === 'ended';
  // a promise the phone got whose brief never came: no record, and the push sent (past pending) or waiting in the Account's
  // queue - never one still sending, held or undelivered, nor one a replay sent without its promise (the wire's `promised`)
  const unkept = !pending && reason === null && row?.promised === true && (row.delivery === 'sent' || row.delivery === 'queued');
  const about = str(n.about);
  const ticker = tickerOf(about);
  const href = ticker ? marketHrefOf('us', ticker) : null;
  const judged = n.judged !== false;
  const head = !judged ? null : about === MARKET_WIDE ? str(n.certainty) || null
    : [str(n.category), str(n.certainty)].filter(Boolean).join(' · ') || null; // words-order: the wire's category and certainty under the visual separator
  // the brief after its first line (a basis the reader took out of it first); its last line the face's invitation, which
  // src/annotator.ts adds last, unless the text was cut at the record's limit
  const lines = ended ? [typeof reason.basis === 'string' ? reason.basis : '', str(reason.text)].filter(Boolean).join('\n').split('\n') : [];
  const invite = ended && reason.cut !== true && lines.length > 0 ? lines.pop() : null;
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  const more = {
    text: lines.join('\n') || null,
    sources: ended ? briefSourcesOf(reason) : null,
    invite: invite || null,
    pages: reason && finite(reason.pages) && reason.pages > 0 ? tn('desk.feed.pages', reason.pages) : null,
    cut: ended && reason.cut === true ? t('desk.feed.cut') : null,
    session: reason && str(reason.sessionId) ? `#/history/${encodeURIComponent(reason.sessionId)}` : null,
  };
  return {
    kind: 'news', id: item.id, kindWord: t('desk.feed.news'), time: etTime(item.t), unseen, went: row ? [wentOf(row)] : [],
    symbol: str(n.label), href, head, unjudged: !judged, price: row && finite(row.price) ? localPrice(row.price) : null,
    line: str(n.line), late: finite(n.late) && n.late > 0 ? tn('desk.feed.late', n.late) : null,
    briefing: pending, outcome: (!pending && reason !== null && !ended) || unkept ? t('desk.feed.briefFailed') : null,
    headline: ended ? str(reason.headline) : null,
    updates: records(n.updates).map(u => ({ time: etTime(u.t), line: str(u.line), went: wentOf(u) })),
    sources: sourceRowsOf(records(n.sources).map(s => ({ ...s, time: etTime(s.time) })), { open: sourcesOpen }), open,
    more: Object.values(more).some(v => v !== null) ? more : null,
    charts: href ? [{ label: t('desk.feed.chart', { symbol: ticker }), href }] : [], ask,
  };
}

function reportCard(item, { unseen, open, sourcesOpen, ask }) {
  const earlier = records(item.earlier);
  return {
    kind: 'report', id: item.id, kindWord: t('desk.feed.report'), time: etTime(item.updatedAt), unseen,
    name: str(item.routine?.name), runs: tn('desk.feed.runs', earlier.length + 1), headline: str(item.headline),
    sources: sourceRowsOf(item.sources, { open: sourcesOpen }), open, body: str(item.body),
    earlier: earlier.map(e => ({ time: etTime(e.t), headline: str(e.headline) })), ask,
  };
}

export const QUOTE_MAX = 200;
const oneLine = v => str(v).replace(/\s+/g, ' ').trim();

/** The line Ask gravit quotes (R10): `> NVDA −5.11% · 09:58 ET · <headline>`, a pass naming every symbol with its move, a
 *  report `> <name> · <HH:MM> ET · <headline>`, a news card `> <label> · <HH:MM> ET · <the story's line>`; no headline part
 *  for an alert card with none (pending, or not ended). One line, its whitespace runs one space, at most QUOTE_MAX UTF-16
 *  units (cut by code point to at most one fewer, and `…`). The same bytes in either language. */
export function quoteLineOf(item) {
  const time = iso => (Number.isFinite(Date.parse(iso)) ? `${etWhen(iso, Date.parse(iso))} ET` : '');
  const parts = [];
  if (item?.kind === 'report') {
    parts.push(oneLine(item.routine?.name), time(item.updatedAt), oneLine(item.headline));
  } else if (isNews(item)) {
    parts.push(oneLine(item.news.label), time(item.t), oneLine(item.news.line));
  } else {
    const rows = records(item?.alerts).map(r => [oneLine(r.symbol), moveTextOf(r.movePct)?.text].filter(Boolean).join(' ')).filter(Boolean);
    const reason = isRecord(item?.reason) ? item.reason : null;
    parts.push(rows.join(', '), time(item?.t), item?.pending !== true && reason?.outcome === 'ended' ? oneLine(reason.headline) : '');
  }
  const line = `> ${parts.filter(Boolean).join(' · ')}`; // words-order: the quote's parts under the visual separator
  if (line.length <= QUOTE_MAX) return line;
  // cut by code point: a character written as two UTF-16 units (an emoji) is never split, its half never left alone
  let cut = '';
  for (const ch of line) { if (cut.length + ch.length > QUOTE_MAX - 1) break; cut += ch; }
  return `${cut}…`;
}

/** An item of the Feed as its card: an alert's, a news card's (an alert item carrying its story) or a report's (see the
 *  module's head); `unseen`, `open`, `sourcesOpen` and `ask` as the page's state has them. */
export function cardOf(item, { unseen = false, open = false, sourcesOpen = false, ask = false } = {}) {
  const ui = { unseen: unseen === true, open: open === true, sourcesOpen: sourcesOpen === true, ask: ask === true };
  return item?.kind === 'report' ? reportCard(item, ui) : isNews(item) ? newsCard(item, ui) : alertCard(item, ui);
}

const markFor = (feed, { onFeed = true, seen = null } = {}) => (onFeed ? feed.mark : seen);

/** The Desk's badge: the cards carrying a dot (against this visit's mark on the Feed, `seen` — state.feedSeen — elsewhere)
 *  plus the arrivals waiting behind the pill; none with no mark (a first visit). */
export function feedBadgeOf(feed, opts = {}) {
  const mark = markFor(feed, opts);
  if (mark == null) return 0;
  const cleared = isRecord(feed?.cleared) ? feed.cleared : {};
  const items = Array.isArray(feed?.items) ? feed.items : [];
  const arrived = Array.isArray(feed?.arrived) ? feed.arrived : [];
  return items.filter(it => isUnseen(it, mark, cleared)).length + arrived.length;
}

// the pill over the arrivals: their count, and the newest one's symbol, move and session when it is an alert
function pillOf(arrived) {
  if (arrived.length === 0) return null;
  const count = tn('desk.feed.newCount', arrived.length);
  const newest = arrived[0];
  const row = newest?.kind === 'alert' ? records(newest.alerts)[0] : null;
  if (!row) return count;
  const move = moveTextOf(row.movePct);
  const session = sessionWord(row.session);
  return [count, [str(row.symbol), move?.text, session].filter(Boolean).join(' ')].join(' · '); // words-order: the count, then the newest alert's facts under the visual separator
}

/** The Feed as the page draws it from the deskPage.feed slice: `status` loading (no read answered, none failed), failed
 *  (a failure with nothing held) or ready; `failure` the standing failure's words; `chips` All, Alerts (the price and filing
 *  cards), News (the news cards), Reports, then each name the items are filed under in order of appearance (`sym:<SYM>`: a
 *  row's symbol, a news card's label), a filter on a name no longer held read as All; `pill` over the arrivals; `days` the
 *  cards the filter shows under New York's day of their `t`; `empty` a ready Feed with no card shown; `earlier` Earlier's key
 *  while there is more and something held. `onFeed`: the dots read against this visit's mark, else against `seen`. */
export function feedViewOf(feed, { onFeed = true, seen = null, ask = false } = {}) {
  const items = Array.isArray(feed?.items) ? feed.items : [];
  const arrived = Array.isArray(feed?.arrived) ? feed.arrived : [];
  const failedRead = feed?.status === 'error';
  const status = failedRead && items.length === 0 ? 'failed' : feed?.at == null && !failedRead ? 'loading' : 'ready';
  const failure = feed?.message != null ? sayOf(feed.message) || t('desk.requestFailed') : failedRead ? t('desk.requestFailed') : null;

  const counts = new Map();
  for (const it of items) for (const sym of new Set(symbolsOf(it))) counts.set(sym, (counts.get(sym) ?? 0) + 1);
  const asked = str(feed?.filter) || 'all';
  const filter = ['all', 'alerts', 'news', 'reports'].includes(asked) || (asked.startsWith('sym:') && counts.has(asked.slice(4))) ? asked : 'all';
  const news = items.filter(isNews).length;
  const alerts = items.filter(it => it.kind === 'alert').length - news;
  const chips = [
    { id: 'all', label: t('desk.news.all'), count: items.length, on: filter === 'all' },
    { id: 'alerts', label: t('desk.feed.alerts'), count: alerts, on: filter === 'alerts' },
    { id: 'news', label: t('desk.feed.news'), count: news, on: filter === 'news' },
    { id: 'reports', label: t('desk.news.reports'), count: items.length - alerts - news, on: filter === 'reports' },
    ...[...counts].map(([sym, count]) => ({ id: `sym:${sym}`, label: sym, count, on: filter === `sym:${sym}` })),
  ];
  const shown = items.filter(it => filter === 'all' ? true : filter === 'alerts' ? it.kind === 'alert' && !isNews(it) : filter === 'news' ? isNews(it)
    : filter === 'reports' ? it.kind === 'report' : symbolsOf(it).includes(filter.slice(4)));

  const mark = markFor(feed ?? {}, { onFeed, seen });
  const cleared = isRecord(feed?.cleared) ? feed.cleared : {};
  const open = isRecord(feed?.open) ? feed.open : {};
  const sources = isRecord(feed?.sources) ? feed.sources : {};
  const days = [];
  for (const it of shown) {
    const head = etDay(it.t);
    const card = cardOf(it, { unseen: isUnseen(it, mark, cleared), open: open[it.id] === true, sourcesOpen: sources[it.id] === true, ask });
    if (days.length && days[days.length - 1].head === head) days[days.length - 1].cards.push(card);
    else days.push({ head, cards: [card] });
  }
  const e = isRecord(feed?.earlier) ? feed.earlier : {};
  return {
    status, failure, chips, pill: pillOf(arrived), days,
    empty: status === 'ready' && days.length === 0,
    earlier: feed?.more === true && items.length > 0
      ? { busy: e.status === 'loading', failure: e.status === 'error' ? sayOf(e.message) || t('desk.requestFailed') : null } : null,
  };
}
