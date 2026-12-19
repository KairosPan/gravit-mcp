// face/tests/desk-pictures.test.ts
import test, { after as afterAll } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deskDir } from "../src/desk.ts";
import { MEDIA_HEADERS, PICTURES_DIR, PICTURES_FILE, createPictureStore, pictureId, registerDeskMediaRoute } from "../src/desk-pictures.ts";
import { recorder } from "./route-recorder.ts";
import type { PreviewResult } from "../src/link-preview.ts";

const homes: string[] = [];
afterAll(() => Promise.all(homes.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));
const home = async (): Promise<string> => {
  const made = await mkdtemp(join(tmpdir(), "face-desk-pictures-"));
  homes.push(made);
  return made;
};
const ledgerLines = async (h: string): Promise<Record<string, unknown>[]> => {
  const text = await readFile(join(deskDir(h), PICTURES_FILE), "utf8").catch(() => "");
  return text.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown>);
};
const A = "https://example.com/a";
const B = "https://example.com/b";
const png = (n: number): PreviewResult => ({ ok: true, preview: { picture: { bytes: new Uint8Array(n).fill(7), type: "image/png" }, title: "T", site: "S" } });
const NOW = Date.parse("2026-11-24T15:00:00.000Z");

/** A stand-in reader that records its calls. */
function reader(answer: (url: string) => Promise<PreviewResult> | PreviewResult = () => png(4)): { calls: string[]; read: (u: string) => Promise<PreviewResult>; maxInFlight: () => number } {
  const calls: string[] = [];
  let inFlight = 0;
  let max = 0;
  return {
    calls,
    maxInFlight: () => max,
    read: async (url) => {
      calls.push(url);
      inFlight += 1;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return answer(url);
    },
  };
}

test("pictureId is the first 32 hex characters of the link's sha256", () => {
  assert.equal(pictureId("https://www.cnbc.com/2026/11/18/intel-first-18a-foundry-customer.html"), "f2e7024f990553e1dcae0a387a9d4704");
});

test("a read picture is stored under its id and named in the ledger", async () => {
  const h = await home();
  const r = reader();
  const store = createPictureStore(h, { read: r.read, now: () => NOW });
  store.enqueue([A]);
  await store.idle();
  const id = pictureId(A);
  assert.deepEqual(store.lookup(A), { id, title: "T", site: "S" });
  const path = join(deskDir(h), "pictures", id + ".png");
  assert.deepEqual(store.file(id), { path, type: "image/png" });
  assert.deepEqual([...(await readFile(path))], [7, 7, 7, 7]);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(join(deskDir(h), "pictures"))).mode & 0o777, 0o700);
  assert.deepEqual(await ledgerLines(h), [
    { t: new Date(NOW).toISOString(), kind: "read", url: A, id, ok: true, file: id + ".png", type: "image/png", bytes: 4, title: "T", site: "S" },
  ]);
});

test("each link is read once, ever: queued twice, cited again, or after a restart", async () => {
  const h = await home();
  const r = reader();
  const store = createPictureStore(h, { read: r.read });
  store.enqueue([A, A, B]);
  store.enqueue([A]);
  await store.idle();
  assert.deepEqual(r.calls, [A, B]);
  store.enqueue([A, B]);
  await store.idle();
  assert.deepEqual(r.calls, [A, B]);
  const r2 = reader();
  const again = createPictureStore(h, { read: r2.read });
  again.enqueue([A, B]);
  await again.idle();
  assert.deepEqual(r2.calls, []);
  assert.deepEqual(again.lookup(A), { id: pictureId(A), title: "T", site: "S" });
  assert.equal((await ledgerLines(h)).length, 2);
});

test("one read at a time, in the order queued", async () => {
  const h = await home();
  const r = reader();
  const store = createPictureStore(h, { read: r.read });
  const urls = ["https://example.com/1", "https://example.com/2", "https://example.com/3"];
  store.enqueue(urls);
  await store.idle();
  assert.deepEqual(r.calls, urls);
  assert.equal(r.maxInFlight(), 1);
});

