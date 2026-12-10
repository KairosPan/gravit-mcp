// The Desk's Memory strategies' folder source (strategies-in-memory plan 1 Task 1, interfaces §B): the two wire shapes built
// from today's strategy folders through /data/channels.json, POST /data/channels/overview and /data/tasks - only folders of
// a strategy's name, a failed overview leaving its card to the listing, the run blocks passed through, nothing invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAME_RE, STATUSES, thesisOfMarkdown, cardOfFolder, recordOfFolder, folderSource } from '../../client/js/host/strategy-sources.js';
import { CHANNELS, TASKS, overviewOf, cardWire, recordWire } from './helpers/strategies.js';

test('thesisOfMarkdown: the title, the text without its Falsification, the falsification, the first line under Thesis', () => {
  const md = '# S01 x\n\n**Status:** idea\n\n## Thesis\n**假设**：一\n\n## Rules\n- a\n\n## Falsification\n不是见涨就算修复\n';
  assert.deepEqual(thesisOfMarkdown(md), { title: 'S01 x', text: '# S01 x\n\n**Status:** idea\n\n## Thesis\n**假设**：一\n\n## Rules\n- a', wrongIf: '不是见涨就算修复', firstLine: '**假设**：一' });
  assert.deepEqual(thesisOfMarkdown(null), { title: null, text: null, wrongIf: null, firstLine: null });
  assert.equal(thesisOfMarkdown('# t\n\n## Falsification\n\n## After\nx').wrongIf, null, 'an empty section is none');
});

test('thesisOfMarkdown: the falsification ends at the next section, which stays in the text; no heading, no title', () => {
  const md = '# t\n\n## Falsification\nwrong if a\n### detail\nb\n\n## After\nx';
  assert.deepEqual(thesisOfMarkdown(md), { title: 't', text: '# t\n\n## After\nx', wrongIf: 'wrong if a\n### detail\nb', firstLine: null });
  assert.deepEqual(thesisOfMarkdown('just words\n\n## Thesis\n\n  first  \nsecond\n## Rules\n- a'), { title: null, text: 'just words\n\n## Thesis\n\n  first  \nsecond\n## Rules\n- a', wrongIf: null, firstLine: 'first' });
  assert.equal(thesisOfMarkdown('## Thesis\n\n## Rules\n- a').firstLine, null, 'an empty Thesis section has no first line');
});

test('cardOfFolder maps the row and its overview, inventing nothing', () => {
  const row = CHANNELS.channels[1];
  const card = cardOfFolder(row, overviewOf(row.name));
  assert.equal(card.status, 'researching');
  assert.deepEqual(card.numbers, [{ k: 'registered_stocks', v: 4 }, { k: 'seal_ratio', v: 0.7051 }], 'a value that is no finite number is dropped');
  assert.equal(card.last, '2026-10-27T00:00:00.000Z');
  assert.equal(card.journalLast, '2026-10-27');
  assert.deepEqual([card.notes, card.versions], [3, 1]);
  assert.deepEqual(card.decisions, { count: 0, measured: 0 });
  assert.deepEqual(card.runs, { count: 3, newest: overviewOf(row.name).body.runs[0].run });
  const bare = cardOfFolder({ ...row, status: 'live' }, null);
  assert.deepEqual([bare.status, bare.title, bare.oneLine, bare.last, bare.versions], ['idea', null, null, null, 0], 'no overview: the row alone; a word off the five is idea');
});

test('cardOfFolder: the title and first line from the thesis; a template or blank thesis, an empty number and off-type blocks are none', () => {
  const row = CHANNELS.channels[1];
  const card = cardOfFolder(row, overviewOf(row.name));
  assert.deepEqual([card.name, card.title, card.thesisFirstLine], ['lunhui-s01-repair', 'S01 主线核心分歧修复', overviewOf(row.name).body.thesis.markdown.split('\n')[5]]);
  assert.match(card.oneLine, /^S01 主线核心分歧修复 — a daily registration/);
  const template = cardOfFolder(row, { status: {}, body: { thesis: { markdown: '# <strategy name>\n\n## Thesis\nWhat market behavior does this capture, and why does it exist?', isTemplate: true } } });
  assert.deepEqual([template.title, template.thesisFirstLine, template.versions], [null, null, 0]);
  assert.equal(cardOfFolder(row, { status: {}, body: { thesis: { markdown: ' \n', isTemplate: false } } }).versions, 0, 'a blank THESIS.md holds no thesis');
  const odd = cardOfFolder(row, { status: { status: 'paper', numbers: { empty: '', blank: ' ', n: 2, flag: 'true', big: 'Infinity' } }, body: { journal: 'no', runs: { a: 1 }, runsOmitted: '2', latestRun: [] } });
  assert.equal(odd.status, 'paper', "the overview's status before the row's");
  assert.deepEqual(odd.numbers, [{ k: 'n', v: 2 }], 'an empty value is no zero');
  assert.deepEqual([odd.notes, odd.last, odd.runs], [0, null, { count: 0, newest: null }]);
});

