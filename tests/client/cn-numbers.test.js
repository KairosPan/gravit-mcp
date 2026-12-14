// face/tests/client/cn-numbers.test.js — yuan amounts and the two-decimal grammar Markets draws with
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yuan, fix2 } from '../../client/js/render/cn-numbers.js';

test('yuan: the 亿 tier, a dash for none', () => {
  assert.equal(yuan(123456789), '¥1.23亿');
  assert.equal(yuan(null), '—');
});

test('fix2: a minus sign for a negative, never a negative zero', () => {
  assert.equal(fix2(-1.234), '−1.23');
  assert.equal(fix2(-0.001), '0.00');
});
