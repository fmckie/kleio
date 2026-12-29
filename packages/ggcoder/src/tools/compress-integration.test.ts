import { describe, it, expect } from "vitest";
import { compressToolOutput } from "./compress.js";
import { truncateTail, MAX_LINES } from "./truncate.js";

/**
 * Integration-level guarantees for the live tool path (bash / task_output).
 * The contract: compression only fires on output that was ALREADY going to be
 * truncated, and on that branch it must keep more signal than a blind tail
 * slice — never less — while staying reversible (caller keeps the overflow file).
 */
describe("compressToolOutput (live tool-output seam)", () => {
  it("keeps a FATAL line that blind tail-truncation would drop", () => {
    const lines: string[] = [];
    for (let i = 0; i < 5000; i++) {
      if (i === 1200) lines.push("ERROR FATAL: segfault in worker pool");
      else lines.push(`INFO step ${i} ok`);
    }
    const raw = lines.join("\n");

    // Today's behaviour: tail slice keeps only the last MAX_LINES — the FATAL at
    // line 1200 is in the discarded head.
    const tail = truncateTail(raw);
    expect(tail.content).not.toContain("FATAL: segfault");

    // Compression keeps it.
    const c = compressToolOutput(raw);
    expect(c.content).toContain("FATAL: segfault in worker pool");
    expect(c.notice).toMatch(/fewer tokens/);
  });

  it("preserves the very end of the output (tail semantics)", () => {
    const lines = Array.from({ length: 6000 }, (_, i) => `line ${i}`);
    const c = compressToolOutput(lines.join("\n"));
    expect(c.content).toContain("line 5999");
    expect(c.content).toContain("line 5998");
  });

  it("collapses repeated spam into a count", () => {
    const lines = ["boot"];
    for (let i = 0; i < 3000; i++) lines.push("WARN socket hang up");
    lines.push("ERROR aborted");
    const c = compressToolOutput(lines.join("\n"));
    expect(c.content).toMatch(/×\d+/);
    expect(c.content).toContain("ERROR aborted");
  });

  it("produces fewer tokens than the original on large output", () => {
    const lines = Array.from({ length: 8000 }, (_, i) => `compiled module ${i} ok in ${i}ms`);
    const raw = lines.join("\n");
    const c = compressToolOutput(raw);
    expect(c.content.length).toBeLessThan(raw.length / 2);
  });

  it("only the over-limit branch is affected — small output is never compressed here", () => {
    // The tools call compressToolOutput ONLY when truncateTail reports truncated.
    // A small output stays below MAX_LINES, so the branch never runs. Assert the
    // gate, not the compressor: small output is not truncated.
    const small = Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n");
    expect(truncateTail(small).truncated).toBe(false);
    expect(MAX_LINES).toBeGreaterThan(10);
  });

  it("holds output made of a few huge lines to the byte cap", () => {
    // rg over minified bundles: few lines, each tens of KB. Line-based
    // compression alone let 245 KB through (135k tokens in one result).
    const minified = "const t=181,e={LEFT:0,MIDDLE:1,RIGHT:2},".repeat(450); // ~18 KB
    const lines: string[] = [];
    for (let i = 0; i < 52; i++) lines.push(`vendor/three.core.min.js:${i}:${minified}`);
    lines.push("packages/coder/src/core/mcp/shared-pool.ts:11: * The daemon hosts many sessions");
    const raw = lines.join("\n");
    expect(Buffer.byteLength(raw)).toBeGreaterThan(500 * 1024);

    const c = compressToolOutput(raw);
    expect(Buffer.byteLength(c.content)).toBeLessThanOrEqual(50 * 1024 + 200);
    expect(c.content).toContain("more chars on this line");
    // The short, readable match at the end survives intact.
    expect(c.content).toContain("shared-pool.ts:11: * The daemon hosts many sessions");
  });

  it("leaves ordinary over-limit output untouched by the byte guard", () => {
    const raw = Array.from({ length: 5000 }, (_, i) => `INFO step ${i} ok`).join("\n");
    const c = compressToolOutput(raw);
    expect(c.content).not.toContain("byte cap");
    expect(c.content).not.toContain("more chars on this line");
  });
});

const MAX_CONTENT_BYTES = 50 * 1024;
const bytes = (text: string) => Buffer.byteLength(text, "utf-8");

/** Lines shown plus lines the markers report missing: must add up to the original. */
function accountedLines(content: string): number {
  return content.split("\n").reduce((total, line) => {
    const gap = /^… (\d+) (?:earlier )?lines? omitted(?: \(byte cap\))? …$/.exec(line);
    const repeat = / {2}\(×(\d+)(?: similar)?\)$/.exec(line);
    return total + Number(gap?.[1] ?? repeat?.[1] ?? 1);
  }, 0);
}

function expectInOrder(content: string, lines: string[]): void {
  const shown = content.split("\n");
  const positions = lines.map((line) => shown.indexOf(line));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
}

function expectWithinCap(raw: string, content: string): void {
  expect(bytes(content)).toBeLessThanOrEqual(MAX_CONTENT_BYTES);
  expect(accountedLines(content)).toBe(raw.split("\n").length);
}

