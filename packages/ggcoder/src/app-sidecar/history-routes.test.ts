import { describe, expect, it } from "vitest";
import { INTERRUPTED_RUN_MESSAGE, restoredWorkerRows } from "./history-routes.js";

const spawn = {
  name: "spawn_agent",
  args: {
    tasks: [
      { agent: "builder", task_name: "heat-pumps", prompt: "a" },
      { agent: "builder", task_name: "ev-batteries", prompt: "b" },
    ],
  },
};

describe("restoredWorkerRows", () => {
  it("shows one row per worker a spawn started", () => {
    expect(restoredWorkerRows(spawn, false).map((row) => row.agentName)).toEqual([
      "heat-pumps",
      "ev-batteries",
    ]);
  });

  it("says which agent each was and what it was sent to do", () => {
    expect(restoredWorkerRows(spawn, false)[0]).toMatchObject({
      agentType: "builder",
      task: "heat-pumps",
    });
    const plain = { name: "spawn_agent", args: { tasks: [{ task_name: "notes" }] } };
    expect(restoredWorkerRows(plain, false)[0]).not.toHaveProperty("agentType");
  });

  it("shows no workers for a refused spawn, which started none", () => {
    // Live bug: a spawn blocked during a goal's briefing came back after a
    // restart as "critters didn't make it back".
    expect(restoredWorkerRows(spawn, true)).toEqual([]);
  });

  it("keeps a failed synchronous subagent, which did run", () => {
    expect(restoredWorkerRows({ name: "subagent", args: { agent: "scout" } }, true)).toEqual([
      { agentName: "scout", status: "error", toolUseCount: 0 },
    ]);
  });
});

describe("INTERRUPTED_RUN_MESSAGE", () => {
  it("names Kleio, not the upstream app", () => {
    expect(INTERRUPTED_RUN_MESSAGE).toMatch(/^Kleio stopped mid-run/);
  });
});