test('recordOfFolder: notes newest first with their run refs, the run blocks as served, files without dot names, tasks newest first', () => {
  const row = CHANNELS.channels[1];
  const rec = recordOfFolder(row, overviewOf(row.name), TASKS.tasks);
  assert.deepEqual(rec.thesis.earlier, []);
  assert.equal(rec.thesis.version, 1);
  assert.equal(rec.notes[0].on, '2026-10-27');
  assert.equal(rec.notes[0].by, '');
  assert.equal(rec.notes[0].refs.runs.length, 2);
  assert.deepEqual(rec.notes[2].refs, { runs: [], decisions: [], views: [] });
  const body = overviewOf(row.name).body;
  assert.deepEqual(rec.analysis, { runs: body.runs, runsOmitted: body.runsOmitted, latestRun: body.latestRun }, 'passed through as the overview serves them');
  assert.equal('runs' in rec, false, 'no RunManifest list: the amended wire carries analysis');
  const s02 = recordOfFolder(CHANNELS.channels[2], overviewOf('lunhui-s02-rotation'), []);
  assert.deepEqual(s02.analysis, { runs: [], runsOmitted: 0, latestRun: null }, 'no analysis/: the empty blocks');
  assert.ok(!rec.files.some(f => f.path.startsWith('.')));
  assert.deepEqual(rec.tasks.map(t => t.id), ['t2', 't1']);
  assert.deepEqual([rec.setBy, rec.statusChanges, rec.decisions, rec.folder], [null, 0, [], 'strategies/lunhui-s01-repair/']);
});

