// The Desk's Memory strategies' source (strategies-in-memory plan 4 Task 9, interfaces §B): memorySource reads the memory's
// two routes, GET /data/memory/strategies and GET /data/memory/strategy?name=, each answer without its `ok`; a refusal
// rejects as getJson rejects it (the status, and the body the route sent), so a 404 and a 400 reach the host as plan 1's
// contract has them. Folders are read nowhere: folderSource is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memorySource } from '../../client/js/host/strategy-sources.js';
import { cardWire, s02CardWire, recordWire } from './helpers/strategies.js';

// a refusal as app.js getJsonVia makes one: the path and status in its message, the status, the route's body
const refused = (path, status, body) => Object.assign(new Error(`${path}: HTTP ${status}`), { status, body });

test('memorySource.list reads the cards route and drops ok', async () => {
  const src = memorySource({ getJson: async p => { assert.equal(p, '/data/memory/strategies'); return { ok: true, connected: true, strategies: [] }; } });
  assert.deepEqual(await src.list(), { connected: true, strategies: [] });
  const cards = memorySource({ getJson: async () => ({ ok: true, connected: true, strategies: [cardWire(), s02CardWire()] }) });
  assert.deepEqual(await cards.list(), { connected: true, strategies: [cardWire(), s02CardWire()] }, 'the cards as served, in their order');
});

test('memorySource.record encodes the name; a 404 and a 400 reject as the route answered', async () => {
  const reads = [];
  const wire = recordWire();
  const src = memorySource({
    getJson: async p => {
      reads.push(p);
      if (p === '/data/memory/strategy?name=lunhui-s01-repair') return { ok: true, ...wire };
      if (p === '/data/memory/strategy?name=ghost') throw refused(p, 404, { ok: false, error: 'no such strategy' });
      throw refused(p, 400, { ok: false, error: "the request's parameters do not fit" });
    },
  });
  assert.deepEqual(await src.record('lunhui-s01-repair'), wire);
  await assert.rejects(src.record('ghost'), e => e.status === 404 && e.body?.error === 'no such strategy');
  await assert.rejects(src.record('市场 情绪/../x?y=1&z'), e => e.status === 400);
  assert.deepEqual(reads, [
    '/data/memory/strategy?name=lunhui-s01-repair',
    '/data/memory/strategy?name=ghost',
    '/data/memory/strategy?name=%E5%B8%82%E5%9C%BA%20%E6%83%85%E7%BB%AA%2F..%2Fx%3Fy%3D1%26z',
  ], 'one read each, the name encoded whole');
});

test('memorySource passes a not-connected answer through', async () => {
  const off = { connected: false, why: 'no-home', say: 'no memory here: run gravit-memory init (npx --no gravit-memory init)', command: 'npx --no gravit-memory init' };
  const src = memorySource({ getJson: async () => ({ ok: true, ...off }) });
  assert.deepEqual(await src.list(), off);
  assert.deepEqual(await src.record('lunhui-s01-repair'), off);
});

test('memorySource: a failed read rejects as it failed; a 503, 502 or 504 carries its status', async () => {
  for (const status of [503, 502, 504, 500]) {
    const err = refused('/data/memory/strategies', status, { ok: false, error: 'x' });
    const src = memorySource({ getJson: async () => { throw err; } });
    await assert.rejects(src.list(), e => e === err, String(status));
    await assert.rejects(src.record('lunhui-s01-repair'), e => e === err, String(status));
  }
});

test('strategy-sources.js no longer exports folderSource or the folder readers', async () => {
  const mod = await import('../../client/js/host/strategy-sources.js');
  for (const gone of ['folderSource', 'cardOfFolder', 'recordOfFolder', 'thesisOfMarkdown', 'NAME_RE', 'STATUSES']) assert.equal(gone in mod, false, gone);
  assert.deepEqual(Object.keys(mod), ['memorySource']);
});

test('the source reads no folder route', () => {
  const text = readFileSync(new URL('../../client/js/host/strategy-sources.js', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /\/data\/channels|\/data\/tasks|postJson/);
});
