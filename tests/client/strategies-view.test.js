// The Desk's Memory strategies' view model (strategies-in-memory plan 1 Task 3, interfaces §B): a card and a record shaped
// from the wire for the renderers - the lead, the numbers as words, the local days, the Rules taken out of a thesis, notes
// clamped past NOTE_CLAMP, the research runs through runsView as the strategy page drew them, anything off its type empty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainLine,
  STATUS_TONE, NOTE_CLAMP, EMPTY_ANALYSIS, recordHref, dayMsOf, splitRules, numberWord, bytesWord, cardViewOf, recordViewOf,
} from '../../client/js/host/strategies-view.js';
import { cardWire, recordWire } from './helpers/strategies.js';

test('splitRules takes the Rules section out of the thesis text', () => {
  assert.deepEqual(splitRules('# t\n\n## Thesis\nx\n\n## Rules\n- a\n- b\n\n## Notes\ny'), { body: '# t\n\n## Thesis\nx\n\n## Notes\ny', rules: '## Rules\n- a\n- b' });
  assert.deepEqual(splitRules('no rules'), { body: 'no rules', rules: null });
  assert.deepEqual(splitRules(null), { body: null, rules: null });
  assert.deepEqual(splitRules('# t\n\n## Rules\n- a'), { body: '# t', rules: '## Rules\n- a' }, 'Rules to the end');
});

test('cardViewOf: Conclusion leads, else Thesis; numbers as words; the record line counts', () => {
  const v = cardViewOf(cardWire());
  assert.equal(v.lead, 'conclusion');
  assert.equal(v.text, cardWire().oneLine);
  assert.equal(v.href, '#/desk/memory/strategy/lunhui-s01-repair');
  assert.equal(v.tone, 'live');
  assert.equal(v.runs, 3);
  assert.deepEqual(v.decisions, { count: 0, measured: 0 });
  assert.equal(new Date(v.journalMs).getDate(), 28);
  const thesis = cardViewOf(cardWire({ oneLine: null }));
  assert.equal(thesis.lead, 'thesis');
  assert.equal(thesis.text, cardWire().thesisFirstLine.replaceAll('**', ''), 'the first line as plain text');
  assert.match(thesis.text, /^假设：主线分歧后/);
  assert.equal(cardViewOf(cardWire({ oneLine: null, thesisFirstLine: '## The **gap** fades' })).text, 'The gap fades', 'a heading line');
  assert.equal(cardViewOf(cardWire({ oneLine: '**kept** as written' })).text, '**kept** as written', 'a conclusion is not reduced');
  const bare = cardViewOf(cardWire({ oneLine: null, thesisFirstLine: null }));
  assert.equal(bare.lead, null);
  assert.equal(bare.text, null);
  assert.deepEqual(cardViewOf(cardWire({ numbers: [{ k: 'seal_ratio', v: 0.705123 }, { k: 'n', v: 4 }] })).numbers, [{ k: 'seal_ratio', v: '0.7051' }, { k: 'n', v: '4' }]);
  assert.equal(cardViewOf(cardWire({ status: 'retired' })).tone, 'down');
  assert.deepEqual(Object.keys(STATUS_TONE), ['idea', 'researching', 'validated', 'paper', 'retired']);
});

test('cardViewOf: anything off its type reads as its field\'s empty value', () => {
  const v = cardViewOf(cardWire({ title: 3, status: 'bogus', next: {}, numbers: [{ k: 'x', v: '1' }, { k: 'y', v: Number.NaN }, null, { k: 'z', v: 2 }], last: 'nope', journalLast: '27 Oct', decisions: null, runs: 'x' }));
  assert.deepEqual([v.title, v.status, v.tone, v.next, v.lastMs, v.journalMs, v.runs], [null, null, null, null, null, null, 0]);
  assert.deepEqual(v.numbers, [{ k: 'z', v: '2' }]);
  assert.deepEqual(v.decisions, { count: 0, measured: 0 });
});

