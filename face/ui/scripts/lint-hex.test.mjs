import assert from "node:assert/strict";
import { test } from "node:test";

import { hexHits, lintHex } from "./lint-hex.mjs";

test("a hex colour is a hit, and a route or word is not", () => {
  const [long, short] = ["ABC123", "fff"].map((digits) => "#" + digits);
  assert.deepEqual(hexHits(`fill: ${long}; border: ${short}`), [long, short]);
  assert.deepEqual(hexHits("open /kitchen-sink and #/markets"), []);
  assert.deepEqual(hexHits("the token file is tokens.css"), []);
});

test("the app source has no raw hex outside the token file", () => {
  assert.deepEqual(lintHex(), []);
});
