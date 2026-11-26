/** The desk's picture store: the picture each cited link offers, kept once, under the desk's directory.
 *
 * `pictures.jsonl` is the ledger, one line per link appended once its read ends, whatever came of it; `pictures/<id>.<ext>`
 * holds the bytes. A link is read once, ever: a link the ledger holds - a restart included - is never read again, so a
 * picture the cap removed stays removed and a page that offered none is not asked twice. One read runs at a time, in
 * the order queued. The store keeps 200 MB, the oldest pictures out first; their lines stay.
 *
 * The reader (src/link-preview.ts, which loads the network and the page parser) is loaded by `import()` at the first
 * read, so a face whose desk is off, or whose ledger holds every link it meets, never loads it. src/desk.ts is used inside
 * functions only, the cycle src/desk-feed.ts has: neither loads the other at module top level.
 *
 * One writer per home: the face whose desk is on. A face whose desk is off makes a store too, enqueues nothing and
 * serves what is stored. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { writeFileAtomic } from "@deepseek-ai/dsh-atomic-write";
import { appendRecord, deskDir } from "./desk.ts";
import { HttpError, fencedBytes, isTrustedDataRequest } from "./http.ts";
import type { RouteRegistrar } from "./static.ts";
import type { PictureType, PreviewResult } from "./link-preview.ts";

export const PICTURES_FILE = "pictures.jsonl";
export const PICTURES_DIR = "pictures";
export const PICTURES_MAX_BYTES = 209_715_200;

const BIN = "gravit-face";
const EXTENSIONS: Record<PictureType, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/** The first 32 hex characters of the link's sha256. */
export function pictureId(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 32);
}

export interface PictureStoreDeps {
  /** Reads one link; default is src/link-preview.ts's `readPreview`, loaded at the first read. */
  read?: (url: string) => Promise<PreviewResult>;
  maxBytes?: number;
  now?: () => number;
  log?: (line: string) => void;
}

export interface PictureStore {
  /** https links only; each is read once, ever. */
  enqueue(urls: readonly string[]): void;
  /** `undefined` until the link's line exists; `id` only while its picture is stored. */
  lookup(url: string): { id?: string; title?: string; site?: string } | undefined;
  file(id: string): { path: string; type: string } | undefined;
  /** Resolves once the queue is empty and no read runs. */
  idle(): Promise<void>;
  /** A number that moves whenever a lookup may answer otherwise (the ledger loaded, a link read, a picture stored or
   * removed): the Feed keeps what it built while it holds. */
  version(): number;
}

interface Known { id: string; title?: string; site?: string }
interface Stored { file: string; type: string; bytes: number }

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const codeOf = (err: unknown): string => {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "string") return code;
  return err instanceof Error ? err.message : String(err);
};