test('cardViewOf lastMs: a folder card\'s midnight-Z last is its journal day local, never a day early; else the instant', () => {
  const folder = cardViewOf(cardWire({ last: '2026-10-28T00:00:00.000Z', journalLast: '2026-10-28' }));
  assert.equal(folder.lastMs, dayMsOf('2026-10-28'));
  assert.equal(new Date(folder.lastMs).getDate(), 28);
  assert.equal(cardViewOf(cardWire()).lastMs, Date.parse('2026-10-28T01:40:12.000Z'));
  assert.equal(cardViewOf(cardWire({ last: '2026-10-28T00:00:00.000Z', journalLast: '2026-10-27' })).lastMs, Date.parse('2026-10-28T00:00:00.000Z'), 'another day: the instant');
  assert.equal(cardViewOf(cardWire({ last: null })).lastMs, null);
});

test('dayMsOf is local midnight of a real day, null otherwise', () => {
  assert.equal(new Date(dayMsOf('2026-10-27')).getDate(), 27);
  assert.equal(new Date(dayMsOf('2026-10-27')).getHours(), 0);
  assert.equal(dayMsOf('2026-02-30'), null);
  assert.equal(dayMsOf('27 Oct'), null);
  assert.equal(dayMsOf(null), null);
});

test('numberWord and bytesWord', () => {
  assert.deepEqual([numberWord(4), numberWord(0.705123), numberWord(-1.5), numberWord(Number.NaN)], ['4', '0.7051', '-1.5', '']);
  assert.deepEqual([bytesWord(343), bytesWord(4776), bytesWord(3 * 1024 * 1024), bytesWord(-1), bytesWord('x')], ['343 B', '4.7 KB', '3.0 MB', '—', '—']);
  assert.equal(recordHref('a b'), '#/desk/memory/strategy/a%20b');
});

test('recordViewOf: notes clamp past NOTE_CLAMP, the runs through runsView with the latest run\'s chips, earlier versions split as the current', () => {
  const v = recordViewOf(recordWire().strategy);
  assert.deepEqual(v.notes.map(n => n.id), ['e-20261028-4c1d9e07', 'e-20261027-b82f6a10', 'e-20261019-0d5e3a92'], "keyed by each note's id");
  assert.equal(v.notesMore, false);
  assert.equal(recordViewOf(recordWire({ notesMore: true }).strategy).notesMore, true, 'older notes left out');
  assert.equal(v.notes.find(n => n.text.length > NOTE_CLAMP).long, true);
  assert.equal(v.notes[1].long, false);
  assert.deepEqual(v.notes[0].runs, ['20261028T012958Z-3f9a1c2e', '20261028T012455Z-5a6b7c8d']);
  assert.equal(new Date(v.notes[0].ms).getDate(), 28, 'a note with its day is that local day');
  assert.deepEqual(v.analysis.latest.chips.map(c => c.text), ['leader', 'mode: WAIT', 'counterevidence: 5 items']);
  assert.equal(v.analysis.rows.length, 3);
  assert.equal(v.analysis.rows.filter(r => !r.sealed).length, 1);
  const none = recordViewOf(recordWire({ analysis: undefined }).strategy).analysis;
  assert.deepEqual([none.latest, none.rows, none.omitted, none.empty], [null, [], 0, 'no runs yet'], 'no analysis/: the empty words');
  assert.ok(v.thesis.rules.startsWith('## Rules'));
  assert.equal(v.thesis.version, 3);
  assert.equal(v.thesis.body.includes('## Rules'), false);
  assert.equal(v.thesis.earlier.length, 2);
  assert.ok(v.thesis.earlier[0].rules.startsWith('## Rules'));
  assert.equal(v.thesis.earlier[0].ms, Date.parse('2026-10-24T03:00:00.000Z'));
  assert.equal(v.thesis.earlier[1].reason, null);
  assert.equal(v.tasks[0].href, '#/task/t2');
  assert.equal(v.card.name, 'lunhui-s01-repair');
  assert.deepEqual([v.setBy, v.statusChanges, v.decisions.length, v.folder], ['gravit', 3, 2, 'strategies/lunhui-s01-repair/']);
  assert.deepEqual(v.files, [{ path: 'THESIS.md', size: 4776 }, { path: 'status.yaml', size: 343 }]);
});

