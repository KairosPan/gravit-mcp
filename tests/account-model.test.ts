import assert from "node:assert/strict";
import test from "node:test";
import {
  money, number, sign, signedMoney,
} from "../client/js/wire/account-model.js";

test("missing and malformed broker amounts never become zero or a balance", () => {
  for (const value of [undefined, null, "", " \n ", true, false, {}, [], [3], NaN, Infinity, -Infinity, "NaN", "Infinity", "n/a"]) {
    assert.equal(number(value), null);
    assert.equal(money(value), "—");
    assert.equal(signedMoney(value), "—");
    assert.equal(sign(value), "");
  }
  for (const value of [0, "0", " 0 ", -0]) assert.equal(number(value), 0);
  assert.equal(number(" 12.5 "), 12.5);
  assert.equal(number(-12.5), -12.5);
});

test("amounts use the account currency and preserve explicit loss signs", () => {
  assert.equal(money("1234.5"), "$1,234.50");
  assert.equal(money("1234.5", " usd "), "$1,234.50");
  assert.equal(money("1234.5", "eur"), "EUR 1,234.50");
  assert.equal(money(-1234.5, "HKD"), "-HKD 1,234.50");
  assert.equal(signedMoney("10.25", "USD"), "+$10.25");
  assert.equal(signedMoney("-10.25", "USD"), "-$10.25");
  assert.equal(signedMoney("-10.25", "EUR"), "-EUR 10.25");
  assert.equal(signedMoney(0), "$0.00");
  assert.equal(signedMoney(-0), "$0.00");
  assert.equal(money(-0), "$0.00");
});

test("color reads the amount's sign, while flat stays neutral", () => {
  assert.equal(sign("0.05"), "pos");
  assert.equal(sign("-0.05"), "neg");
  assert.equal(sign(0), "");
  assert.equal(sign(-0), "");
});
