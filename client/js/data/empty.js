// face/client/js/data/empty.js — the state the client boots into before the host answers: no conversations, a status line.
// Every slice a later stage's screen reads keeps its empty shape, so their render code still boots.
import { TRADE_KIND_IDS } from '../host/trade-view.js';
import { said } from '../i18n/words.js';

// one of the Memory screen's reads before it is read
const MEMORY_READ = Object.freeze({ status: 'idle', data: null, at: null, message: null, why: null });

export function emptyState() {
  return {
    theme: 'system',
    // the face's language, a code (i18n/langs.js); the table itself is words.js's, set before the store is made
    lang: 'en',
    // the text and code sizes in px and the two font families ('' the default), js/prefs.js
    textSize: 15,
    codeSize: 12,
    textFont: '',
    codeFont: '',
    route: { screen: 'messages', id: null },
    railCollapsed: false,
    // the gravit box open on the screens that show no conversation (host/sessions.js boxShown), a saved preference
    boxOpen: false,
    // the page × took off what the box sends (its hash, router.js toHash), or null; the chip is back on any other page; not a pref
    boxDetached: null,
    // the Feed item Ask gravit quoted into the box (one `> ` line), kept only on the Desk; not a pref
    boxQuote: null,
    // the narrow-screen list is an in-page disclosure, never a saved preference
    listOpen: false,
    // files are being dragged over the page: the drop overlay shows over a screen with a composer (plan 4)
    dropping: false,
    detailsOpen: false,
    settingsOpen: false,
    conversations: [],
    childRows: [],
    // a room member's trace by the answer it explains, under its conversation (host/traces.js)
    traces: {},
    channels: [],
    // the channels read has answered — listed, empty or failed (host/live.js): an old channel link naming none is then placed,
    // not waited on (reducers/messages.js landingOf)
    channelsRead: false,
    // the operator's images in the thread by attachment id: a data: URL, or null for one the host cannot give back (plan 4)
    thumbs: {},
    // the image open at full size over the page, { attachmentId, name } (its src is its thumb), or null (plan 4)
    lightbox: null,
    // the shortcut sheet over the page, { q } (its box's words), or null (keys.js; ⌘/ opens and closes it)
    shortcuts: null,
    bots: [],
    status: { line: said('status.connecting'), bad: false, connected: false },
    orphanGates: {},
    lastSeen: {},
    // the Desk Feed's seen mark (saved with the prefs): the latest updatedAt shown when the Feed was left, null before a first visit
    feedSeen: null,
    // Discover from the face (host/discover.js): the six listings, the gravit item, the skills read, its own line; a module
    // page's latest artifact by module (host/modules.js); the one roster its switches draw from (one-entry plan 4)
    discover: {
      query: '',
      shelves: Object.fromEntries(['abilities', 'plugins', 'modules', 'bots', 'agents', 'memory'].map(k => [k, { status: 'idle', data: null, at: null }])),
      gravit: { host: null, model: null, keys: null }, skills: {}, status: null, models: null, artifacts: {},
      roster: { status: 'idle', agents: [], bots: [] },
    },
    // the host's markets (host/markets.js) and the screen's own tab, region, form, source, open popover, sort and query (spec
    // 2026-11-19): the explore reads by tab (each with the query it was asked with; the Watchlist's the unscoped one) and the
    // search's, the quotes by 'venue|symbol', a page's candles by its key and compare rows by base, the
    // Account keys starred and what each old us:/crypto: star was found as; then the A shares — the cn list, their quotes by cn
    // id and that read's state, China's state as a provider, the search hits' prices
    markets: {
      tab: 'watchlist', region: 'us', form: '', source: 'main', open: null, sort: 'volume', q: '',
      sources: { status: 'idle', data: null, at: null },
      explore: {}, results: { status: 'idle', data: null, at: null },
      located: {},
      accountQuotes: {}, candles: {}, compare: {},
      // a stock page's event window by `<id>@<at>` (host/event-window.js): { status, data, at, message }
      event: {},
      watch: [], watchError: null, asked: {},
      watchlist: [], quotes: {}, providers: [], connection: 'idle', hitQuotes: {},
      // Stocks › China A's ranking read (explore?asset=stocks&region=cn), with the sort it was read for
      rank: { status: 'idle', data: null, at: null, sort: 'volume', message: null },
      // the market page on screen's four reads beside its price, by its key (plan 4a Task 4): `here` (the asset sheet), `book`,
      // `trades`, `funding` (a perpetual's) — each { status, data, at, message, freshAt }; dropped on leaving
      depth: {},
      // an option chain's page (spec 2026-11-22 §5.4): its read, by the query last asked (`underlying=…&venue=…[&expiry=…]`), and the
      // venue and expiry picked on it (null: the defaults); the option rows a search found (explore?q=…&form=option), by the query
      chain: { status: 'idle', query: null, data: null, at: null, message: null }, chainPick: null,
      optionHits: { q: '', crypto: null, stocks: null },
      // an index's quote on its page (spec 2026-11-22-markets-compute §5), by its key: { status, data, at, message }
      computeQuotes: {},
    },
    // the Account (host/account.js): its page with the sentence of its last refusal, its other reads, the history curve's
    // range, the Statement drawer, and the venue whose Details drawer is open (its id); and the connect sheet's reads — where
    // this account can connect, the kept paper books, the last key file's check with what it asked, a venue's reach; the Rules
    // tab's Guard press (plan 4a Task 5): in the air, said, or refused in the Account's words; the browser wallet's sends by key
    // (plan 4b Task 1)
    account: {
      status: 'idle', data: null, at: null, message: null,
      holdings: { status: 'idle', data: null, at: null },
      paper: { status: 'idle', data: null, at: null },
      history: { status: 'idle', data: null, at: null, range: '1d' },
      statement: { status: 'idle', data: null, at: null },
      agents: { status: 'idle', data: null, at: null },
      venuesHere: { status: 'idle', data: null, at: null, message: null },
      paperBooks: { status: 'idle', data: null, at: null, message: null },
      keyfile: { status: 'idle', data: null, at: null, message: null, asked: null },
      reach: { status: 'idle', data: null, at: null, message: null },
      guard: { status: 'idle', said: null, message: null },
      wallet: {},
      // the Money tab (plan 4b Task 2): Receive's addresses by row key, and a bridge's routes for the draft asked
      receive: {},
      routes: { asked: null, status: 'idle', data: null, message: null },
      // Earn (plan 4b Task 3): the products and what is in them, and what the last taken earn said
      earn: { status: 'idle', data: null, at: null, message: null, said: null },
      // the connect sheet's browser wallet (plan 4b Task 4): the wallets this page found, asked or signed for an address, or
      // refused in the wallet's or the Account's words; a venue's sign-in started from it, by its connector — starting, waiting
      // for the owner on the venue's page (`tab` false when no tab opened, so the venue's link is drawn instead), ready, failed,
      // run out; and Close to agents by venue: in the air, said, or refused in the Account's words
      connectWallet: { status: 'idle', wallets: [], wallet: '', address: '', message: null },
      signIn: { status: 'idle', connector: '', url: '', tab: false, state: '', message: null },
      closing: {},
      grantSaid: null,
      statementOpen: false,
      detailsVenue: null,
    },
    // Account › Identity (plan B1b): the account's identity read (host/account.js loadIdentity) with the sentence of its last
    // failure, the Connect Telegram sheets (Task 2) or null, the grid's unsaved ticks (a routing) or null, Details open
    identity: { status: 'idle', data: null, message: null, connect: null, draft: null, details: false },
    // the Account seat's standing (host/seat.js): /data/seat.json as read
    seat: { status: 'idle', data: null, at: null },
    // the desk's status (host/desk.js): /data/desk/status as last read, read while Markets shows; the sentence of the last failure
    desk: { status: 'idle', data: null, at: null, message: null },
    // the Desk page: the Routines column (host/desk-routines.js): /data/desk/routines as last read, read while the Desk shows, the
    // row open, the one asked to delete, a Test under way and a refused act's line by id; a routine card's refused answer by its
    // proposal's id (`limit` or `failed`), and its answer in flight
    deskPage: {
      routines: { status: 'idle', data: null, at: null, message: null }, rOpen: '', rAsk: '', rBusy: {}, rSaid: {}, pSaid: {}, pBusy: {},
      // the follows (host/desk-follows.js, followed-news plan 3 Task 9): /data/desk/follows as last read, read while the Desk or
      // Messages shows; a follow card's answer in flight and its refusal (`limit` or `failed`) by its proposal's id, and the cards
      // that arrived after the read on screen was taken, waiting for one taken after them; the Following list's Stop asked once
      // more, in flight and refused by the follow's id, and its sources head opened (Task 10)
      follows: { status: 'idle', data: null, at: null, message: null }, fpBusy: {}, fpSaid: {}, fpWait: {}, fAsk: '', fBusy: {}, fSaid: {}, fSources: false,
      // the Desk Feed (host/desk-feed.js): /data/desk/feed as held (items shown, arrivals waiting behind the pill and whether
      // they wait beyond a gap, more behind Earlier), the filter, the cards opened and their sources unfolded by id, the seen mark
      // of this visit and the dots cleared by id
      feed: { status: 'idle', items: [], arrived: [], gap: false, more: false, paged: false, at: null, message: null,
        earlier: { status: 'idle', message: null }, filter: 'all', open: {}, sources: {}, mark: null, cleared: {} } },
    // the Memory screen (host/memory-page.js): each of its four reads as last answered, read while the screen shows, with
    // the words of its last failure; the rows opened and the differences shown by id, the symbol the decisions are read for;
    // the owner's act open in its drawer (host/memory-acts.js): null, or { act, subject, words, status, show, prepared,
    // message, done } - status 'reading' | 'words' | 'preparing' | 'ready' | 'signing' | 'done' | 'refused'
    memoryPage: { lessons: { ...MEMORY_READ }, decisions: { ...MEMORY_READ }, waiting: { ...MEMORY_READ }, health: { ...MEMORY_READ }, open: {}, diff: {}, symbol: '', before: '', act: null },
    // the Desk's Memory strategies (host/desk-strategies.js, reducers/strategies.js): the list of cards and the record open
    // (by its name, and whether the source refused it as no strategy), each as last answered, with the words of its last
    // failure; the record's notes opened by id
    strategies: {
      list: { status: 'idle', data: null, at: null, message: null },
      record: { name: null, status: 'idle', data: null, at: null, message: null, missing: false },
      open: {},
    },
    // the list's search (host/search.js): the box, the content read's phase, its items
    search: { query: '', contentPhase: 'idle', content: [], hasMore: false },
    // the open conversation's background jobs (host/jobs.js): the one watched, its rows, the job open in Details, the finished
    // ids cleared by conversation; a job's output stays in host/jobs.js
    jobs: { convId: null, rows: [], open: null, cleared: {} },
    // the conversation's tasks (host/tasks.js): GET /data/tasks as last read — `off` when the face has no conversation, `failed`
    // keeping the last items — and the ids with a Stop or Continue in flight
    tasks: { status: 'loading', conversation: null, items: [], desk: { scheduled: [], lines: [] }, at: null, busy: [] },
    // the owner device (host/owner.js): whether this page signs for the Account, its key's id there, the Account's last
    // refusal to it, a pairing or sign-out in the air
    owner: { role: 'unknown', kid: '', refusal: null, busy: false },
    // Sell many's drawer (host/sell-many.js, plan 4b Task 3): reading, picking, reviewing, running, done — none open
    sellMany: null,
    // the owner sheet open (host/sheet.js): prepare, What you sign, sign — none open
    sheet: null,
    // Trade (host/trade.js): the kind it is on, the query, the kinds' picks reads by kind and the trade search's, the ticket
    // open (its market, side, venue, outcome), the last thing said
    trade: { kind: TRADE_KIND_IDS[0], q: '', picks: {}, results: { status: 'idle', data: null, at: null }, ticket: null, said: null },
    // a module card's Run sheet open (host/run-sheet.js), and the Runs this page sent by module: { sessionId, title, startedAt }
    runSheet: null,
    moduleRuns: {},
    // gravit's composed answers (host/lunhui.js): each run view by its key, each answer's own picks by its id, the stock drawer
    // open ({ key, code }: the opening answer's view key and the stock's code) or null
    lunhui: { views: {}, ui: {}, stock: null },
    // the event analog tables (host/analog.js): each task read by its id and each event view by its id
    analog: { tasks: {}, views: {} },
    edit: null,
    confirm: null,
  };
}