test('recordOfFolder: the thesis without its falsification, a note dated at midnight UTC, run refs distinct and at most ten, the task rows', () => {
  const row = CHANNELS.channels[1];
  const rec = recordOfFolder(row, overviewOf(row.name), TASKS.tasks);
  assert.equal(rec.card.name, 'lunhui-s01-repair');
  assert.doesNotMatch(rec.thesis.text, /Falsification/);
  assert.match(rec.thesis.text, /^# S01 主线核心分歧修复[\s\S]*## Rules/);
  assert.match(rec.thesis.wrongIf, /^\*\*不是见涨就算修复\*\*/);
  assert.equal(rec.notes[0].t, '2026-10-27T00:00:00.000Z');
  assert.deepEqual(rec.notes[1].refs.runs, ['20261026T012458Z-e1f2a3b4', '20261023T012502Z-b5c6d7e8'], 'a run named twice is one ref, in the order first named');
  assert.deepEqual(rec.files, [{ path: 'journal.md', size: 611 }, { path: 'status.yaml', size: 343 }, { path: 'THESIS.md', size: 4776 }]);
  assert.deepEqual(rec.tasks[0], { id: 't2', title: 'Register S01 for 2026-10-28', state: 'running' });
  const many = Array.from({ length: 12 }, (_, i) => `202610${String(i + 10).padStart(2, '0')}T010000Z-0000000${i % 10}`).join(' and ');
  const busy = recordOfFolder(row, { status: {}, body: { journal: [{ date: '2026-10-30', text: many }] } }, [{ ...TASKS.tasks[0], strategy: undefined }]);
  assert.equal(busy.notes[0].refs.runs.length, 10);
  assert.deepEqual(busy.tasks, [], 'a task naming no strategy is not this one');
  const none = recordOfFolder(row, null, null);
  assert.deepEqual([none.thesis, none.notes, none.files, none.tasks], [{ version: 0, text: null, wrongIf: null, earlier: [] }, [], [], []]);
});

test('the folder source builds exactly the wire fields the memory serves', () => {
  const row = CHANNELS.channels[1];
  const rec = recordOfFolder(row, overviewOf(row.name), TASKS.tasks);
  assert.deepEqual(Object.keys(rec).sort(), Object.keys(recordWire().strategy).sort());
  assert.deepEqual(Object.keys(rec.card).sort(), Object.keys(cardWire()).sort());
  assert.deepEqual(Object.keys(rec.thesis).sort(), Object.keys(recordWire().strategy.thesis).sort());
  assert.deepEqual(Object.keys(rec.notes[0]).sort(), Object.keys(recordWire().strategy.notes[0]).sort());
  assert.deepEqual(Object.keys(rec.analysis).sort(), Object.keys(recordWire().strategy.analysis).sort());
  assert.ok(STATUSES.includes(rec.card.status));
  assert.ok(Object.isFrozen(STATUSES));
  assert.equal(NAME_RE.test('市场情绪'), false);
  assert.equal(NAME_RE.test('a'), false, 'two characters at least');
  assert.equal(NAME_RE.test('-ab'), false);
  assert.equal(NAME_RE.test(`a${'b'.repeat(39)}`), true);
  assert.equal(NAME_RE.test(`a${'b'.repeat(40)}`), false, 'forty characters at most');
});

test('folderSource.list: strategies of the shape only, one overview each; a failed overview leaves its card from the row', async () => {
  const posted = [];
  const src = folderSource({ getJson: async p => { assert.equal(p, '/data/channels.json'); return CHANNELS; },
    postJson: async (p, b) => { posted.push(b.workspaceId); if (b.workspaceId === 'w-s02') throw Object.assign(new Error('HTTP 500'), { status: 500 }); return overviewOf('lunhui-s01-repair'); } });
  const wire = await src.list();
  assert.equal(wire.connected, true);
  assert.deepEqual(wire.strategies.map(s => s.name), ['lunhui-s01-repair', 'lunhui-s02-rotation'], 'newest last first, a null last after; root, gone and 市场情绪 skipped');
  assert.deepEqual(posted.sort(), ['w-s01', 'w-s02']);
  assert.equal(wire.strategies[1].status, 'idea');
});

test('folderSource.list: ties by name; a listing that is not ok, or that throws, rejects', async () => {
  const twins = { ...CHANNELS, channels: [{ ...CHANNELS.channels[2], workspaceId: 'w-b', name: 'b-2' }, { ...CHANNELS.channels[2], workspaceId: 'w-a', name: 'a-1' }] };
  const src = folderSource({ getJson: async () => twins, postJson: async (p, b) => { assert.equal(p, '/data/channels/overview'); return { ok: true, status: {}, body: { journal: [{ date: '2026-10-20', text: b.workspaceId }] } }; } });
  assert.deepEqual((await src.list()).strategies.map(s => [s.name, s.last]), [['a-1', '2026-10-20T00:00:00.000Z'], ['b-2', '2026-10-20T00:00:00.000Z']]);
  const failed = { ok: false, error: 'listing failed' };
  await assert.rejects(folderSource({ getJson: async () => failed, postJson: async () => assert.fail('no overview') }).list(), e => e.body === failed);
  await assert.rejects(folderSource({ getJson: async () => null, postJson: async () => assert.fail('no overview') }).list(), /listing failed/);
  const down = Object.assign(new Error('/data/channels.json: HTTP 500'), { status: 500 });
  await assert.rejects(folderSource({ getJson: async () => { throw down; }, postJson: async () => assert.fail('no overview') }).list(), e => e === down);
  const sync = folderSource({ getJson: async () => CHANNELS, postJson: () => { throw new Error('refused at once'); } });
  assert.deepEqual((await sync.list()).strategies.map(s => s.last), [null, null], 'an overview refused at once is a failed overview too');
});

test('folderSource.record: an unknown or ill-shaped name rejects with 404 or 400; a failed tasks read leaves no tasks', async () => {
  const src = folderSource({ getJson: async p => (p === '/data/tasks' ? Promise.reject(new Error('down')) : CHANNELS), postJson: async () => overviewOf('lunhui-s01-repair') });
  const ok = await src.record('lunhui-s01-repair');
  assert.equal(ok.connected, true);
  assert.deepEqual(ok.strategy.tasks, []);
  await assert.rejects(src.record('ghost'), e => e.status === 404 && e.body?.error === 'no such strategy');
  await assert.rejects(src.record('市场情绪'), e => e.status === 400);
  await assert.rejects(src.record('gone'), e => e.status === 404, 'a vanished directory is no strategy');
});

test("folderSource.record: its row's overview and the tasks naming it; a failed overview rejects as it failed; no name reads nothing", async () => {
  const reads = [];
  const posted = [];
  const src = folderSource({ getJson: async p => { reads.push(p); return p === '/data/tasks' ? TASKS : CHANNELS; }, postJson: async (p, b) => { posted.push([p, b]); return overviewOf('lunhui-s01-repair'); } });
  const ok = await src.record('lunhui-s01-repair');
  assert.deepEqual(reads.sort(), ['/data/channels.json', '/data/tasks']);
  assert.deepEqual(posted, [['/data/channels/overview', { workspaceId: 'w-s01' }]]);
  assert.deepEqual(ok.strategy.tasks.map(t => t.id), ['t2', 't1']);
  assert.equal(ok.strategy.card.name, 'lunhui-s01-repair');
  reads.length = 0;
  for (const bad of [undefined, '', 'A-b', 'a/b', '../x']) await assert.rejects(src.record(bad), e => e.status === 400, String(bad));
  assert.deepEqual(reads, [], 'an ill-shaped name reads nothing');
  const gone = Object.assign(new Error('no such channel'), { status: 404, code: 'no such channel' });
  await assert.rejects(folderSource({ getJson: async () => CHANNELS, postJson: async () => { throw gone; } }).record('lunhui-s01-repair'), e => e === gone);
  await assert.rejects(folderSource({ getJson: async () => ({ ok: false }), postJson: async () => overviewOf('x') }).record('lunhui-s01-repair'), /listing failed/);
});