test("only https links are read; anything else is neither read nor recorded", async () => {
  const h = await home();
  const r = reader();
  const store = createPictureStore(h, { read: r.read });
  const bad = ["http://example.com/x", "ftp://example.com/x", "not a url", ""];
  store.enqueue(bad);
  await store.idle();
  assert.deepEqual(r.calls, []);
  for (const u of bad) assert.equal(store.lookup(u), undefined);
  assert.deepEqual(await ledgerLines(h), []);
});

test("a refused read and a page with no picture are remembered, with why", async () => {
  const h = await home();
  const r = reader((u) => (u === A ? { ok: false, reason: "refused" } : { ok: true, preview: { title: "Only title", noPicture: "the page names no picture" } }));
  const store = createPictureStore(h, { read: r.read });
  store.enqueue([A, B]);
  await store.idle();
  assert.deepEqual(store.lookup(A), {});
  assert.deepEqual(store.lookup(B), { title: "Only title" });
  const lines = await ledgerLines(h);
  assert.equal(lines[0]!.ok, false);
  assert.equal(lines[0]!.reason, "refused");
  assert.equal(lines[1]!.ok, true);
  assert.equal(lines[1]!.noPicture, "the page names no picture");
  assert.equal("file" in lines[1]!, false);
});

test("a read that rejects is recorded as failed, and the queue goes on", async () => {
  const h = await home();
  const r = reader((u) => {
    if (u === A) throw new Error("boom");
    return png(2);
  });
  const store = createPictureStore(h, { read: r.read });
  store.enqueue([A, B]);
  await store.idle();
  assert.deepEqual(r.calls, [A, B]);
  const lines = await ledgerLines(h);
  assert.equal(lines[0]!.ok, false);
  assert.equal(lines[0]!.reason, "the reader failed: boom");
  assert.deepEqual(store.lookup(A), {});
  assert.equal(store.lookup(B)?.id, pictureId(B));
});

test("the cap removes the oldest pictures, keeps their lines, and never reads them again", async () => {
  const h = await home();
  const r = reader(() => png(6));
  const store = createPictureStore(h, { read: r.read, maxBytes: 10 });
  const first = pictureId(A);
  store.enqueue([A]);
  await store.idle();
  assert.ok(store.file(first));
  store.enqueue([B]);
  await store.idle();
  assert.equal(store.file(first), undefined);
  assert.equal(store.lookup(A)?.id, undefined);
  assert.equal(await stat(join(deskDir(h), "pictures", first + ".png")).then(() => true, () => false), false);
  assert.ok(store.file(pictureId(B)));
  store.enqueue([A]);
  await store.idle();
  assert.deepEqual(r.calls, [A, B]);
  assert.equal((await ledgerLines(h)).length, 2);
  const r2 = reader(() => png(6));
  const again = createPictureStore(h, { read: r2.read, maxBytes: 10 });
  again.enqueue([A, B]);
  await again.idle();
  assert.deepEqual(r2.calls, []);
  assert.equal(again.lookup(A)?.id, undefined);
  assert.equal(again.file(first), undefined);
  assert.equal(again.lookup(B)?.id, pictureId(B));
  // after a restart the oldest still goes first
  const third = "https://example.com/c";
  again.enqueue([third]);
  await again.idle();
  assert.equal(again.file(pictureId(B)), undefined);
  assert.ok(again.file(pictureId(third)));
});

test("an unreadable ledger leaves the store inert, with one line", async () => {
  const h = await home();
  await mkdir(join(deskDir(h), PICTURES_FILE), { recursive: true });
  const lines: string[] = [];
  const r = reader();
  const store = createPictureStore(h, { read: r.read, log: (l) => lines.push(l) });
  store.enqueue([A]);
  store.enqueue([B]);
  await store.idle();
  assert.deepEqual(r.calls, []);
  assert.equal(store.lookup(A), undefined);
  assert.equal(lines.length, 1);
  assert.ok(lines[0]!.startsWith("gravit-face: desk:"));
  assert.ok(lines[0]!.includes(PICTURES_FILE));
});

test("a torn or foreign ledger line is skipped, and a picture whose file is gone is not stored", async () => {
  const h = await home();
  await mkdir(deskDir(h), { recursive: true });
  const id = pictureId(A);
  await writeFile(
    join(deskDir(h), PICTURES_FILE),
    `{"torn\n[1]\n{"kind":"other"}\n` + JSON.stringify({ t: "x", kind: "read", url: A, id, ok: true, file: id + ".png", type: "image/png", bytes: 4, title: "T" }) + "\n",
  );
  const store = createPictureStore(h, { read: reader().read });
  assert.deepEqual(store.lookup(A), { title: "T" });
  assert.equal(store.file(id), undefined);
});

