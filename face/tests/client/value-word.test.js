// A value as a word (host/value-word.js), as the strategy card and record draw a number: pure. Moved from the research runs'
// test when Lunhui left (spec 2026-12-10), so the words it draws stay held.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valueWord, itemsWord } from '../../client/js/host/value-word.js';

test('valueWord: scalars as themselves, a short scalar list joined, longer or nested lists by length, objects by fields', () => {
  assert.equal(valueWord('ice'), 'ice'); assert.equal(valueWord(3), '3'); assert.equal(valueWord(0.123456), '0.1235');
  assert.equal(valueWord(null), 'null'); assert.equal(valueWord(true), 'true');
  assert.equal(valueWord(['a', 'b', 'c']), 'a, b, c'); assert.equal(valueWord(['a', 'b', 'c', 'd']), '4 items');
  assert.equal(valueWord([{ x: 1 }]), '1 item'); assert.equal(valueWord([{ x: 1 }, { x: 2 }]), '2 items');
  assert.equal(valueWord({ a: 1, b: 2 }), '2 fields'); assert.equal(valueWord({ a: 1 }), '1 field');
});

test('itemsWord: singular for one, plural otherwise', () => {
  assert.equal(itemsWord(0), '0 items'); assert.equal(itemsWord(1), '1 item'); assert.equal(itemsWord(2), '2 items');
});