export function createPictureStore(home: string, deps: PictureStoreDeps = {}): PictureStore {
  const maxBytes = deps.maxBytes ?? PICTURES_MAX_BYTES;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((line: string) => console.error(line));
  const dir = deskDir(home);
  const ledgerPath = join(dir, PICTURES_FILE);
  const picturesPath = join(dir, PICTURES_DIR);

  const known = new Map<string, Known>();
  /** Stored pictures by id, in ledger order: the order the cap removes them in. */
  const stored = new Map<string, Stored>();
  let totalBytes = 0;
  let loaded = false;
  let inert = false;
  let version = 0;

  const queue: string[] = [];
  const queued = new Set<string>();
  let current: string | undefined;
  let running = false;
  let waiters: Array<() => void> = [];

  const load = (): void => {
    if (loaded) return;
    loaded = true;
    try {
      let text = "";
      try {
        text = readFileSync(ledgerPath, "utf8");
      } catch (err) {
        if ((err as { code?: unknown }).code !== "ENOENT") throw err;
      }
      let listed = new Set<string>();
      try {
        listed = new Set(readdirSync(picturesPath));
      } catch (err) {
        if ((err as { code?: unknown }).code !== "ENOENT") throw err;
      }
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (!isObject(parsed) || parsed.kind !== "read" || typeof parsed.url !== "string" || typeof parsed.id !== "string") continue;
        const entry: Known = { id: parsed.id };
        if (typeof parsed.title === "string") entry.title = parsed.title;
        if (typeof parsed.site === "string") entry.site = parsed.site;
        known.set(parsed.url, entry);
        if (
          parsed.ok === true && typeof parsed.file === "string" && typeof parsed.type === "string" &&
          typeof parsed.bytes === "number" && listed.has(parsed.file)
        ) {
          stored.set(parsed.id, { file: parsed.file, type: parsed.type, bytes: parsed.bytes });
        }
      }
      for (const s of stored.values()) totalBytes += s.bytes;
    } catch (err) {
      inert = true;
      known.clear();
      stored.clear();
      totalBytes = 0;
      log(`${BIN}: desk: the pictures ledger at ${ledgerPath} could not be read: ${codeOf(err)}`);
    }
    version++;
  };

  const trim = async (): Promise<void> => {
    for (const [id, s] of stored) {
      if (totalBytes <= maxBytes) return;
      try {
        await unlink(join(picturesPath, s.file));
      } catch (err) {
        if ((err as { code?: unknown }).code !== "ENOENT") {
          log(`${BIN}: desk: a picture could not be removed: ${codeOf(err)}`);
          return;
        }
      }
      stored.delete(id);
      totalBytes -= s.bytes;
      version++;
    }
  };

  const readOne = async (url: string): Promise<void> => {
    const id = pictureId(url);
    let result: PreviewResult;
    try {
      const read = deps.read ?? (await import("./link-preview.ts")).readPreview;
      result = await read(url);
    } catch (err) {
      result = { ok: false, reason: `the reader failed: ${err instanceof Error ? err.message : String(err)}` };
    }
    const t = new Date(now()).toISOString();
    const opts = { log };
    if (!result.ok) {
      known.set(url, { id });
      version++;
      await appendRecord(home, PICTURES_FILE, { t, kind: "read", url, id, ok: false, reason: result.reason }, opts);
      return;
    }
    const { preview } = result;
    const line: Record<string, unknown> = { t, kind: "read", url, id, ok: true };
    let keep: Stored | undefined;
    let noPicture = preview.noPicture;
    if (preview.picture !== undefined) {
      const file = `${id}.${EXTENSIONS[preview.picture.type]}`;
      try {
        await writeFileAtomic(join(picturesPath, file), preview.picture.bytes, { mode: 0o600, dirMode: 0o700 });
        keep = { file, type: preview.picture.type, bytes: preview.picture.bytes.byteLength };
        line.file = file;
        line.type = keep.type;
        line.bytes = keep.bytes;
      } catch (err) {
        noPicture = `the picture could not be stored: ${codeOf(err)}`;
      }
    }
    if (preview.title !== undefined) line.title = preview.title;
    if (preview.site !== undefined) line.site = preview.site;
    if (noPicture !== undefined) line.noPicture = noPicture;
    await appendRecord(home, PICTURES_FILE, line, opts);
    const entry: Known = { id };
    if (preview.title !== undefined) entry.title = preview.title;
    if (preview.site !== undefined) entry.site = preview.site;
    known.set(url, entry);
    version++;
    if (keep !== undefined) {
      stored.set(id, keep);
      totalBytes += keep.bytes;
      await trim();
    }
  };

  const pump = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
        current = url;
        queued.delete(url);
        try {
          await readOne(url);
        } catch (err) {
          log(`${BIN}: desk: a picture read failed: ${codeOf(err)}`);
        }
        current = undefined;
      }
    } finally {
      running = false;
      const done = waiters;
      waiters = [];
      for (const w of done) w();
    }
  };

  return {
    enqueue(urls) {
      load();
      if (inert) return;
      for (const url of urls) {
        let https = false;
        try {
          https = new URL(url).protocol === "https:";
        } catch {
          https = false;
        }
        if (!https || known.has(url) || queued.has(url) || current === url) continue;
        queued.add(url);
        queue.push(url);
      }
      if (queue.length > 0) void pump();
    },
    lookup(url) {
      load();
      const entry = known.get(url);
      if (entry === undefined) return undefined;
      const out: { id?: string; title?: string; site?: string } = {};
      if (stored.has(entry.id)) out.id = entry.id;
      if (entry.title !== undefined) out.title = entry.title;
      if (entry.site !== undefined) out.site = entry.site;
      return out;
    },
    file(id) {
      load();
      const s = stored.get(id);
      return s === undefined ? undefined : { path: join(picturesPath, s.file), type: s.type };
    },
    version() {
      load();
      return version;
    },
    idle() {
      load();
      if (!running && queue.length === 0) return Promise.resolve();
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}

/** Headers on every served picture: no sniffing, no scripts if it is opened as a page, a day's private cache. */
export const MEDIA_HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "cache-control": "private, max-age=86400",
};

const MEDIA_PREFIX = "/data/desk/media";

/** `GET /data/desk/media/<id>`: a stored picture's bytes with their stored type, behind the browser fence.
 * The id is the rest of the path, the query ignored, matched whole as 32 lower-case hex characters: anything
 * else is a `400`, an id the store does not know or whose file is gone a `404`; never another file. */
export function registerDeskMediaRoute(
  webServer: RouteRegistrar,
  deps: { store: PictureStore; isTrusted?: (req: IncomingMessage) => boolean },
): void {
  webServer.register({
    kind: "prefix",
    path: MEDIA_PREFIX,
    handler: fencedBytes(deps.isTrusted ?? isTrustedDataRequest, async (req) => {
      const path = (req.url ?? "").split("?")[0];
      const id = path.startsWith(`${MEDIA_PREFIX}/`) ? path.slice(MEDIA_PREFIX.length + 1) : "";
      if (!/^[0-9a-f]{32}$/.test(id)) throw new HttpError(400, "bad picture id");
      const file = deps.store.file(id);
      if (file === undefined) throw new HttpError(404, "no such picture");
      try {
        return { body: await readFile(file.path), type: file.type };
      } catch (err) {
        if ((err as { code?: unknown }).code === "ENOENT") throw new HttpError(404, "no such picture");
        throw err;
      }
    }, MEDIA_HEADERS),
  });
}