test("idle resolves at once with nothing queued", async () => {
  const h = await home();
  const store = createPictureStore(h, { read: reader().read });
  await store.idle();
});

/** A real store holding one picture, mounted on a recorder. */
async function mounted(): Promise<{ h: string; id: string; rec: ReturnType<typeof recorder> }> {
  const h = await home();
  const r = reader();
  const store = createPictureStore(h, { read: r.read, now: () => NOW });
  store.enqueue([A]);
  await store.idle();
  const rec = recorder();
  registerDeskMediaRoute(rec, { store });
  return { h, id: pictureId(A), rec };
}

test("GET /data/desk/media/<id> answers the stored bytes with their type and the media headers", async () => {
  const { id, rec } = await mounted();
  const got = await rec.raw(`/data/desk/media/${id}`);
  assert.equal(got.status, 200);
  assert.deepEqual([...got.bytes], [7, 7, 7, 7]);
  assert.equal(got.headers["content-type"], "image/png");
  for (const [k, v] of Object.entries(MEDIA_HEADERS)) assert.equal(got.headers[k], v);
  assert.deepEqual(Object.keys(MEDIA_HEADERS).sort(), ["cache-control", "content-security-policy", "x-content-type-options"]);
  assert.equal((await rec.raw(`/data/desk/media/${id}?v=1`)).status, 200, "the query is ignored");
});

test("what is not an id is a 400, an id with no picture a 404, never another file", async () => {
  const { h, id, rec } = await mounted();
  const status = async (path: string, o?: { method?: string; host?: string }): Promise<number> => (await rec.raw(path, o)).status;
  for (const bad of [
    "/data/desk/media", "/data/desk/media/", "/data/desk/media/..%2F..%2Falerts.jsonl",
    `/data/desk/media/${id.toUpperCase()}`, `/data/desk/media/${id.slice(1)}`, `/data/desk/media/${id}0`,
    `/data/desk/media/${id}/x`, "/data/desk/media/../alerts.jsonl",
  ]) {
    const got = await rec.raw(bad);
    assert.equal(got.status, 400, bad);
    assert.deepEqual(JSON.parse(got.bytes.toString("utf8")), { ok: false, error: "bad picture id" }, bad);
  }
  const unknown = await rec.raw(`/data/desk/media/${"0".repeat(32)}`);
  assert.equal(unknown.status, 404);
  assert.deepEqual(JSON.parse(unknown.bytes.toString("utf8")), { ok: false, error: "no such picture" });
  const store = createPictureStore(h, { now: () => NOW });
  const file = store.file(id);
  assert.ok(file !== undefined);
  assert.ok(file.path.includes(PICTURES_DIR));
  await rm(file.path);
  assert.equal(await status(`/data/desk/media/${id}`), 404, "a stored id whose file is gone");
  assert.equal(await status(`/data/desk/media/${id}`, { host: "evil.example" }), 403);
  assert.equal(await status(`/data/desk/media/${id}`, { method: "POST" }), 405);
});

test("final review I2: the version moves whenever a lookup may answer otherwise, and holds otherwise", async () => {
  const h = await home();
  const r = reader((url) => (url === B ? { ok: false, reason: "refused" } : png(6)));
  const store = createPictureStore(h, { read: r.read, maxBytes: 10 });
  const v0 = store.version();
  assert.equal(store.version(), v0, "nothing moved");
  store.enqueue([A]);
  await store.idle();
  const v1 = store.version();
  assert.ok(v1 > v0, "a picture stored");
  store.enqueue([A]);
  await store.idle();
  assert.equal(store.version(), v1, "a link read once already moves nothing");
  store.enqueue([B]);
  await store.idle();
  const v2 = store.version();
  assert.ok(v2 > v1, "a refused read is known too");
  store.enqueue(["https://example.com/c"]);
  await store.idle();
  assert.ok(store.version() > v2, "a picture stored, the oldest removed");
  assert.equal(store.lookup(A)?.id, undefined);
});
