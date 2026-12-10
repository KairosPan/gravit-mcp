// The first level of the rail on the host's facts (spec 2026-10-19 §7 "Rail"): Messages with its badge, Markets, Trade (spec
// 2026-10-22 §6.4) and Discover, Account at the foot; no phone or mail. The second level is the side panel (side.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderNav, senderName } from '../../client/js/render/rail.js';
import { renderSide } from '../../client/js/render/side.js';
import { reducers as R } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { MIN } from '../../client/js/time.js';

const NOW = new Date(2026, 9, 19, 14, 7).getTime();
const count = (h, re) => (h.match(re) ?? []).length;
// the stand-in Account's answers (tests/fixtures/account/), parsed afresh for every call
const fx = name => JSON.parse(readFileSync(new URL(`../fixtures/account/${name}.json`, import.meta.url), 'utf8'));
const conv = (id, over = {}) => ({ id, title: 'T ' + id, kind: 'gravit', members: ['gravit'], memberSessions: [], channel: null, preset: 'gravit', running: false, live: false, updatedAt: NOW - 5 * MIN, created: null, messages: [], loaded: false, preview: null, usage: null, thinking: null, lastSeen: 0, ...over });
const gate = { id: 'ev-1', seq: 1.5, at: NOW, from: 'gravit', kind: 'card', text: 'Your call', data: { eventId: 'ev-1', sessionId: 'a' } };
const bots = [{ id: 'buffett', name: 'Buffett Type' }];
const listed = (convs, open = convs[0]?.id ?? null, extra = {}) => {
  let s = R.hostList(emptyState(), { conversations: convs, channels: [{ workspaceId: 'w0', name: 'workbench', isRoot: true }], bots });
  s = { ...s, ...extra };
  // `open` is the conversation /data/tasks names, on Messages
  return R.nav(open ? R.tasksLoaded(s, { conversation: open, tasks: [], at: NOW }) : s, { screen: 'messages', id: null });
};

test('the first level: Messages, Markets and Account on the face; no phone or mail', () => {
  const h = renderNav(listed([conv('a')]));
  assert.match(h, /href="#\/messages"[^>]*>[\s\S]*?Messages/);
  assert.match(h, /class="nav-item" href="#\/markets"[^>]*>[\s\S]*?Markets/);
  assert.doesNotMatch(h, /href="\/market"/);
  assert.match(h, /class="account" href="#\/account\/portfolio"/);
  assert.doesNotMatch(h, /href="\/account"/);
  assert.match(h, /account-title">Account</);
  assert.match(h, /data-action="openSettings"/, 'the theme lives behind a Settings key at the foot');
  for (const gone of ['phoneCall', '#/mail', 'nav-badge', 'Guard']) assert.doesNotMatch(h, new RegExp(gone), gone);
});

test('Trade is in the first level between Markets and Discover, current on the Trade screen and on a market opened there', () => {
  const base = listed([conv('a')]);
  const h = renderNav(base);
  const keys = [...h.matchAll(/class="nav-item[^"]*"(?: aria-current="page")? href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(keys.slice(1), ['#/desk', '#/markets', '#/trade', '#/discover'], 'Messages, then Desk, Markets, Trade, Discover');
  assert.match(h, /<a class="nav-item" href="#\/trade"><svg[^>]*>.*?<\/svg><span class="nav-label">Trade<\/span><\/a>/);
  for (const id of [null, 'coin:BTC']) {
    const on = renderNav(R.nav(base, { screen: 'trade', id }));
    assert.match(on, /<a class="nav-item current" aria-current="page" href="#\/trade">/, String(id));
    assert.doesNotMatch(on, /class="nav-item current" aria-current="page" href="#\/markets"/);
  }
  assert.equal(renderSide(R.nav(base, { screen: 'trade', id: null }), NOW), '', 'no side panel beside Trade');
  assert.match(renderNav({ ...base, railCollapsed: true }), /title="Trade"/);
});

test('Desk follows Messages, links #/desk and is current on the Desk screen alone; no side panel beside it', () => {
  const base = listed([conv('a')]);
  assert.match(renderNav(base), /<a class="nav-item" href="#\/desk"><svg[^>]*>.*?<\/svg><span class="nav-label">Desk<\/span><\/a>/);
  const on = R.nav(base, { screen: 'desk', id: null });
  const h = renderNav(on);
  assert.match(h, /<a class="nav-item current" aria-current="page" href="#\/desk">/);
  assert.doesNotMatch(h, /class="nav-item current" aria-current="page" href="#\/messages"/, 'Messages is not current on the Desk');
  assert.equal(count(h, /aria-current="page"/g), 1);
  assert.equal(renderSide(on, NOW), '', 'no side panel beside the Desk');
  assert.match(renderNav({ ...base, railCollapsed: true }), /title="Desk"/);
});

test('no Memory item: the nav holds no #/memory link, and the Desk is current on its Memory position and on a record', () => {
  const base = listed([conv('a')]);
  for (const st of [base, { ...base, railCollapsed: true }]) {
    const h = renderNav(st);
    assert.doesNotMatch(h, /#\/memory/);
    assert.doesNotMatch(h, /class="nav-label">Memory</);
  }
  for (const tab of ['strategies', 'lessons', 'waiting']) {
    const on = R.nav(base, { screen: 'desk', id: 'memory', tab });
    const h = renderNav(on);
    assert.match(h, /<a class="nav-item current" aria-current="page" href="#\/desk">/, tab);
    assert.equal(count(h, /aria-current="page"/g), 1);
    assert.equal(renderSide(on, NOW), '', 'no side panel beside the Desk\'s Memory');
  }
});

test('Messages is current on a task or history page; a record lights the Desk alone', () => {
  const base = R.hostList(listed([conv('a'), conv('t')], 'a'), { conversations: [conv('a'), conv('t')], channels: [{ workspaceId: 'w0', name: 'workbench', isRoot: true }, { workspaceId: 'w1', name: 'alpha', isRoot: false }] });
  for (const route of [{ screen: 'task', id: 't' }, { screen: 'history', id: null }, { screen: 'history', id: 't' }]) {
    const h = renderNav({ ...base, route });
    assert.match(h, /<a class="nav-item current" aria-current="page" href="#\/messages">/, `${route.screen} ${route.id}`);
    assert.equal(count(h, /aria-current="page"/g), 1, 'nothing else is current');
  }
  const rec = renderNav({ ...base, route: { screen: 'desk', id: 'memory', tab: 'strategies', strategy: 'alpha' } });
  assert.match(rec, /<a class="nav-item current" aria-current="page" href="#\/desk">/, 'a record is the Desk\'s');
  assert.equal(count(rec, /aria-current="page"/g), 1, 'neither Messages nor Memory is current');
});

test("a sender's name: You, gravit, a bot's display name from the list, else its id", () => {
  const s = listed([conv('a')]);
  assert.equal(senderName('you', s), 'You');
  assert.equal(senderName('gravit', s), 'gravit');
  assert.equal(senderName('buffett', s), 'Buffett Type');
  assert.equal(senderName('ghost', s), 'ghost');
});
