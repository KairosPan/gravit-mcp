// face/src/atomic-write.ts
/** The face's atomic write and file lock, in place of `@deepseek-ai/dsh-atomic-write` (gravit-mcp keeps no dsh).
 *
 * {@link writeFileAtomic} writes a temporary file beside the target and renames it over, so a reader sees the old
 * bytes or the new, never half. {@link withFileLock} serialises read-modify-write across PROCESSES as well as within
 * one: the desk, the MCP server and `npm run desk:ctl` write the same home. The lock is the file `<path>.lock`, made
 * with O_CREAT|O_EXCL and holding the holder's pid; a lock whose pid is dead, or that is older than `staleMs`, is taken
 * over. This lock is not dsh's: on a home that gravit-agent's face also writes (`GRAVIT_HOME=~/.dsh`), the two do not
 * exclude each other, which is why such a home is supported for reads only (README).
 * @module
 */
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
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

/** Whether the lock at `lock` may be taken over: its pid is dead, unreadable, or it is older than `staleMs`. */
async function stale(lock: string, staleMs: number): Promise<boolean> {
  try {
    const [text, st] = await Promise.all([readFile(lock, "utf8"), stat(lock)]);
    if (Date.now() - st.mtimeMs > staleMs) return true;
    const pid = Number(text.trim());
    return !Number.isSafeInteger(pid) || pid <= 0 || !alive(pid);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** Run `fn` holding the lock on `path` (`<path>.lock`), across processes; rejects after `timeoutMs` without it. */
export async function withFileLock<T>(path: string, fn: () => Promise<T>, opts: { staleMs?: number; timeoutMs?: number } = {}): Promise<T> {
  const lock = `${path}.lock`;
  const staleMs = opts.staleMs ?? 30_000;
  const deadline = Date.now() + (opts.timeoutMs ?? 10_000);
  await mkdir(dirname(lock), { recursive: true });
  for (;;) {
    try {
      const handle = await open(lock, "wx", 0o600);
      try {
        await handle.writeFile(`${process.pid}\n`);
      } finally {
        await handle.close();
      }
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      if (await stale(lock, staleMs)) {
        await unlink(lock).catch(() => {});
        continue;
      }
      if (Date.now() > deadline) throw new Error(`could not take the lock ${lock}: another process holds it`);
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
  }
  try {
    return await fn();
  } finally {
    await unlink(lock).catch(() => {});
  }
}
