import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { enrichProcessPath } from "../shell-path.js";
import { recordEditRegression, setEditTelemetryPathForTests } from "./edit-telemetry.js";

it("does not import login PATH or record edit metrics during a dev session", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "kleio-edit-")), "metrics.jsonl");
  setEditTelemetryPathForTests(file);
  vi.stubEnv("KLEIO_DEV_SESSION", "1");
  vi.stubEnv("PATH", "isolated");
  try {
    await enrichProcessPath();
    expect(process.env.PATH).toBe("isolated");
    recordEditRegression({ filePath: "index.ts", before: 0, after: 1 });
    expect(existsSync(file)).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    setEditTelemetryPathForTests(undefined);
  }
});