test('recordViewOf: a note without its day is its instant; off-type fields read empty', () => {
  const w = recordWire({ notes: [{ t: '2026-10-28T01:40:12.000Z', on: null, by: 5, text: 'x', refs: null }, 'junk'], notesMore: 'yes', thesis: null, files: 'x', tasks: [{ id: 't9' }], decisions: {}, setBy: 1, statusChanges: 'x', folder: null, analysis: 'x' }).strategy;
  const v = recordViewOf(w);
  assert.deepEqual(v.notes, [{ id: 'n0', ms: Date.parse('2026-10-28T01:40:12.000Z'), by: '', text: 'x', long: false, runs: [], decisions: [], views: [] }]);
  assert.deepEqual(v.thesis, { version: 0, body: null, rules: null, wrongIf: null, earlier: [] });
  assert.deepEqual([v.files, v.decisions, v.setBy, v.statusChanges, v.folder], [[], [], null, 0, '']);
  assert.deepEqual(v.tasks, [{ id: 't9', href: '#/task/t9', title: '', state: '' }]);
  assert.equal(v.notesMore, false, 'notesMore off its type: none left out');
  const ids = recordViewOf(recordWire({ notes: [{ id: '', text: 'a' }, { id: 7, text: 'b' }, { id: 'e-1', text: 'c' }] }).strategy).notes.map(n => n.id);
  assert.deepEqual(ids, ['n0', 'n1', 'e-1'], 'a note without an id of its own keeps its place');
  assert.equal(v.analysis.empty, 'no runs yet');
  assert.deepEqual(EMPTY_ANALYSIS, { runs: [], runsOmitted: 0, latestRun: null });
  assert.equal(recordViewOf(null).card.name, '');
});

test('plainLine: a thesis line as plain text - no heading, list or quote marker, no emphasis or code marks; snake_case kept', () => {
  assert.equal(plainLine('# Title'), 'Title');
  assert.equal(plainLine('### **Bold** head'), 'Bold head');
  assert.equal(plainLine('- an item'), 'an item');
  assert.equal(plainLine('1. first'), 'first');
  assert.equal(plainLine('> - quoted *item*'), 'quoted item');
  assert.equal(plainLine('`seal_ratio` above __half__ and _soon_'), 'seal_ratio above half and soon');
  assert.equal(plainLine('**假设**：一'), '假设：一');
  assert.equal(plainLine('2*3 and a_b_c stay'), '2*3 and a_b_c stay');
  assert.equal(plainLine('#hashtag'), '#hashtag', 'no space, no heading');
  assert.equal(plainLine('  ** '), null);
  assert.equal(plainLine(null), null);
});

test('an empty or blank Conclusion, Next or falsification reads as none, so no label draws over nothing', () => {
  for (const blank of ['', '  \n']) {
    const card = cardViewOf(cardWire({ oneLine: blank, next: blank, thesisFirstLine: 'The gap fades' }));
    assert.deepEqual([card.lead, card.text, card.next], ['thesis', 'The gap fades', null], 'Thesis leads in place of an empty Conclusion');
    const w = recordWire().strategy;
    const v = recordViewOf({ ...w, thesis: { ...w.thesis, wrongIf: blank, earlier: [{ ...w.thesis.earlier[0], wrongIf: blank }] } });
    assert.equal(v.thesis.wrongIf, null);
    assert.equal(v.thesis.earlier[0].wrongIf, null);
  }
  const kept = cardViewOf(cardWire({ next: 'Grade the card' }));
  assert.equal(kept.next, 'Grade the card', 'a Next with words is kept');
});
