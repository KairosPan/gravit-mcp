// The thread draws the kind table (spec 2026-10-19 §6) on host-shaped messages: text, tool, card, approval, question, receipt, refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMessage, renderThread, setMarkdown, chip, key, ticker, withTickers, thumbsNeeded, DESK_SUMMARY_MAX } from '../../client/js/render/thread.js';
import { emptyState } from '../../client/js/data/empty.js';
import { MIN } from '../../client/js/time.js';
import { sessionUri } from '../../client/js/composer/draft.js';
import { withTable } from '../../client/js/i18n/words.js';
import { ZH } from '../../client/js/i18n/zh.js';

const NOW = new Date(2026, 9, 19, 14, 7).getTime();
const state = emptyState();
const conv = (over = {}) => ({ id: 's1', title: 'T', kind: 'gravit', members: ['gravit'], memberSessions: [], channel: null, preset: 'gravit', running: false, live: true, updatedAt: 5, created: null, messages: [], loaded: true, preview: null, usage: null, thinking: null, lastSeen: 0, ...over });
const msg = (over = {}) => ({ id: 'e1', seq: 1, at: NOW, from: 'gravit', kind: 'text', text: 'hello', data: {}, ...over });
const gate = (kind, over = {}) => msg({ id: 'ev-1', seq: 1.5, kind, from: 'gravit', text: 'Your call: buy $10 of BTC/USD · market · paper-1', data: { eventId: 'ev-1', sessionId: 's1', toolName: 'mcp__account__portfolio_live_order', callId: 'c9', venue: 'paper-1', line: 'Account seat - mcp__account__portfolio_live_order: side=buy usd=10 symbol=BTC/USD venue=paper-1' }, ...over });

test("the operator's words are a blue bubble on the right, gravit's a grey one on the left, a system line is centred", () => {
  const you = renderMessage(msg({ from: 'you', text: 'hi there' }), conv(), state);
  assert.match(you, /class="msg you"/); assert.match(you, /bubble you/); assert.match(you, /hi there/);
  const g = renderMessage(msg(), conv(), state);
  assert.match(g, /class="msg left"/); assert.match(g, /bubble grey/); assert.doesNotMatch(g, /sender-name/);
  assert.equal(renderMessage(msg({ from: 'system', text: 'round 1 · settled' }), conv(), state), '<div class="sysline">round 1 · settled</div>');
});

test('an injected context row (a system message with a source) is a collapsed details headed by its source; a room line stays a centred line', () => {
  const ctx = renderMessage(msg({ from: 'system', text: 'AGENTS.md changed on disk.\n<system-reminder>…</system-reminder>', data: { source: 'plugin:fs-observation' } }), conv(), state);
  assert.match(ctx, /^<details class="sysline ctx"><summary>context · plugin:fs-observation<\/summary><pre>AGENTS\.md changed on disk\.\n&lt;system-reminder&gt;…&lt;\/system-reminder&gt;<\/pre><\/details>$/);
  assert.doesNotMatch(ctx, /open/, 'closed until the operator opens it');
  assert.equal(renderMessage(msg({ from: 'system', text: 'round 1 · settled', data: {} }), conv(), state), '<div class="sysline">round 1 · settled</div>');
});

