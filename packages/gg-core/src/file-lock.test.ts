import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { withFileLock } from "./file-lock.js";

it("waits for a newly created lock even before its owner writes the metadata", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gg-lock-"));
  const file = path.join(dir, "memories.json");
  const lock = `${file}.lock`;
  await fs.writeFile(lock, "");
  const read = vi.spyOn(fs, "readFile");
  const enter = vi.fn(async () => {});
  const waiting = withFileLock(file, enter);
  try {
    await vi.waitFor(() => expect(read.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(enter).not.toHaveBeenCalled();
    await fs.unlink(lock);
    await waiting;
    expect(enter).toHaveBeenCalledOnce();
  } finally {
    read.mockRestore();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
