// face/tests/client/cn-numbers.test.js — yuan amounts and the digest's two-decimal grammar Markets draws with, and that
// Markets reaches into no Lunhui module for them
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { yuan, fix2, signedPct } from '../../client/js/render/cn-numbers.js';

test('yuan: the 亿 tier, a dash for none', () => {
  assert.equal(yuan(123456789), '¥1.23亿');
  assert.equal(yuan(null), '—');
});

test('fix2 and signedPct: a minus sign for a negative, never a negative zero', () => {
  assert.equal(fix2(-1.234), '−1.23');
  assert.equal(fix2(-0.001), '0.00');
  assert.equal(signedPct(1.5), '+1.50%');
  assert.equal(signedPct(0), '0.00%');
});

test('render/markets.js imports nothing from ./lunhui/', () => {
  const src = readFileSync(new URL('../../client/js/render/markets.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from\s*['"]\.\/lunhui\//);
});