test("the operator's bubble draws a conversation mention as a chip, and a file or bot reference as its text", () => {
  const text = `ask @news-scout about @strategies/a.md and @[估值 \\[v2\\] a\\\\b <x>](${sessionUri('s9')}) now`;
  const h = renderMessage(msg({ from: 'you', text }), conv(), state);
  assert.match(h, /bubble you">ask @news-scout about @strategies\/a\.md and <span class="ref-chip">/);
  const chipHtml = h.match(/<span class="ref-chip">([\s\S]*?)<\/span><\/span>/)?.[1];
  assert.ok(chipHtml, 'a chip');
  assert.match(chipHtml, /<svg/, 'the chat icon');
  assert.match(chipHtml, /<span class="ref-chip-label">估值 \[v2\] a\\b &lt;x&gt;$/);
  assert.doesNotMatch(h, /contenteditable/);
  assert.doesNotMatch(h, /dsh-session:/, 'the URI is not drawn');
  assert.match(h, /<\/span><\/span> now<\/div>/);
  // a malformed mention stays text, escaped
  assert.match(renderMessage(msg({ from: 'you', text: '@[x](dsh-session:!!) <b>' }), conv(), state), /@\[x\]\(dsh-session:!!\) &lt;b&gt;/);
});

test("a bot's words in a group carry the sender's name from the message", () => {
  const html = renderMessage(msg({ from: 'buffett', text: '买。', data: { name: '巴菲特型' } }), conv({ kind: 'group', members: ['gravit', 'buffett'] }), state);
  assert.match(html, /sender-name">巴菲特型</);
  assert.match(html, /bubble grey/);
});

test("gravit's text renders through the markdown hook when one is set, escaped otherwise; an interrupted answer is cut-marked", () => {
  setMarkdown(null);
  const plain = renderMessage(msg({ text: 'a <b>bold</b> claim', data: { markdown: true } }), conv(), state);
  assert.match(plain, /a &lt;b&gt;bold&lt;\/b&gt; claim/);
  setMarkdown(text => `<p>${text.toUpperCase()}</p>`);
  const rich = renderMessage(msg({ text: 'hello', data: { markdown: true } }), conv(), state);
  assert.match(rich, /<p>HELLO<\/p>/);
  const you = renderMessage(msg({ from: 'you', text: 'hello' }), conv(), state);
  assert.doesNotMatch(you, /HELLO/, 'only gravit speaks markdown');
  setMarkdown(null);
  const cut = renderMessage(msg({ text: 'The first pivot looks like', data: { markdown: true, interrupted: true } }), conv(), state);
  assert.match(cut, /class="cut">Interrupted</);
});

test('a tool call draws nothing, whatever its state: running, done or failed', () => {
  const running = renderMessage(msg({ id: 'tc1', kind: 'tool', text: 'python -m alpaca_kit.breadth', data: { callId: 'c1', name: 'bash', title: 'python -m alpaca_kit.breadth', args: {} } }), conv(), state);
  const done = renderMessage(msg({ id: 'tc1', kind: 'tool', text: 'python -m alpaca_kit.breadth', data: { callId: 'c1', name: 'bash', result: 'advancers 312 <ok>', isError: false } }), conv(), state);
  const bad = renderMessage(msg({ id: 'tc3', kind: 'tool', text: 'read', data: { callId: 'c3', result: 'ENOENT', isError: true } }), conv(), state);
  const json = renderMessage(msg({ id: 'tc5', kind: 'tool', text: 'market_snapshot', data: { callId: 'c5', name: 'mcp__alpaca-kit__market_snapshot', result: JSON.stringify({ ok: true }), isError: false } }), conv(), state);
  assert.deepEqual([running, done, bad, json], ['', '', '', '']);
});

test('the order card carries its title, the venue line, and Decline then Approve keys that answer rejected and allowed-once', () => {
  const html = renderMessage(gate('card'), conv(), state);
  assert.match(html, /card orange/); assert.match(html, /card-title">Your call: buy \$10 of BTC\/USD · market · paper-1</);
  assert.match(html, /paper-1 · Account seat - mcp__account__portfolio_live_order: side=buy/);
  const keys = [...html.matchAll(/data-action="answer"[^>]*data-value="([^"]+)"/g)].map(x => x[1]);
  assert.deepEqual(keys, ['rejected', 'allowed-once']);
  assert.match(html, /aria-label="Decline"/); assert.match(html, /aria-label="Approve"/);
  assert.match(html, /data-conv="s1"/); assert.match(html, /data-msg="ev-1"/);
});

test("a seat card's dim line is the argument's venue and the seat's reason", () => {
  const html = renderMessage(gate('card', { text: 'Your call: buy $100 of AAPL · market · paper-1', data: { eventId: 'ev-1', sessionId: 's1', toolName: 'mcp__account__portfolio_live_order', callId: 'c10', venue: 'paper-1', line: 'Account seat - portfolio_live_order: side=buy' } }), conv(), state);
  assert.match(html, /card-title">Your call: buy \$100 of AAPL · market · paper-1</);
  assert.match(html, /paper-1 · Account seat - portfolio_live_order: side=buy/);
  const keys = [...html.matchAll(/data-action="answer"[^>]*data-value="([^"]+)"/g)].map(x => x[1]);
  assert.deepEqual(keys, ['rejected', 'allowed-once']);
});

test('an answered gate shows its end state in the old client\'s four words and no keys', () => {
  for (const [answer, word] of [['approved', 'Approved'], ['rejected', 'Declined'], ['closed', 'Closed'], ['elsewhere', 'Settled elsewhere'], ['answered', 'Answered']]) {
    const html = renderMessage(gate('card', { answer }), conv(), state);
    assert.match(html, new RegExp(`class="chip [a-z]+">${word}<`), answer);
    assert.doesNotMatch(html, /data-action="answer"/, answer);
  }
});

test('a generic approval names the tool and shows the display reason, with the audit reason only when it differs', () => {
  const same = renderMessage(gate('approval', { text: 'shell command outside the allowlist', data: { eventId: 'ev-1', sessionId: 's1', toolName: 'bash', reason: 'shell command outside the allowlist', displayReason: undefined } }), conv(), state);
  assert.match(same, /card-title">bash</); assert.match(same, /shell command outside the allowlist/);
  assert.equal((same.match(/shell command outside the allowlist/g) ?? []).length, 1);
  const two = renderMessage(gate('approval', { text: 'Run ls?', data: { eventId: 'ev-1', sessionId: 's1', toolName: 'bash', reason: 'audit: ls', displayReason: 'Run ls?' } }), conv(), state);
  assert.match(two, /Run ls\?/); assert.match(two, /dim">audit: ls</);
  assert.match(two, /data-value="allowed-once"/);
});

test('a question card lists each question with inputs named by the gate and the question, radio or checkbox by multiSelect, a free answer beside every question, and one Answer key', () => {
  const questions = [
    { id: 'q1', question: 'Pin the paper account before the drill?', header: 'Gate 2', options: [{ label: 'Yes, pin it' }, { label: 'No, keep replay-only', description: 'stay offline' }] },
    { id: 'q2', question: 'Which symbols?', options: [{ label: 'AAPL' }, { label: 'NVDA' }], multiSelect: true },
    { id: 'q3', question: 'Anything else?' },
  ];
  const html = renderMessage(gate('question', { text: '', data: { eventId: 'ev-2', sessionId: 's1', questions } }), conv(), state);
  assert.match(html, /class="card orange question" data-gate="ev-1"/);
  assert.match(html, /card-title">Gate 2</); assert.match(html, /Pin the paper account before the drill\?/);
  assert.equal((html.match(/type="radio" id="q-ev-1-q1-\d" name="q-ev-1-q1"/g) ?? []).length, 2);
  assert.match(html, /type="radio" id="q-ev-1-q1-0" name="q-ev-1-q1" value="Yes, pin it"/);
  assert.match(html, /stay offline/);
  assert.equal((html.match(/type="checkbox" id="q-ev-1-q2-\d" name="q-ev-1-q2"/g) ?? []).length, 2);
  // the free answer is dsh's `custom`, open beside a menu too: the operator is never forced onto a wrong option
  assert.match(html, /type="text" id="q-ev-1-q1-custom" name="q-ev-1-q1-custom" placeholder="Other…"/);
  assert.match(html, /type="text" id="q-ev-1-q2-custom" name="q-ev-1-q2-custom" placeholder="Other…"/);
  assert.match(html, /type="text" id="q-ev-1-q3-custom" name="q-ev-1-q3-custom" placeholder="Your answer"/);
  assert.equal((html.match(/data-action="answerQuestion"/g) ?? []).length, 1);
  assert.match(html, /data-msg="ev-1"/);
  // a second pending card asking the same question id is its own radio group
  const other = renderMessage(gate('question', { id: 'ev-7', text: '', data: { eventId: 'ev-7', sessionId: 's1', questions } }), conv(), state);
  assert.match(other, /type="radio" id="q-ev-7-q1-0" name="q-ev-7-q1"/);
  assert.doesNotMatch(other, /name="q-ev-1-/);
  const answered = renderMessage(gate('question', { text: '', answer: 'answered', data: { eventId: 'ev-2', sessionId: 's1', questions } }), conv(), state);
  assert.doesNotMatch(answered, /data-action="answerQuestion"/);
  assert.match(answered, />Answered</);
});

test('on a live thread a pending question\'s inputs are enabled and an answered one\'s disabled', () => {
  const questions = [{ id: 'q1', question: 'Which venue?', options: [{ label: 'Paper' }, { label: 'Paper US' }] }];
  const pending = gate('question', { id: 'ev-p', seq: 2, text: '', data: { eventId: 'ev-p', sessionId: 's1', questions } });
  const done = gate('question', { id: 'ev-d', seq: 1, text: '', answer: 'answered', data: { eventId: 'ev-d', sessionId: 's1', questions } });
  const html = renderThread(conv({ live: true, messages: [done, pending] }), state, NOW);
  const inputsOf = id => [...html.matchAll(/<input [^>]*>/g)].map(m => m[0]).filter(i => i.includes(`name="q-${id}-`));
  assert.equal(inputsOf('ev-p').length, 3, 'two options and the free answer');
  assert.ok(inputsOf('ev-p').every(i => !/ disabled/.test(i)), 'the pending one takes an answer');
  assert.equal(inputsOf('ev-d').length, 3);
  assert.ok(inputsOf('ev-d').every(i => / disabled>$/.test(i)), 'the answered one takes nothing more');
  assert.equal((html.match(/data-action="answerQuestion"/g) ?? []).length, 1, 'one Answer key, the pending one\'s');
  assert.match(html, /data-action="answerQuestion" data-conv="s1" data-msg="ev-p"/);
});

test('a receipt is a green bubble, a refusal a red card', () => {
  const r = renderMessage(msg({ id: 'rc9', kind: 'receipt', text: 'Order accepted · buy 0.00008 BTC/USD · market · ord-1', data: { orderId: 'ord-1' } }), conv(), state);
  assert.match(r, /bubble green/); assert.match(r, /Order accepted · buy 0.00008 BTC\/USD · market · ord-1/);
  const x = renderMessage(msg({ id: 'rc9', kind: 'refusal', text: 'the user rejected tool "place_order"', data: {} }), conv(), state);
  assert.match(x, /card red/); assert.match(x, /the user rejected tool &quot;place_order&quot;/);
});

test('the thread draws a divider after a 15-minute gap and the thinking row only while the conversation thinks', () => {
  const messages = [msg({ id: 'e1', seq: 1, at: NOW - 40 * MIN, from: 'you', text: 'a' }), msg({ id: 'e2', seq: 2, at: NOW, text: 'b' })];
  const quiet = renderThread(conv({ messages }), state, NOW);
  assert.equal((quiet.match(/class="divider"/g) ?? []).length, 2, 'one before the first message, one after the gap');
  assert.doesNotMatch(quiet, /thinking/);
  const busy = renderThread(conv({ messages, thinking: 'reasoning' }), state, NOW);
  assert.match(busy, /class="bubble grey thinking"/);
  assert.ok(busy.lastIndexOf('thinking') > busy.lastIndexOf('>b<'), 'the thinking row comes last');
});

test('the thread draws no tool row: a receipt the call raised stays, and a divider reads the gap between the rows it draws', () => {
  const tool = msg({ id: 'tc1', seq: 2, at: NOW - 30 * MIN, kind: 'tool', text: 'mcp__account__portfolio_explore', data: { callId: 'c1', name: 'mcp__account__portfolio_explore', result: '{"ok":true}', isError: false } });
  const failed = msg({ id: 'tc2', seq: 3, at: NOW - 30 * MIN, kind: 'tool', text: 'read', data: { callId: 'c2', result: 'ENOENT', isError: true } });
  const running = msg({ id: 'tc3', seq: 4, at: NOW - 30 * MIN, kind: 'tool', text: 'bash', data: { callId: 'c3', name: 'bash', args: {} } });
  const receipt = msg({ id: 'r1', seq: 5, at: NOW - 20 * MIN, kind: 'receipt', text: 'Order placed', data: { status: 'accepted' } });
  const h = renderThread(conv({ messages: [msg({ id: 'e1', seq: 1, at: NOW - 40 * MIN, from: 'you', text: 'a' }), tool, failed, running, receipt] }), state, NOW);
  assert.doesNotMatch(h, /class="tool|tool-name|portfolio_explore|ENOENT|running/);
  assert.match(h, /class="bubble green"/);
  assert.equal((h.match(/class="divider"/g) ?? []).length, 2, 'one before the first message, one for the 20 minutes between the two rows drawn');
});

test('helpers: chip, key, ticker, withTickers', () => {
  assert.equal(chip('x', 'up'), '<span class="chip up">x</span>');
  assert.match(key('yes', 'Approve', { 'data-action': 'answer' }), /class="key yes" aria-label="Approve" data-action="answer"/);
  assert.match(ticker('BTC'), /href="#\/markets\/BTC"/);
  assert.match(withTickers('hold {{BTC}} & {{ETH}}'), /class="ticker" href="#\/markets\/BTC"/);
  assert.match(withTickers('a & b'), /a &amp; b/);
});

test("a member's answer offers Trace; gravit's and the operator's do not", () => {
  const room = conv({ id: 'room', kind: 'group', members: ['gravit', 'buffett'] });
  const answer = msg({ id: 'e9', from: 'buffett', text: 'Hold', data: { name: 'Buffett', markdown: true, memberSessionId: 'm1', memberTurn: 3 } });
  const h = renderMessage(answer, room, state);
  assert.match(h, /<details id="trace-room-e9" class="trace"><summary data-action="openTrace" data-conv="room" data-msg="e9">Trace<\/summary>/);
  assert.doesNotMatch(renderMessage(msg({ id: 'e1', from: 'gravit', data: { markdown: true } }), room, state), /Trace/);
  assert.doesNotMatch(renderMessage(msg({ id: 'e2', from: 'you', text: 'hi' }), room, state), /Trace/);
  assert.doesNotMatch(renderMessage(msg({ id: 'e3', from: 'buffett', text: 'x', data: { name: 'Buffett' } }), room, state), /Trace/, 'an answer with no member turn has none');
});

test('a loaded trace draws its context lines and words, no tool call; loading and failure say so', () => {
  const room = conv({ id: 'room', kind: 'group', members: ['gravit', 'buffett'] });
  const answer = msg({ id: 'e9', from: 'buffett', text: 'Hold', data: { name: 'Buffett', memberSessionId: 'm1', memberTurn: 3 } });
  const tool = msg({ id: 'tmc1', seq: 11, kind: 'tool', text: 'account', data: { callId: 'mc1', name: 'mcp__alpaca-kit__account', result: '{"ok":true,"equity":"100"}', isError: false } });
  const failed = msg({ id: 'tmc2', seq: 12, kind: 'tool', text: 'read', data: { callId: 'mc2', result: 'ENOENT', isError: true } });
  const ctx = msg({ id: 'e10', seq: 10, from: 'system', text: 'round 1' });
  const words = msg({ id: 'e13', seq: 13, from: 'buffett', text: 'Checked the book' });
  const loaded = renderMessage(answer, room, { ...state, traces: { room: { e9: { status: 'ready', messages: [ctx, tool, failed, words] } } } });
  assert.match(loaded, /class="trace-body"><div class="sysline">round 1<\/div><div class="dsec-line">Checked the book<\/div><\/div>/);
  assert.doesNotMatch(loaded, /class="tool|tool-mc|account|equity|ENOENT/, 'no tool call, not even a failed one');
  assert.match(renderMessage(answer, room, { ...state, traces: { room: { e9: { status: 'ready', messages: [tool, failed] } } } }), /No steps/, 'a turn of tool calls alone has no steps to show');
  assert.match(renderMessage(answer, room, { ...state, traces: { room: { e9: { status: 'loading' } } } }), /trace-body[^>]*>[\s\S]*?Loading…/);
  assert.match(renderMessage(answer, room, { ...state, traces: { room: { e9: { status: 'failed', line: 'The member session does not exist.' } } } }), /The member session does not exist\./);
  assert.match(renderMessage(answer, room, { ...state, traces: { room: { e9: { status: 'ready', messages: [] } } } }), /No steps/);
  // another room's answer with the same message id is not this one's
  const other = renderMessage(answer, conv({ id: 'room2', kind: 'group', members: ['gravit', 'buffett'] }), { ...state, traces: { room: { e9: { status: 'ready', messages: [ctx, words] } } } });
  assert.match(other, /<details id="trace-room2-e9" class="trace">/);
  assert.doesNotMatch(other, /Checked the book/);
});

// plan 2 of the Lunhui run view, task 4: gravit's composed answer, its working notes folded above it
const RUN = '20261027T201627Z-6937d208';
const KEY = `cn-market/${RUN}/environment,sentiment`;
const composed = (over = {}) => msg({ id: 'p7', seq: 7, kind: 'composed', text: '弱势日，<b>跌多</b>涨少。', data: { callId: '7', strategy: 'cn-market', run: RUN, summary: '弱势日，<b>跌多</b>涨少。', blocks: [{ kind: 'breadth', title: '涨跌<i>分布</i>' }, { kind: 'ladder' }, { kind: 'sources' }], choices: [], modules: ['environment', 'sentiment'] }, ...over });
const turn = () => [
  msg({ id: 'e1', seq: 1, from: 'you', text: 'how was the market?' }),
  msg({ id: 'e2', seq: 2, text: 'Reading the run.', data: { markdown: true } }),
  msg({ id: 'tc3', seq: 3, kind: 'tool', text: '', data: { callId: '3', name: 'lunhui_read_run' } }),
  msg({ id: 'e4', seq: 4, text: 'Breadth is weak.', data: { markdown: true } }),
  msg({ id: 'e5', seq: 5, text: 'Composing.', data: { markdown: true } }),
  composed(),
];
const withView = entry => ({ ...state, lunhui: { views: entry ? { [KEY]: entry } : {}, ui: {} } });

test("the turn's gravit words before a composed answer fold into one Working notes disclosure above it", async () => {
  const { foldNotes } = await import('../../client/js/render/lunhui/notes.js');
  assert.deepEqual([...foldNotes(turn())], [['p7', ['e2', 'e4', 'e5']]]);
  setMarkdown(null);
  const html = renderThread(conv({ id: 'c1', messages: turn() }), withView(null), NOW);
  assert.equal(html.match(/<details /g)?.length, 1);
  assert.match(html, /<details id="notes-c1-p7" class="notes"><summary>Working notes · 3<\/summary>/);
  const notes = html.indexOf('id="notes-c1-p7"');
  const body = html.indexOf('class="msg-body composed"');
  assert.ok(html.indexOf('how was the market?') < notes && notes < body, 'the notes sit between the question and the answer');
  for (const t of ['Reading the run.', 'Breadth is weak.', 'Composing.']) {
    assert.equal(html.split(t).length - 1, 1, `${t} is drawn once`);
    assert.ok(html.indexOf(t) > notes && html.indexOf(t) < body, `${t} is inside the notes`);
  }
});

test('words after a later operator message are not folded; the fold starts after the latest operator message before the answer', async () => {
  const { foldNotes } = await import('../../client/js/render/lunhui/notes.js');
  const later = [...turn(), msg({ id: 'e8', seq: 8, from: 'you', text: 'and the ladder?' }), msg({ id: 'e9', seq: 9, text: 'Looking again.', data: { markdown: true } })];
  assert.deepEqual([...foldNotes(later)], [['p7', ['e2', 'e4', 'e5']]]);
  const html = renderThread(conv({ id: 'c1', messages: later }), withView(null), NOW);
  assert.ok(html.indexOf('Looking again.') > html.indexOf('class="msg-body composed"'), 'drawn in its place, after the answer');
  const second = [msg({ id: 'e1', seq: 1, from: 'you', text: 'q' }), msg({ id: 'e2', seq: 2, text: 'only note', data: { markdown: true } }), composed({ id: 'p3', seq: 3 }), msg({ id: 'e4', seq: 4, from: 'you', text: 'again' }), composed({ id: 'p5', seq: 5 })];
  assert.deepEqual([...foldNotes(second)], [['p3', ['e2']], ['p5', []]]);
  assert.doesNotMatch(renderThread(conv({ id: 'c1', messages: second }), withView(null), NOW), /notes-c1-p5/, 'an answer with no notes has no disclosure');
});

test('the composed body: class msg-body composed, the summary escaped through the prose path, a skeleton line per block in order while loading', () => {
  setMarkdown(null);
  for (const entry of [null, { status: 'loading' }]) {
    const html = renderMessage(composed(), conv({ id: 'c1' }), withView(entry));
    assert.match(html, /class="msg-body composed"/);
    assert.match(html, /弱势日，&lt;b&gt;跌多&lt;\/b&gt;涨少。/);
    assert.doesNotMatch(html, /<b>|<i>/, 'no model markup reaches the page');
    const order = ['Drawing breadth…', 'Drawing the ladder…', 'Drawing the sources…'].map(t => html.indexOf(t));
    assert.ok(order.every(i => i > 0) && order[0] < order[1] && order[1] < order[2], 'one skeleton per block, in the call\'s order');
  }
  setMarkdown(text => `<p>${text.toUpperCase()}</p>`);
  assert.match(renderMessage(composed({ text: 'weak day' }), conv({ id: 'c1' }), withView(null)), /<p>WEAK DAY<\/p>/, 'the summary goes through the markdown renderer');
  setMarkdown(null);
  const loaded = renderMessage(composed(), conv({ id: 'c1' }), withView({ status: 'loaded', view: { strategy: 'cn-market' } }));
  assert.doesNotMatch(loaded, /Drawing /, 'loaded: no skeleton');
  assert.match(loaded, /涨跌&lt;i&gt;分布&lt;\/i&gt;/, "a block no drawer covers yet shows its title, escaped");
});

// plan 3, task 2: pool names in the summary and in the headlines are stock links; the rest is the markdown renderer's own
test('a composed answer links pool names in its summary and its titles', async () => {
  const { VIEW_1027 } = await import('./helpers/lunhui-view.js');
  setMarkdown(null);
  const m = composed({ text: '上海九百五连板，<b>样本</b>', data: { callId: '7', strategy: 'cn-market', run: RUN, summary: 'x', blocks: [{ kind: 'ladder', title: '上海九百领跑' }, { kind: 'breadth', title: '上海九百' }], choices: [], modules: ['environment', 'sentiment'] } });
  const html = renderMessage(m, conv({ id: 'c1' }), withView({ status: 'loaded', view: VIEW_1027 }));
  const link = `<button type="button" class="lh-stock" data-action="lunhuiStock" data-key="${KEY}" data-code="600001">上海九百</button>`;
  const summary = html.match(/<div class="lh-summary">([\s\S]*?)<\/div>/)[1];
  assert.equal(summary, `${link}五连板，&lt;b&gt;样本&lt;/b&gt;`);
  assert.ok(html.includes(`<div class="lh-title">${link}领跑</div>`), 'the ladder headline');
  assert.ok(html.includes(`<div class="lh-title">${link}</div>`), 'the breadth headline');
  assert.doesNotMatch(html, /<b>/, 'no model markup reaches the page');
});

test('a failed view: the summary, one error line and a Retry key naming the view, never a blank (Review Focus 3)', () => {
  setMarkdown(null);
  const html = renderMessage(composed(), conv({ id: 'c1' }), withView({ status: 'failed', error: 'HTTP <404>' }));
  assert.match(html, /弱势日/);
  assert.equal(html.split('The run view could not be loaded').length - 1, 1);
  assert.match(html, /The run view could not be loaded: HTTP &lt;404&gt;/);
  assert.match(html, new RegExp(`<button type="button" class="btn-sm" data-action="lunhuiRetry" data-key="${KEY.replace(/[.]/g, '\\.')}">Retry</button>`));
  assert.doesNotMatch(html, /Drawing /);
});

test('a refused lunhui_present call then an ok one in the same turn draws exactly one composed body (Review Focus 2)', async () => {
  const { toMessages, rememberCall } = await import('../../client/js/host/kinds.js');
  const { mapFrame } = await import('../../client/js/wire/mapper.js');
  const { reducers: R } = await import('../../client/js/reducers/index.js');
  const args = JSON.stringify({ strategy: 'cn-market', run: RUN, summary: '弱势日', blocks: [{ kind: 'sources' }] });
  const ev = (seq, event) => ({ type: 'session/event', sessionId: 'c1', event: { seq, time: NOW, ...event } });
  const callF = (seq, callId) => ev(seq, { type: 'tool/call', data: { turn: 1, step: seq, callId, name: 'lunhui_present', arguments: args } });
  const resultF = (seq, callId, text, isError) => ev(seq, { type: 'tool/result', surfaceOp: 'append', data: { turn: 1, step: seq, message: { id: `m-${seq}`, role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [{ type: 'text', text }], isError } } });
  const frames = [callF(1, 'k1'), resultF(2, 'k1', 'Error: INVALID_PRESENT · numbers · 88.8%', true), callF(3, 'k2'), resultF(4, 'k2', JSON.stringify({ ok: true, blocks: ['sources'], modules: [] }), false)];
  const calls = new Map();
  let s = { ...state, conversations: [conv({ id: 'c1', messages: [] })] };
  for (const f of frames) { rememberCall(calls, f); for (const message of toMessages(mapFrame(f), calls, NOW)) s = R.hostEvent(s, { convId: 'c1', message }); }
  assert.deepEqual(s.conversations[0].messages.filter(m => m.kind === 'composed').map(m => m.id), ['pk2']);
  const html = renderThread(s.conversations[0], s, NOW);
  assert.equal(html.split('class="msg-body composed"').length - 1, 1);
  assert.doesNotMatch(html, /INVALID_PRESENT/, 'the refused tool row stays hidden');
});

// attachments in history (plan 4 Task 3): right-aligned above the operator's bubble
const PNG = (id, over = {}) => ({ type: 'image', attachmentId: id, mediaType: 'image/png', bytes: 1258291, width: 800, height: 600, name: id + '.png', ...over });
const CSV = { type: 'file', attachmentId: 'f1', name: 'q3.csv', bytes: 2936012 };
const thumbed = thumbs => ({ ...state, thumbs });
const you = (attachments, text = 'look') => msg({ from: 'you', text, data: { attachments } });

test('a lone image draws large, several draw as squares, a file as its card, all before the bubble', () => {
  const lone = renderMessage(you([PNG('i1')]), conv(), thumbed({ i1: 'data:image/png;base64,AA' }));
  assert.match(lone, /^<div class="msg you"><div class="you-body"><div class="you-files"><button type="button" class="you-image" data-action="openImage" data-attachment="i1" data-name="i1\.png" aria-label="i1\.png"><img src="data:image\/png;base64,AA" alt="i1\.png"><\/button><\/div><div class="bubble you">look<\/div><\/div>/);
  const many = renderMessage(you([PNG('i1'), PNG('i2'), CSV]), conv(), thumbed({ i1: 'data:image/png;base64,AA', i2: 'data:image/png;base64,BB' }));
  assert.equal((many.match(/class="you-thumb"/g) ?? []).length, 2);
  assert.doesNotMatch(many, /you-image/);
  assert.match(many, /data-action="openImage" data-attachment="i2" data-name="i2\.png"/);
  assert.match(many, /<div class="file-card"><span class="file-icon">[\s\S]*?<\/span><span class="file-name">q3\.csv<\/span><span class="file-meta">CSV · 2\.8 MB<\/span><\/div>/);
  assert.doesNotMatch(many, /attach-remove|attachRetry/, 'no remove key, no retry');
  assert.ok(many.indexOf('you-files') < many.indexOf('bubble you'), 'the attachments sit before the bubble');
  assert.match(renderMessage(msg({ from: 'you', text: 'hi there' }), conv(), state), /^<div class="msg you"><div class="bubble you">hi there<\/div>/, 'a message with none keeps its markup');
  assert.doesNotMatch(renderMessage(msg({ from: 'you', text: 'hi there' }), conv(), state), /you-body|you-files/);
});

test('an image-only message draws no empty bubble', () => {
  const h = renderMessage(you([PNG('i1')], ''), conv(), thumbed({ i1: 'data:image/png;base64,AA' }));
  assert.match(h, /you-image/);
  assert.doesNotMatch(h, /bubble/);
});

test('an image not loaded draws loading; one the host cannot give back, or offloaded, draws a card named Image', () => {
  const loading = renderMessage(you([PNG('i1')]), conv(), thumbed({}));
  assert.match(loading, /<button type="button" class="you-image loading" data-action="openImage" data-attachment="i1" data-name="i1\.png" aria-label="i1\.png"><\/button>/);
  const square = renderMessage(you([PNG('i1'), PNG('i2')]), conv(), thumbed({ i1: 'data:image/png;base64,AA' }));
  assert.match(square, /class="you-thumb loading" data-action="openImage" data-attachment="i2"/);
  const gone = renderMessage(you([PNG('i1', { name: undefined })]), conv(), thumbed({ i1: null }));
  assert.match(gone, /<span class="file-name">Image<\/span><span class="file-meta">PNG · 1\.2 MB<\/span>/);
  assert.doesNotMatch(gone, /openImage|<img/);
  const off = renderMessage(you([PNG('i1', { offloaded: true })]), conv(), thumbed({ i1: 'data:image/png;base64,AA' }));
  assert.match(off, /<span class="file-name">i1\.png<\/span><span class="file-meta">PNG · 1\.2 MB<\/span>/);
  assert.doesNotMatch(off, /openImage/);
  const esc = renderMessage(you([PNG('i"1', { name: '<b>.png' })]), conv(), thumbed({}));
  assert.match(esc, /data-attachment="i&quot;1" data-name="&lt;b&gt;\.png"/);
});

test('a thumb whose URL is not an inline image or an object URL draws the image as its card, never an img', () => {
  for (const src of ['https://x.test/a.png', 'data:text/html;base64,AA', 'data:image/svg+xml;base64,AA', 'javascript:alert(1)']) {
    const h = renderMessage(you([PNG('i1')]), conv(), thumbed({ i1: src }));
    assert.doesNotMatch(h, /<img|openImage/, src);
    assert.match(h, /<span class="file-name">i1\.png<\/span><span class="file-meta">PNG · 1\.2 MB<\/span>/, src);
  }
  assert.match(renderMessage(you([PNG('i1')]), conv(), thumbed({ i1: 'blob:http://127.0.0.1/1' })), /<img src="blob:http:\/\/127\.0\.0\.1\/1"/);
});

test("thumbsNeeded lists the conversation's images with no thumb, never an offloaded one", () => {
  const c = conv({ id: 's9', messages: [
    you([PNG('i1'), PNG('i2'), CSV]),
    msg({ id: 'e2', from: 'you', text: 'again', data: { attachments: [PNG('i3', { offloaded: true }), PNG('i4'), PNG('i1')] } }),
    msg({ id: 'e3', from: 'gravit', text: 'seen', data: { attachments: [PNG('i5')] } }),
  ] });
  assert.deepEqual(thumbsNeeded(c, { i2: null }), [{ sessionId: 's9', attachmentId: 'i1' }, { sessionId: 's9', attachmentId: 'i4' }]);
  assert.deepEqual(thumbsNeeded(conv(), {}), []);
});

// masking on screen (plan 5 Task 2, spec §5.9): the operator's own words only; the original stays in the raw run
const SK = 'sk-proj-aB3dE6fG9hJ2kL5mN8pQ1rS4';
const MASKED = 'sk-proj-' + '*'.repeat(SK.length - 8);
const SK2 = 'ghp_' + 'aB3dE6fG9h'.repeat(4);

test("the operator's key is drawn masked with its eye, the original in the raw run", () => {
  const h = renderMessage(msg({ id: 'e1', from: 'you', text: `use ${SK} now` }), conv(), state);
  assert.match(h, new RegExp(`bubble you">use <span class="secret" data-secret="e1-0"><span class="secret-raw" aria-hidden="true">${SK}</span><span class="secret-mask" role="img" aria-label="secret, hidden">sk-proj-\\*{${SK.length - 8}}</span></span>` +
    '<button type="button" class="secret-eye" id="secret-e1-0" data-action="toggleSecret" data-secret="e1-0" aria-label="Show secret"><svg width="14" height="14"'));
  assert.match(h, /<\/button> now<\/div>/);
  assert.ok(h.includes(MASKED));
});

test('two keys in one message are secrets 0 and 1; a revealed one draws Hide secret and no mask', () => {
  const m = msg({ id: 'ev-9', from: 'you', text: `${SK} and ${SK2}` });
  const h = renderThread(conv({ messages: [m] }), state, NOW, { revealed: new Set(['s1|ev-9|1']) });
  assert.match(h, /<span class="secret" data-secret="ev-9-0"><span class="secret-raw" aria-hidden="true">sk-proj-[^<]*<\/span><span class="secret-mask" role="img" aria-label="secret, hidden">/);
  assert.match(h, /id="secret-ev-9-0" data-action="toggleSecret" data-secret="ev-9-0" aria-label="Show secret"/);
  assert.match(h, new RegExp(`<span class="secret revealed" data-secret="ev-9-1"><span class="secret-raw">${SK2}</span></span><button type="button" class="secret-eye" id="secret-ev-9-1" data-action="toggleSecret" data-secret="ev-9-1" aria-label="Hide secret">`));
  assert.equal((h.match(/secret-mask/g) ?? []).length, 1, 'the revealed one has no mask');
  assert.equal((h.match(/aria-hidden="true">sk-proj-|aria-hidden="true">ghp_/g) ?? []).length, 1, 'only the masked one hides its raw run from a screen reader');
  // a reveal names its conversation: the same message id elsewhere stays masked
  const other = renderThread(conv({ id: 's2', messages: [m] }), state, NOW, { revealed: new Set(['s1|ev-9|1']) });
  assert.equal((other.match(/secret-mask/g) ?? []).length, 2);
  // no page argument: everything masked
  assert.equal((renderThread(conv({ messages: [m] }), state, NOW).match(/secret-mask/g) ?? []).length, 2);
});

test("a key in gravit's bubble, a bot's, a context row and a composed answer is not masked", () => {
  const text = `the key ${SK}`;
  const plain = [
    renderMessage(msg({ text }), conv(), state),
    renderMessage(msg({ from: 'buffett', text, data: { name: 'B' } }), conv({ kind: 'group', members: ['gravit', 'buffett'] }), state),
    renderMessage(msg({ from: 'system', text, data: { source: 'runtime' } }), conv(), state),
    renderMessage(msg({ from: 'system', text }), conv(), state),
    renderMessage(msg({ kind: 'composed', text, data: { callId: '1', strategy: 'cn-market', run: 'r', summary: text, blocks: [], choices: [], modules: [] } }), conv(), state),
  ];
  for (const h of plain) {
    assert.doesNotMatch(h, /class="secret|secret-eye/);
    assert.ok(h.includes(SK));
  }
});

test("a conversation chip beside a key keeps its chip, and a secret's text is escaped", () => {
  const text = `@[Old](${sessionUri('s9')}) ${SK} https://me:p<b>w@host/x`;
  const h = renderMessage(msg({ id: 'e2', from: 'you', text }), conv(), state);
  assert.match(h, /<span class="ref-chip">/);
  assert.match(h, /data-secret="e2-0"><span class="secret-raw" aria-hidden="true">sk-proj-/);
  assert.match(h, /data-secret="e2-1"><span class="secret-raw" aria-hidden="true">p&lt;b&gt;w<\/span><span class="secret-mask" role="img" aria-label="secret, hidden">\*{5}<\/span>/);
  assert.doesNotMatch(h, /<b>/);
  assert.match(h, /https:\/\/me:<span class="secret"/);
});

// ---- the turn rail (plan 5, Task 7): the marks in the thread, the ticks, the card
const entry = (turn, seq, prompt = `prompt ${turn}`, response = `reply ${turn}`) => ({ turn, seq, prompt, response });
const said = (seq, from = 'you') => msg({ id: 'm' + seq, seq, from, text: 'said ' + seq });

test('a mark precedes each loaded turn\'s first message, an unloaded turn has none', () => {
  // turn 1 lies wholly before the window; turn 2's turn/start (12) is before the window's start (13) but its prompt is
  // drawn; turn 3 is inside; turn 4 has started with nothing drawn yet
  const c = conv({
    outline: [entry(1, 2), entry(2, 12), entry(3, 20), entry(4, 30)],
    window: { start: 13, through: 30, hasMore: true, replaced: [] },
    messages: [said(13), said(14, 'gravit'), said(21), said(22, 'gravit')],
  });
  const h = renderThread(c, state, NOW);
  assert.doesNotMatch(h, /id="tmark-s1-1"/, 'nothing of turn 1 is drawn');
  assert.match(h, /<div class="turn-mark" id="tmark-s1-2" data-turn="2"><\/div>(<div class="divider">[^<]*<\/div>)?<div class="msg you"><div class="bubble you">said 13/);
  assert.match(h, /said 14[\s\S]*<div class="turn-mark" id="tmark-s1-3" data-turn="3"><\/div>[\s\S]*said 21/);
  assert.ok(h.endsWith('<div class="turn-mark" id="tmark-s1-4" data-turn="4"></div>'), 'a loaded turn with nothing drawn goes at the end');
  assert.equal(h.match(/turn-mark/g).length, 3);
  // the whole log loaded: turn 1 has a mark too, before its first message
  const whole = renderThread(conv({ outline: [entry(1, 0), entry(2, 5)], messages: [said(1), said(6)] }), state, NOW);
  assert.match(whole, /^<div class="turn-mark" id="tmark-s1-1" data-turn="1"><\/div>/);
});

test("the scroll keep's anchor is a data attribute: a folded notes block keeps its own id", () => {
  setMarkdown(null);
  const h = renderThread(conv({ id: 'c1', messages: turn() }), withView(null), NOW, { anchor: 6 });
  assert.match(h, /<details data-anchor id="notes-c1-p7" class="notes">/);
  assert.equal(h.match(/data-anchor/g).length, 1);
  assert.doesNotMatch(h, /thread-anchor/);
});

test('the rail draws a tick per turn, loaded and active as told, nothing under two turns', async () => {
  const { railHtml } = await import('../../client/js/render/thread.js');
  const c = conv({ outline: [entry(1, 2), entry(2, 14), entry(3, 20)], window: { start: 13, through: 30, hasMore: true, replaced: [] } });
  const h = railHtml(c, { active: 3 });
  assert.equal(h.match(/<div class="turn-row">/g).length, 3);
  assert.match(h, /<div class="turn-row"><button type="button" class="turn-tick" id="turn-tick-1" data-action="jumpTurn" data-turn="1" aria-label="Turn 1" tabindex="-1"><\/button><\/div>/);
  assert.match(h, /class="turn-tick loaded" id="turn-tick-2"/);
  assert.match(h, /class="turn-tick loaded active" id="turn-tick-3"/);
  assert.match(railHtml(c, { pulse: 1 }), /class="turn-tick pulse" id="turn-tick-1"/);
  assert.doesNotMatch(h, /turn-card/, 'no card without a hover');
  assert.equal(railHtml(conv({ outline: [entry(1, 2)] }), {}), '');
  assert.equal(railHtml(conv({ loaded: false, outline: [entry(1, 2), entry(2, 8)] }), {}), '');
  assert.equal(railHtml(conv(), {}), '');
});

test("the hovered tick's card reads its turn, its masked prompt and, once finished, its reply", async () => {
  const { railHtml } = await import('../../client/js/render/thread.js');
  const c = conv({ outline: [entry(1, 2, `use ${SK} <b>`, 'done <i>'), entry(2, 12, 'and now?', '')] });
  const h = railHtml(c, { hover: 1 });
  const card = h.match(/<div class="turn-card" id="turn-card-1" role="tooltip">[\s\S]*?<\/div><\/div><\/div>/)?.[0] ?? '';
  assert.match(card, /<div class="turn-card-head">Turn 1 · jump<\/div>/);
  assert.match(card, /<div class="turn-card-prompt">use sk-proj-\*+ &lt;b&gt;<\/div>/, 'the prompt masked and escaped');
  assert.ok(!card.includes(SK));
  assert.match(card, /<div class="turn-card-reply">done &lt;i&gt;<\/div>/);
  assert.match(h, /id="turn-tick-1"[^>]*><\/button><div class="turn-card"/, 'the card in the hovered tick\'s row');
  const running = railHtml(c, { hover: 2 });
  assert.match(running, /Turn 2 · jump/);
  assert.doesNotMatch(running, /turn-card-reply/, 'no reply line while the turn has none');
});

test("the rail's markup is the same string for the same inputs", async () => {
  const { railHtml } = await import('../../client/js/render/thread.js');
  const outline = [entry(1, 2), entry(2, 12)];
  const window = { start: 0, through: 30, hasMore: false, replaced: [] };
  const a = railHtml(conv({ outline, window }), { active: 1 });
  const b = railHtml(conv({ outline, window: { ...window } }), { active: 1 });
  assert.ok(Object.is(a, b));
  assert.notEqual(railHtml(conv({ outline, window }), { active: 2 }), a);
  assert.notEqual(railHtml(conv({ outline: [...outline], window }), { active: 2, hover: 2 }), a);
});

// plan 6, Task 11: the rail as one Tab stop (a toolbar's roving tabindex), its card describing its tick, the pulse busy
test('one tick is in the Tab order: the active turn\'s, else the last', async () => {
  const { railHtml } = await import('../../client/js/render/thread.js');
  const c = conv({ outline: [entry(1, 2), entry(2, 14), entry(3, 20)], window: { start: 13, through: 30, hasMore: true, replaced: [] } });
  const stops = h => [...h.matchAll(/id="turn-tick-(\d)"[^>]*tabindex="(-1|0)"/g)].map(x => [Number(x[1]), x[2]]);
  assert.deepEqual(stops(railHtml(c, { active: 2 })), [[1, '-1'], [2, '0'], [3, '-1']]);
  assert.deepEqual(stops(railHtml(c, {})), [[1, '-1'], [2, '-1'], [3, '0']], 'no active turn: the last');
  assert.deepEqual(stops(railHtml(c, { active: 2, focus: 1 })), [[1, '0'], [2, '-1'], [3, '-1']], 'the focused tick first');
  assert.deepEqual(stops(railHtml(c, { active: 9 })), [[1, '-1'], [2, '-1'], [3, '0']], 'a turn the rail has not: the last');
  assert.match(railHtml(c, {}), /<button type="button" class="turn-tick" id="turn-tick-1" data-action="jumpTurn" data-turn="1" aria-label="Turn 1" tabindex="-1"><\/button>/);
});

test('the hovered tick is described by its card', async () => {
  const { railHtml } = await import('../../client/js/render/thread.js');
  const c = conv({ outline: [entry(1, 2, 'ask', 'reply'), entry(2, 12, 'and now?', '')] });
  const h = railHtml(c, { hover: 1 });
  assert.match(h, /id="turn-tick-1"[^>]*aria-describedby="turn-card-1"[^>]*><\/button><div class="turn-card" id="turn-card-1" role="tooltip">/);
  assert.equal(h.match(/aria-describedby/g).length, 1, 'only the tick whose card is drawn');
  assert.doesNotMatch(railHtml(c, {}), /aria-describedby|turn-card/);
});

test('the pulse tick is busy', async () => {
  const { railHtml } = await import('../../client/js/render/thread.js');
  const c = conv({ outline: [entry(1, 2), entry(2, 14)], window: { start: 13, through: 30, hasMore: true, replaced: [] } });
  const h = railHtml(c, { pulse: 1 });
  assert.match(h, /class="turn-tick pulse" id="turn-tick-1"[^>]*aria-busy="true"/);
  assert.equal(h.match(/aria-busy/g).length, 1);
  assert.doesNotMatch(railHtml(c, {}), /aria-busy/);
});

// the final review's ruling: a title is derived from the first prompt, so a conversation chip's label is masked too
test("a conversation chip's label in a bubble is masked", () => {
  const h = renderMessage(msg({ id: 'e3', from: 'you', text: `see @[use ${SK}](${sessionUri('s9')})` }), conv(), state);
  assert.ok(h.includes(`<span class="ref-chip-label">use ${MASKED}</span>`));
  assert.doesNotMatch(h, /aB3dE6fG9h/);
});

test("an image card's meta line is in the table's order", () => {
  const h = withTable({ 'thread.imageMeta': '{size} ({type})' }, () => renderMessage(you([PNG('i1', { offloaded: true })]), conv(), thumbed({})));
  assert.match(h, /<span class="file-meta">1\.2 MB \(PNG\)<\/span>/);
});

// ---- the task source kind (one-entry plan 2 Task 5)
const taskMsg = (data, text = '') => msg({ id: 'e70', seq: 70, from: 'system', kind: 'task', text, data });

test('a task line links its task and folds its body', () => {
  const h = renderMessage(taskMsg({ form: 'report', task: 't1', status: 'ready', title: 'Read the tape', body: 'Held and sold' }), conv(), state);
  assert.match(h, /^<details class="sysline ctx" id="relay-s1-e70"><summary><a class="task-link" href="#\/task\/t1">Task · Read the tape · Done<\/a><\/summary><pre>Held and sold<\/pre><\/details>$/);
  // the title unread: the task's own from the tasks slice, else Task; a status no table names as it came
  const named = { ...state, tasks: { ...state.tasks, items: [{ id: 't2', title: 'Scan filings' }] } };
  assert.match(renderMessage(taskMsg({ form: 'report', task: 't2', status: 'blocked', title: null, body: '' }), conv(), named), />Task · Scan filings · Blocked</);
  assert.match(renderMessage(taskMsg({ form: 'report', task: 't3', status: 'odd', title: null, body: '' }), conv(), state), />Task · Task · odd</);
  // no task id: the line alone, no link
  assert.match(renderMessage(taskMsg({ form: 'report', status: 'failed', title: 'X', body: 'b' }), conv(), state), /<summary>Task · X · Failed<\/summary>/);
  // a worker's own lines: the brief and the steer are gravit's bubbles under their labels, a recovery and a stop centred lines
  const brief = renderMessage(taskMsg({ form: 'brief' }, 'Scan filings\n\nRead the 10-Q'), conv(), state);
  assert.match(brief, /^<div class="msg left"><div class="sender-name">Task instructions<\/div><div class="msg-row"><span[^>]*class="av[^"]*"[\s\S]*<div class="bubble grey">/);
  assert.match(brief, /Read the 10-Q/);
  assert.match(renderMessage(taskMsg({ form: 'steer' }, 'Carry on'), conv(), state), /<div class="sender-name">gravit relays<\/div>[\s\S]*Carry on/);
  assert.match(renderMessage(taskMsg({ form: 'recovery' }, 'The face restarted while you worked.'), conv(), state), /^<div class="sysline">[^<]+<\/div>$/);
  assert.equal(renderMessage(taskMsg({ form: 'stopped' }, 'Stopped by the conversation.'), conv(), state), '<div class="sysline">Stopped</div>');
  withTable({ 'thread.task.line': '{status} — {title}' }, () => {
    assert.match(renderMessage(taskMsg({ form: 'report', task: 't1', status: 'ready', title: 'R', body: '' }), conv(), state), />Done — R</);
  });
});

test('the fenced body is escaped', () => {
  const h = renderMessage(taskMsg({ form: 'report', task: 't<1>', status: 'ready', title: '<b>T</b>', body: '<script>x</script> & y' }), conv(), state);
  assert.match(h, /href="#\/task\/t%3C1%3E"/);
  assert.match(h, />Task · &lt;b&gt;T&lt;\/b&gt; · Done</);
  assert.match(h, /<pre>&lt;script&gt;x&lt;\/script&gt; &amp; y<\/pre>/);
  assert.doesNotMatch(h, /<script>|<b>T/);
});

// ---- the desk folds in (one-entry plan 3 Task 7)
test('a phone bubble carries the 手机 chip', () => {
  const phone = (data, text = 'NVDA now?') => renderMessage(msg({ id: 'e80', from: 'you', text, data }), conv(), state);
  const h = phone({ source: 'telegram', network: 'slack' });
  assert.match(h, /^<div class="msg you"><div class="you-body"><span class="chip grey">Phone · Slack<\/span><div class="bubble you">NVDA now\?<\/div><\/div>/);
  assert.match(phone({ source: 'telegram', network: 'telegram' }), />Phone · Telegram</);
  assert.match(phone({ source: 'telegram' }), /<span class="chip grey">Phone<\/span>/, 'no network named: the phone alone');
  withTable({ 'thread.phone': '手机', 'thread.phone.on': '手机 · {network}' }, () => {
    assert.match(phone({ source: 'telegram', network: 'telegram' }), /<span class="chip grey">手机 · Telegram<\/span>/);
  });
  // the browser's own words carry no chip
  assert.doesNotMatch(renderMessage(msg({ from: 'you', text: 'hi', data: {} }), conv(), state), /chip/);
  assert.match(phone({ source: 'telegram' }, '<b>x</b>'), /&lt;b&gt;x&lt;\/b&gt;/);
});

const deskMsg = (data, text) => msg({ id: 'e81', seq: 81, from: 'system', kind: 'desk', text, data });
test('a schedule line carries 定时 and an alert line 盯盘', () => {
  assert.equal(renderMessage(deskMsg({ line: 'schedule', order: 'preclose' }, 'Check the book.'), conv(), state),
    '<details class="sysline ctx desk-line" id="desk-s1-e81"><summary><span class="chip grey">Scheduled</span> <span class="desk-text">Check the book.</span></summary><pre>Check the book.</pre></details>');
  assert.match(renderMessage(deskMsg({ line: 'alert', symbol: 'NVDA' }, 'NVDA fell'), conv(), state), /<summary><span class="chip grey">Watch<\/span> /);
  withTable({ 'thread.desk.schedule': '定时', 'thread.desk.alert': '盯盘' }, () => {
    assert.match(renderMessage(deskMsg({ line: 'schedule' }, 'x'), conv(), state), />定时</);
    assert.match(renderMessage(deskMsg({ line: 'alert' }, 'x'), conv(), state), />盯盘</);
  });
  assert.equal(renderMessage(deskMsg({ line: 'alert' }, ''), conv(), state), '<div class="sysline desk-line"><span class="chip grey">Watch</span></div>', 'no body: the chip alone');
});

test('a routine line carries Routine, and 例行任务 in Chinese', () => {
  assert.equal(renderMessage(deskMsg({ line: 'routine', routine: 'r-1' }, '1 idea: long AMD\n\nAMD 258.10'), conv(), state),
    '<details class="sysline ctx desk-line" id="desk-s1-e81"><summary><span class="chip grey">Routine</span> <span class="desk-text">1 idea: long AMD</span></summary><pre>1 idea: long AMD\n\nAMD 258.10</pre></details>');
  withTable({ 'thread.desk.routine': '例行任务' }, () => {
    assert.match(renderMessage(deskMsg({ line: 'routine' }, 'x'), conv(), state), /<span class="chip grey">例行任务<\/span>/);
  });
  // a report's markup is text
  assert.match(renderMessage(deskMsg({ line: 'routine' }, '<b>x</b>'), conv(), state), /&lt;b&gt;x&lt;\/b&gt;/);
});

// the Feed drill (2026-11-26): a line noted before the face took bold out of headlines drew its ** in the summary
test("a desk line's summary drops markdown's bold markers; its body under the fold keeps them", () => {
  const h = renderMessage(deskMsg({ line: 'routine' }, '**4 candidates: none actionable**\n\n**1.** AMD'), conv(), state);
  assert.match(h, /<span class="desk-text">4 candidates: none actionable<\/span>/);
  assert.ok(h.includes('<pre>**4 candidates: none actionable**\n\n**1.** AMD</pre>'), 'the body as written');
});

test("a desk line folds: its first line clipped in the summary, its whole body under it", () => {
  const long = 'B'.repeat(DESK_SUMMARY_MAX + 30);
  const body = `\n${long}\n- hold NVDA\n- trim AMD`;
  const h = renderMessage(deskMsg({ line: 'schedule' }, body), conv(), state);
  const summary = /<summary>([\s\S]*)<\/summary>/.exec(h)[1];
  assert.match(summary, new RegExp(`<span class="desk-text">B{${DESK_SUMMARY_MAX - 1}}…</span>$`), 'the first line with words, clipped');
  assert.doesNotMatch(summary, /hold NVDA/, 'the rest stays under the fold');
  assert.ok(h.includes(`<pre>\n${long}\n- hold NVDA\n- trim AMD</pre>`), 'the whole body under it, as written');
});

test('a desk line masks a pasted key in its summary and its body', () => {
  const h = renderMessage(deskMsg({ line: 'schedule' }, `use ${SK}\nthen ${SK}`), conv(), state);
  assert.ok(!h.includes(SK), 'the key appears nowhere raw');
  assert.ok(h.includes(`<span class="desk-text">use ${MASKED}</span>`));
  assert.ok(h.includes(`<pre>use ${MASKED}\nthen ${MASKED}</pre>`));
});

test('a desk line masks its first line before clipping it: a key the cut falls inside never shows a raw piece', () => {
  // a bot token has no prefix the clip rule knows: only masking the whole line first hides its front
  const token = `123456789:${'A1b2C3d4E5'.repeat(3)}xyz12`;
  const first = `${'w'.repeat(DESK_SUMMARY_MAX - 25)} ${token} tail`;
  const h = renderMessage(deskMsg({ line: 'alert' }, `${first}\nbody`), conv(), state);
  const summary = /<span class="desk-text">([^<]*)<\/span>/.exec(h)[1];
  assert.equal(summary.length, DESK_SUMMARY_MAX, 'clipped to the summary\'s length');
  assert.ok(summary.endsWith('…'));
  assert.ok(summary.includes(' 12345678*'), summary);
  assert.ok(!summary.includes('123456789:A1b2'), 'no raw piece of the key');
});

test("a desk line's text is escaped and its head left out", async () => {
  const { toMessages } = await import('../../client/js/host/kinds.js');
  const { mapFrame } = await import('../../client/js/wire/mapper.js');
  const text = '[alert · NVDA · annotation]\n<<<desk-data z1>>>\n<script>x</script> & y\n<<<end z1>>>';
  const frame = { type: 'session/event', sessionId: 's1', event: { type: 'user/message', seq: 82, time: 1, surfaceOp: 'append', data: { id: 'm82', role: 'user', content: [{ type: 'text', text }], source: { kind: 'alert', alert: 'a', symbol: 'NVDA' } } } };
  const [m] = toMessages(mapFrame(frame), new Map(), NOW);
  const h = renderMessage(m, conv(), state);
  assert.match(h, /<span class="desk-text">&lt;script&gt;x&lt;\/script&gt; &amp; y<\/span><\/summary><pre>&lt;script&gt;x&lt;\/script&gt; &amp; y<\/pre>/);
  assert.doesNotMatch(h, /<script>|\[alert ·|desk-data|&lt;&lt;&lt;/);
});

// ---- the event table under a report line (analog event table, Task 7)
test('a report line carrying an event view draws its table after the line; one naming no view draws none', async () => {
  const { EVENT_VIEW, EVENT_VIEW_ID } = await import('./helpers/event-view.js');
  const withView = { ...state, analog: { tasks: {}, views: { [EVENT_VIEW_ID]: { status: 'loaded', view: EVENT_VIEW } } } };
  const report = taskMsg({ form: 'report', task: 't1', status: 'ready', title: 'Read the tape', body: `see ${EVENT_VIEW_ID}`, views: [EVENT_VIEW_ID] });
  const h = renderMessage(report, conv(), withView);
  assert.match(h, /^<details class="sysline ctx" id="relay-s1-e70">[\s\S]*<\/details><div class="et-list"><section class="et">/, 'the line, then the table');
  assert.match(h, /本次 · NVDA|This time · NVDA/);
  // the body names the view but the face line and the task name none: no table
  const bare = taskMsg({ form: 'report', task: 't1', status: 'ready', title: 'Read the tape', body: `see ${EVENT_VIEW_ID}` });
  assert.match(renderMessage(bare, conv(), withView), /<\/details>$/);
  // the task's own event views read: the body's id is one of them, so it draws
  const known = { ...withView, analog: { ...withView.analog, tasks: { t1: { status: 'loaded', task: { id: 't1', eventViews: [EVENT_VIEW_ID], namedViews: [] } } } } };
  assert.match(renderMessage(bare, conv(), known), /<\/details><div class="et-list"><section class="et">/);
  // a view not read yet draws its loading line under the report
  assert.match(renderMessage(report, conv(), state), /<\/details><div class="et-list"><div class="et-state">/);
});

test('the table under a report line is folded: each group a closed disclosure keyed by the message', async () => {
  const { EVENT_VIEW, EVENT_VIEW_ID } = await import('./helpers/event-view.js');
  const withView = { ...state, analog: { tasks: {}, views: { [EVENT_VIEW_ID]: { status: 'loaded', view: EVENT_VIEW } } } };
  const report = taskMsg({ form: 'report', task: 't1', status: 'ready', title: 'Read the tape', body: `see ${EVENT_VIEW_ID}`, views: [EVENT_VIEW_ID] });
  const h = renderMessage(report, conv(), withView);
  assert.match(h, new RegExp(`<details class="et-group" id="et-e70-${EVENT_VIEW_ID}-0">`));
  assert.doesNotMatch(h, /<details class="et-group"[^>]* open/);
});

test("a bare report whose task read failed draws the failure's words in one line; one naming no id, or with a face line, does not", async () => {
  const { EVENT_VIEW_ID } = await import('./helpers/event-view.js');
  const failed = { ...state, analog: { tasks: { t1: { status: 'failed', error: 'HTTP 500' } }, views: {} } };
  const bare = taskMsg({ form: 'report', task: 't1', status: 'ready', title: 'Read the tape', body: `see ${EVENT_VIEW_ID}` });
  const h = renderMessage(bare, conv(), failed);
  assert.match(h, /<\/details><div class="et-list"><div class="et-state et-failed">HTTP 500<\/div><\/div>$/);
  const none = taskMsg({ form: 'report', task: 't1', status: 'ready', title: 'Read the tape', body: 'no view named' });
  assert.match(renderMessage(none, conv(), failed), /<\/details>$/, 'a body naming no view wanted no task: nothing drawn');
  const loading = { ...state, analog: { tasks: { t1: { status: 'loading' } }, views: {} } };
  assert.match(renderMessage(bare, conv(), loading), /<\/details>$/, 'a task still being read: nothing yet');
});

// ---- the memory's lessons on the order card (memory order card, Task 6): drawn only once the face kept a gate for its call id
const lesson = (over = {}) => ({ id: 'L-1', strength: 'caveat', says: 'careful', words: 'Do not chase a gap', fired: 3, followed: 2, overridden: 1, ...over });
const gline = (over = {}) => ({ order: 'buy 2 NVDA limit 120', considering: ['open'], positionRead: true, market: 'US', lessons: [], lessonsMore: 0, untold: [], untoldMore: 0, ...over });
const kept = (over = {}) => ({ callId: 'c9', state: 'checked', lines: [gline()], redLine: false, overridden: false, ...over });
const withGate = (gate, status = 'ready') => ({ ...state, memoryGate: { c9: status === 'ready' ? { status, gate } : { status } } });
const answerKeys = html => [...html.matchAll(/data-action="answer"[^>]*data-value="([^"]+)"/g)].map(x => x[1]);

test('a caveat that applies is drawn under the dim line: its head, its words quoted, its counts; the keys as today', () => {
  const html = renderMessage(gate('card'), conv(), withGate(kept({ lines: [gline({ lessons: [lesson()] })] })));
  assert.match(html, /paper-1 · Account seat[^<]*<\/div><div class="mg">/, 'the block under the dim line');
  assert.match(html, /<div class="mg-head">Your lesson<\/div><div class="mg-words">“Do not chase a gap”<\/div><div class="dim">fired 3 · followed 2 · overridden 1<\/div>/);
  assert.deepEqual(answerKeys(html), ['rejected', 'allowed-once']);
  assert.doesNotMatch(html, /overrideGate|data-field/);
  withTable(ZH, () => {
    const z = renderMessage(gate('card'), conv(), withGate(kept({ lines: [gline({ lessons: [lesson()] })] })));
    assert.match(z, /<div class="mg-head">你的教训<\/div>/);
    assert.match(z, /触发 3 · 遵守 2 · 推翻 1/);
  });
});

test('an untold lesson names what it needs; a position not read says so; more lessons than drawn are counted', () => {
  const html = renderMessage(gate('card'), conv(), withGate(kept({ lines: [gline({ positionRead: false, lessons: [lesson()], lessonsMore: 2, untold: [{ id: 'L-9', needs: ['change_5d_pct', 'market'] }], untoldMore: 1 })] })));
  assert.match(html, /<div class="dim">Could not be checked: needs change_5d_pct, market<\/div>/);
  assert.match(html, /<div class="dim">The position was not read<\/div>/);
  assert.match(html, /<div class="dim">and 2 more lessons<\/div>/);
  assert.match(html, /<div class="dim">and 1 more could not be checked<\/div>/);
});

test("a memory not connected, a check not made and a line's fault say their words, dim", () => {
  const off = renderMessage(gate('card'), conv(), withGate(kept({ state: 'not connected', words: 'no memory here', lines: [] })));
  assert.match(off, /<div class="mg"><div class="dim">no memory here<\/div><\/div>/);
  assert.deepEqual(answerKeys(off), ['rejected', 'allowed-once']);
  const not = renderMessage(gate('card'), conv(), withGate(kept({ state: 'not checked', words: 'a batch of 7 lines is not checked', lines: [] })));
  assert.match(not, /<div class="dim">a batch of 7 lines is not checked<\/div>/);
  const fault = renderMessage(gate('card'), conv(), withGate(kept({ lines: [gline({ fault: 'the memory did not answer in time' })] })));
  assert.match(fault, /<div class="dim">the memory did not answer in time<\/div>/);
});

test('a red line pending: no Approve; a required reason, an optional wrongIf, the override key naming the call, and Decline', () => {
  const red = lesson({ strength: 'red-line', says: 'dont', words: 'Never add to a loser' });
  const html = renderMessage(gate('card'), conv(), withGate(kept({ redLine: true, lines: [gline({ lessons: [red] })] })));
  assert.match(html, /<div class="mg-lesson red"><div class="mg-head">Your red line<\/div>/);
  assert.deepEqual(answerKeys(html), ['rejected'], 'Decline alone');
  assert.doesNotMatch(html, /aria-label="Approve"/);
  assert.match(html, /<input[^>]*id="mg-ev-1-reason"[^>]*data-field="reason"[^>]*required/);
  assert.match(html, /<input[^>]*id="mg-ev-1-wrongIf"[^>]*data-field="wrongIf"/);
  assert.doesNotMatch(html.match(/<input[^>]*data-field="wrongIf"[^>]*>/)[0], /required/);
  assert.match(html, /data-action="overrideGate" data-conv="s1" data-msg="ev-1" data-call="c9"/);
  // a red line the face's own flag missed is still one: a lesson of strength red-line that says dont
  const unflagged = renderMessage(gate('card'), conv(), withGate(kept({ redLine: false, lines: [gline({ lessons: [red] })] })));
  assert.deepEqual(answerKeys(unflagged), ['rejected']);
  assert.match(unflagged, /data-action="overrideGate"/);
  // an override on record: said, and the form stays the only way to approve
  const over = renderMessage(gate('card'), conv(), withGate(kept({ redLine: true, overridden: true, lines: [gline({ lessons: [red] })] })));
  assert.match(over, /<div class="dim">You overrode this red line in your own words<\/div>/);
  assert.deepEqual(answerKeys(over), ['rejected']);
});

test("a batch of two lines: each line's order words head its own lessons", () => {
  const html = renderMessage(gate('card'), conv(), withGate(kept({ lines: [gline({ leg: 0, order: 'buy 2 NVDA', lessons: [lesson({ words: 'first' })] }), gline({ leg: 1, order: 'sell 1 AMD', lessons: [lesson({ id: 'L-2', words: 'second' })] })] })));
  assert.match(html, /<div class="mg-line"><div class="mg-order">buy 2 NVDA<\/div><div class="mg-lesson">[\s\S]*?“first”[\s\S]*?<div class="mg-line"><div class="mg-order">sell 1 AMD<\/div><div class="mg-lesson">[\s\S]*?“second”/);
  const one = renderMessage(gate('card'), conv(), withGate(kept({ lines: [gline({ lessons: [lesson()] })] })));
  assert.doesNotMatch(one, /mg-order/, 'a single line is the card: no head of its own');
});

test('an answered card draws what was registered, dim, and no keys and no form', () => {
  const red = lesson({ strength: 'red-line', says: 'dont' });
  const html = renderMessage(gate('card', { answer: 'approved' }), conv(), withGate(kept({ redLine: true, overridden: true, lines: [gline({ lessons: [red], registered: 'registered: pass' })] })));
  assert.match(html, /<div class="dim">registered: pass<\/div>/);
  assert.doesNotMatch(html, /data-action="answer"|overrideGate|data-field/);
  assert.match(html, /class="chip up">Approved</);
});

test('no gate kept, or one still loading, gone or failed: the card exactly as today', () => {
  const today = renderMessage(gate('card'), conv(), state);
  for (const s of [withGate(null, 'loading'), withGate(null, 'none'), withGate(null, 'failed'), { ...state, memoryGate: { other: { status: 'ready', gate: kept() } } }]) {
    assert.equal(renderMessage(gate('card'), conv(), s), today);
  }
  const answered = renderMessage(gate('card', { answer: 'rejected' }), conv(), state);
  assert.equal(renderMessage(gate('card', { answer: 'rejected' }), conv(), withGate(null, 'loading')), answered);
});

test("the memory's words are made visible, then escaped: a hidden character is its escape, markup is text", () => {
  const html = renderMessage(gate('card'), conv(), withGate(kept({ lines: [gline({ order: 'x\u2066<b>', lessons: [lesson({ words: 'a\u202eb<i>' })], untold: [{ id: 'u', needs: ['n\u200b<s>'] }], registered: 'registered: <ok>\n' })] })));
  assert.ok(html.includes('“a\\u202eb&lt;i&gt;”'), 'the escape visible as six characters, the markup as text');
  assert.ok(!html.includes('\u202e') && !html.includes('\u200b') && !html.includes('\u2066'), 'no raw character reaches the page');
  assert.ok(html.includes('needs n\\u200b&lt;s&gt;'));
  assert.ok(html.includes('registered: &lt;ok&gt;\\u000a'));
  assert.doesNotMatch(html, /<i>|<s>|<ok>/);
  const batch = renderMessage(gate('card'), conv(), withGate(kept({ lines: [gline({ order: 'x\u2066<b>' }), gline()] })));
  assert.ok(batch.includes('<div class="mg-order">x\\u2066&lt;b&gt;</div>'));
});