describe("compressToolOutput byte cap", () => {
  it("keeps an early first error, its context and the final summary", () => {
    const original = [
      "applying migration 0007_add_sessions",
      'ERROR [db] migration failed: relation "users" does not exist',
      "    at runMigration (src/db/migrate.ts:88:13)",
      "    at async bootstrap (src/server.ts:31:5)",
    ];
    const summary = ["Tests  1500 failed | 40 passed (1540)", "ELIFECYCLE Test failed."];
    const raw = [
      ...Array.from({ length: 40 }, (_, i) => `✓ config case ${i}`),
      ...original,
      ...Array.from(
        { length: 1500 },
        (_, i) => `ERROR [api] request ${i} failed: ${"x".repeat(60)}`,
      ),
      ...summary,
    ].join("\n");

    const { content } = compressToolOutput(raw);
    expectInOrder(content, [...original, ...summary]);
    expectWithinCap(raw, content);
  });

  it("keeps failures spread through a log that warnings alone would fill", () => {
    const failures = Array.from(
      { length: 12 },
      (_, i) => `error: target ${"abcdefghijkl"[i]} broke`,
    );
    const lines = Array.from({ length: 2400 }, (_, i) =>
      i % 200 === 100
        ? failures[(i - 100) / 200]!
        : `warning: unused import ${i} ${"y".repeat(60)}`,
    );
    const raw = [...lines, "build finished with 12 broken targets"].join("\n");

    const { content } = compressToolOutput(raw);
    expectInOrder(content, [...failures, "build finished with 12 broken targets"]);
    expectWithinCap(raw, content);
  });

  it("keeps the first, the distinct and the final lines when diagnostics exceed the cap", () => {
    const lines = Array.from(
      { length: 4000 },
      (_, i) => `ERROR worker ${i} lost its connection ${"z".repeat(80)}`,
    );
    lines[2500] = "FATAL: disk is full";
    const raw = [...lines, "exit status 1"].join("\n");

    const { content } = compressToolOutput(raw);
    expectInOrder(content, [lines[0]!, lines[1]!, "FATAL: disk is full", "exit status 1"]);
    expectWithinCap(raw, content);
    expect(bytes(content)).toBeGreaterThan(MAX_CONTENT_BYTES * 0.95);
  });

  it("keeps an unbroken tail of a large successful log", () => {
    const lines = Array.from({ length: 600 }, (_, i) => `chunk ${i} ${"k".repeat(1_900)}`);
    const { content } = compressToolOutput(lines.join("\n"));

    const [marker, ...shown] = content.split("\n");
    expect(marker).toBe(`… ${600 - shown.length} earlier lines omitted (byte cap) …`);
    expect(shown).toEqual(lines.slice(-shown.length));
    expect(shown.length).toBe(26);
    expect(bytes(content)).toBeLessThanOrEqual(MAX_CONTENT_BYTES);
  });

  it("leaves a successful log that fits the cap exactly as before", () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `INFO step ${i} ok`);
    expect(compressToolOutput(lines.join("\n")).content).toBe(
      [...lines.slice(0, 12), "… 4958 lines omitted …", ...lines.slice(-30)].join("\n"),
    );
  });

  it("changes nothing at the exact cap and stays within it one byte over", () => {
    const line = "é".repeat(700);
    const fits = Array.from({ length: 36 }, () => line);
    fits.push("a".repeat(MAX_CONTENT_BYTES - bytes(fits.join("\n")) - 1));
    const raw = fits.join("\n");
    expect(bytes(raw)).toBe(MAX_CONTENT_BYTES);
    expect(compressToolOutput(raw).content).toBe(raw);

    const over = `${raw}a`;
    const { content } = compressToolOutput(over);
    expect(content).toContain("(byte cap)");
    expectWithinCap(over, content);
  });

  it("never splits a character or passes the cap on multibyte output", () => {
    for (let pad = 0; pad < 40; pad++) {
      const lines = Array.from(
        { length: 300 },
        (_, i) => `ERROR 第${i}步失败 ${"x".repeat(pad)}${"🚀数据".repeat(500)}`,
      );
      const raw = [...lines, "完成: 失败"].join("\n");
      const { content } = compressToolOutput(raw);
      expect(Buffer.from(content, "utf-8").toString("utf-8")).toBe(content);
      expect(content).toContain("ERROR 第0步失败");
      expect(content.endsWith("\n完成: 失败")).toBe(true);
      expectWithinCap(raw, content);
    }
  });

  it("keeps an error in the few middle lines a head and tail cut would drop", () => {
    const lines = Array.from({ length: 46 }, (_, i) => `step ${i} ${"m".repeat(900)}`);
    lines[14] = "error: linker failed with exit code 1";
    const raw = lines.join("\n");
    const { content } = compressToolOutput(raw);
    expect(content).toContain("error: linker failed with exit code 1");
    expectWithinCap(raw, content);
  });

  it("returns short output unchanged", () => {
    const raw = "building\nerror: nope\nerror: nope again\n";
    expect(compressToolOutput(raw).content).toBe(raw);
  });
});
