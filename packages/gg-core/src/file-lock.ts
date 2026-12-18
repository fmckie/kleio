import fs from "node:fs/promises";
import { setTimeout } from "node:timers/promises";

const STALE_TIMEOUT_MS = 10_000; // Grace period for incomplete metadata
const RETRY_INTERVAL_MS = 50; // Retry every 50ms
const MAX_WAIT_MS = 5_000; // Give up after 5s

export class FileLockTimeoutError extends Error {}

interface LockInfo {
  pid: number;
  timestamp: number;
}

/**
 * Simple file-based lock with PID tracking and stale detection.
 * Uses atomic file creation (wx flag) to prevent races.
 */
export async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const lockPath = filePath + ".lock";
  await acquireLock(lockPath);
  try {
    return await fn();
  } finally {
    await releaseLock(lockPath);
  }
}

async function acquireLock(lockPath: string): Promise<void> {
  const startTime = Date.now();

  while (true) {
    try {
      // O_EXCL: fail if file exists — atomic lock acquisition
      const info: LockInfo = { pid: process.pid, timestamp: Date.now() };
      await fs.writeFile(lockPath, JSON.stringify(info), { flag: "wx" });
      return; // Lock acquired
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;

      let abandoned: boolean;
      try {
        const info = JSON.parse(await fs.readFile(lockPath, "utf-8")) as LockInfo;
        abandoned = !isAlive(info.pid);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        if (!(error instanceof SyntaxError)) throw error;
        // Exclusive creation precedes the metadata write: a fresh empty lock can be live.
        const stat = await fs.stat(lockPath).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "ENOENT") throw err;
        });
        if (!stat) continue;
        abandoned = Date.now() - stat.mtimeMs > STALE_TIMEOUT_MS;
      }
      if (abandoned) {
        await fs.unlink(lockPath).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "ENOENT") throw err;
        });
        continue;
      }
      if (Date.now() - startTime > MAX_WAIT_MS) {
        throw new FileLockTimeoutError(`Timed out waiting for lock: ${lockPath}`, { cause: err });
      }

      await setTimeout(RETRY_INTERVAL_MS);
    }
  }
}

async function releaseLock(lockPath: string): Promise<void> {
  await fs.unlink(lockPath).catch(() => {});
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); // Signal 0 = check existence without killing
    return true;
  } catch (err) {
    // EPERM = process exists but belongs to a different user — still alive
    if ((err as NodeJS.ErrnoException).code === "EPERM") return true;
    // ESRCH = no such process — it's dead
    return false;
  }
}
