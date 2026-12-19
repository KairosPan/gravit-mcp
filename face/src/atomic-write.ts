// face/src/atomic-write.ts
/** The face's atomic write and file lock, in place of `@deepseek-ai/dsh-atomic-write` (gravit-mcp keeps no dsh).
 *
 * {@link writeFileAtomic} writes a temporary file beside the target and renames it over, so a reader sees the old
 * bytes or the new, never half. {@link withFileLock} serialises read-modify-write across PROCESSES as well as within
 * one: the desk, the MCP server and `npm run desk:ctl` write the same home. The lock is the file `<path>.lock`, made
 * by hard-linking a file that already holds the holder's pid (so no process ever reads an empty lock); a lock whose pid
 * is dead, or that is older than `staleMs`, is taken over - two processes that both judge the same lock stale can still
 * race there, which only follows a holder's crash. This lock is not dsh's: on a home that gravit-agent's face also writes (`GRAVIT_HOME=~/.dsh`), the two do not
 * exclude each other, which is why such a home is supported for reads only (README).
 * @module
 */
import { randomBytes } from "node:crypto";
import { link, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/** Write `data` to `path` atomically; `dirMode` makes the directory first when given. */
export async function writeFileAtomic(path: string, data: string | Uint8Array, opts: { mode?: number; dirMode?: number } = {}): Promise<void> {
  const dir = dirname(path);
  if (opts.dirMode !== undefined) await mkdir(dir, { recursive: true, mode: opts.dirMode });
  const temp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(temp, data, { mode: opts.mode ?? 0o644 });
    await rename(temp, path);
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
}

const POLL_MS = 25;

/** Whether `pid` names a live process (EPERM: alive, someone else's). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The lock at `lock`: `held` by a live process, `stale` - its pid dead or unreadable, or older than `staleMs` - and may
 * be taken over, or `gone`: released since the take that failed, so the take is simply tried again. Reading a vanished
 * lock as stale would delete the next holder's fresh one. */
export async function lockState(lock: string, staleMs: number): Promise<"held" | "stale" | "gone"> {
  try {
    const [text, st] = await Promise.all([readFile(lock, "utf8"), stat(lock)]);
    if (Date.now() - st.mtimeMs > staleMs) return "stale";
    const pid = Number(text.trim());
    return !Number.isSafeInteger(pid) || pid <= 0 || !alive(pid) ? "stale" : "held";
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? "gone" : "held";
  }
}

/** Run `fn` holding the lock on `path` (`<path>.lock`), across processes; rejects after `timeoutMs` without it. */
export async function withFileLock<T>(path: string, fn: () => Promise<T>, opts: { staleMs?: number; timeoutMs?: number } = {}): Promise<T> {
  const lock = `${path}.lock`;
  const staleMs = opts.staleMs ?? 30_000;
  const deadline = Date.now() + (opts.timeoutMs ?? 10_000);
  await mkdir(dirname(lock), { recursive: true });
  /* the lock appears with its pid already in it: a temp file written first, then hard-linked into place, which fails
   * EEXIST while another holds it - never an empty lock another process could read as stale */
  const temp = `${lock}.${process.pid}.${randomBytes(6).toString("hex")}`;
  await writeFile(temp, `${process.pid}\n`, { mode: 0o600 });
  for (;;) {
    try {
      await link(temp, lock);
      await unlink(temp).catch(() => {});
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
        await unlink(temp).catch(() => {});
        throw err;
      }
      const state = await lockState(lock, staleMs);
      if (state === "gone") continue;
      if (state === "stale") {
        await unlink(lock).catch(() => {});
        continue;
      }
      if (Date.now() > deadline) {
        await unlink(temp).catch(() => {});
        throw new Error(`could not take the lock ${lock}: another process holds it`);
      }
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
  }
  try {
    return await fn();
  } finally {
    await unlink(lock).catch(() => {});
  }
}
