// face/tests/quiet-hours.test.ts
/** The quiet window read in process (src/quiet-hours.ts, spec §5.9): the face's copy of the Account's `quietHolds`,
 * tied to account/src/portfolio/identity/kinds.ts by reading both files as text (as tests/phone-bridge.test.ts ties
 * src/phone.ts `WIRE_ID`: the face never imports the account's package), the window on New York's clock on an EST and
 * an EDT date, and the Account's identity answer read as a window, off, or not read. Offline. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { quietHolds, quietOfIdentity, type QuietWindow } from "../src/quiet-hours.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const FACE_COPY = join(HERE, "../src/quiet-hours.ts");
const ACCOUNT_RULE = join(HERE, "../../account/src/portfolio/identity/kinds.ts");
const T = (iso: string): number => Date.parse(iso);

/** The text of `file` from `start` to the end of the first top-level block that follows it (a line `}`). */
function block(text: string, start: string, file: string): string {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `${start} in ${file}`);
  const to = text.indexOf("\n}\n", from);
  assert.ok(to > from, `the end of ${start} in ${file}`);
  return text.slice(from, to + 2);
}

/** One line of `file`, from `start` to its end. */
function line(text: string, start: string, file: string): string {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `${start} in ${file}`);
  const to = text.indexOf("\n", from);
  return text.slice(from, to < 0 ? undefined : to);
}

/** The rule's text as both files carry it: its kind's type (the Account's `PhoneKind`, the face's `string`) and the
 * `Set` type arguments removed, as the only difference allowed. */
const untyped = (text: string): string => text.replace(/\b(ReadonlySet|Set)<(?:PhoneKind|string)>/g, "$1").replace(/\bkind: (?:PhoneKind|string)\b/g, "kind");

test("the copy is the Account's", () => {
  const texts = [FACE_COPY, ACCOUNT_RULE].map((file) => ({ file, text: readFileSync(file, "utf8") }));
  const rule = texts.map(({ file, text }) => untyped(block(text, "const ALWAYS_GOES", file)));
  assert.match(rule[0], /export function quietHolds\(kind, at: number, quiet: \{ from: string; to: string \} \| null\): boolean \{/);
  assert.equal(rule[0], rule[1], "from const ALWAYS_GOES to the end of quietHolds, the kind's type aside");
  for (const start of ["const isClock = ", "const minutesOf = ", "const NEW_YORK = "]) {
    const [face, account] = texts.map(({ file, text }) => line(text, start, file));
    assert.equal(face, account, start);
  }
  const [face, account] = texts.map(({ file, text }) => block(text, "function newYorkMinute(", file));
  assert.equal(face, account, "newYorkMinute");
});

test("the window: its start in, its end out, across midnight, off when null", () => {
  const night: QuietWindow = { from: "21:00", to: "07:00" };
  /* EST (UTC-5): Thursday 2026-12-03 21:00 ET is 2026-12-04T02:00Z; EDT (UTC-4): 2026-07-15 21:00 ET is 2026-07-16T01:00Z */
  for (const [season, at] of [
    ["EST", { before: "2026-12-04T01:59:00Z", start: "2026-12-04T02:00:00Z", last: "2026-12-04T11:59:00Z", end: "2026-12-04T12:00:00Z" }],
    ["EDT", { before: "2026-07-16T00:59:00Z", start: "2026-07-16T01:00:00Z", last: "2026-07-16T10:59:00Z", end: "2026-07-16T11:00:00Z" }],
  ] as const) {
    assert.equal(quietHolds("alert", T(at.before), night), false, `${season}: 20:59 ET is before the window`);
    assert.equal(quietHolds("alert", T(at.start), night), true, `${season}: 21:00 ET, its start, is in`);
    assert.equal(quietHolds("alert", T(at.last), night), true, `${season}: 06:59 ET, after midnight, is in`);
    assert.equal(quietHolds("alert", T(at.end), night), false, `${season}: 07:00 ET, its end, is out`);
    for (const kind of ["urgent", "chat"]) assert.equal(quietHolds(kind, T(at.start), night), false, `${season}: ${kind} is never held`);
  }
  const day: QuietWindow = { from: "09:00", to: "17:00" };
  assert.equal(quietHolds("alert", T("2026-12-03T17:00:00Z"), day), true, "12:00 ET inside a window that does not cross midnight");
  assert.equal(quietHolds("alert", T("2026-12-03T13:59:00Z"), day), false, "08:59 ET before it");
  assert.equal(quietHolds("alert", T("2026-12-03T22:00:00Z"), day), false, "17:00 ET, its end");
  for (const quiet of [null, { from: "25:00", to: "07:00" }, { from: "09:00", to: "09:00" }]) {
    for (const iso of ["2026-12-04T02:00:00Z", "2026-12-04T11:59:00Z", "2026-12-03T14:00:00Z", "2026-12-03T17:00:00Z"]) {
      assert.equal(quietHolds("alert", T(iso), quiet), false, `${JSON.stringify(quiet)} holds nothing at ${iso}`);
    }
  }
});

test("quietOfIdentity", () => {
  assert.deepEqual(
    quietOfIdentity({ status: 200, body: '{"ok":true,"quiet":{"from":"21:00","to":"07:00","zone":"America/New_York"}}' }),
    { ok: true, quiet: { from: "21:00", to: "07:00" } },
  );
  assert.deepEqual(quietOfIdentity({ status: 200, body: '{"ok":true,"quiet":null}' }), { ok: true, quiet: null });
  assert.deepEqual(quietOfIdentity({ unreachable: "ECONNREFUSED" }), { ok: false, reason: "the Account did not answer: ECONNREFUSED" });
  assert.deepEqual(quietOfIdentity({ status: 503, body: '{"ok":false,"unreachable":"disabled"}' }), { ok: false, reason: "the Account answered 503" });
  assert.deepEqual(quietOfIdentity({ status: 200, body: '{"ok":true,"networks":[]}' }), { ok: false, reason: "the Account's identity answer has no quiet" });
  for (const body of ["not json", "[]", "null", '{"ok":true,"quiet":"21:00"}', '{"ok":true,"quiet":{"from":"21:00"}}', '{"ok":true,"quiet":{"from":21,"to":7}}']) {
    assert.deepEqual(quietOfIdentity({ status: 200, body }), { ok: false, reason: "the Account's identity answer has no quiet" }, body);
  }
});
