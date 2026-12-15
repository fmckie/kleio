import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppPaths } from "@kleio/core";
import { createHfPullManager } from "./hf-pull-manager.js";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));

function manager(ollama: { answers: boolean; installed: boolean; has?: boolean }) {
  const broadcast = vi.fn();
  const scanLocalModels = vi.fn(async () => []);
  const hf = createHfPullManager({
    paths: { authFile: "/nonexistent/auth.json" } as AppPaths,
    broadcast,
    scanLocalModels,
    broadcastAll: vi.fn(),
    localStatePayload: () => ({ endpoints: [] }),
    ollama: {
      answers: async () => ollama.answers,
      installed: () => ollama.installed,
      has: async () => ollama.has ?? false,
    },
  });
  return { hf, broadcast, scanLocalModels };
}

/** A fake `ollama pull` that prints `lines` and exits with code 0. */
function pullThatExitsCleanly(lines: string): () => Promise<void> {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
  });
  spawn.mockReturnValue(child);
  return async () => {
    child.stderr.write(lines);
    await new Promise((r) => setTimeout(r, 0));
    child.emit("close", 0);
    await vi.waitFor(() => expect(["success", "error"]).toContain(phases.at(-1)));
  };
}
/** Every phase the manager broadcast, in order. */
const phases: unknown[] = [];

function oneGgufRepo(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify([{ path: "m-Q4_K_M.gguf", type: "file", size: 100 }]), {
          status: 200,
        }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  spawn.mockReset();
  phases.length = 0;
});

describe("starting a Hugging Face download", () => {
  it("refuses in plain words, before asking the Hub or running ollama, when Ollama isn't running", async () => {
    const hub = vi.fn();
    vi.stubGlobal("fetch", hub);
    const { hf, broadcast } = manager({ answers: false, installed: true });

    await expect(hf.startHfPull("HuggingFaceTB/SmolLM2-135M-Instruct-GGUF")).rejects.toMatchObject({
      message: "Ollama isn't running on this host. Open Ollama, then try again.",
      // Not a 5xx: it belongs in the window, not in the chat as an error.
      status: 409,
    });
    expect(hub).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    // No download was started, so no window is shown one.
    expect(broadcast).not.toHaveBeenCalled();
    expect(hf.hfPull).toBeNull();
  });

  it("says it couldn't find Ollama when it isn't installed either", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { hf } = manager({ answers: false, installed: false });
    await expect(hf.startHfPull("org/model")).rejects.toMatchObject({
      message:
        "Kleio couldn't find Ollama on this host. Download it from ollama.com/download, open it, then try again.",
      status: 409,
    });
  });

  it("goes on to the Hub once Ollama answers", async () => {
    const hub = vi.fn(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", hub);
    const { hf } = manager({ answers: true, installed: true });
    // An empty repo: it got as far as reading the file list.
    await expect(hf.startHfPull("org/model")).rejects.toMatchObject({
      message: "That repo has no GGUF file for Ollama to pull.",
      status: 400,
    });
    expect(hub).toHaveBeenCalledTimes(1);
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("finishing a Hugging Face download", () => {
  const DONE = "verifying sha256 digest\nwriting manifest\nsuccess\n";

  it("says installed only once Ollama lists the model", async () => {
    oneGgufRepo();
    const finish = pullThatExitsCleanly(DONE);
    const { hf, broadcast, scanLocalModels } = manager({
      answers: true,
      installed: true,
      has: true,
    });
    broadcast.mockImplementation((_t: string, d: { phase: unknown }) => phases.push(d.phase));
    await hf.startHfPull("org/model");
    await finish();
    expect(phases.at(-1)).toBe("success");
    expect(phases.filter((p) => p === "success")).toHaveLength(1);
    expect(scanLocalModels).toHaveBeenCalledWith(true);
  });

  it("says Ollama stopped, not installed, when it exits cleanly after its server was stopped", async () => {
    oneGgufRepo();
    // What ollama 0.30 printed when its server was stopped 22 MB into 1.1 GB.
    const finish = pullThatExitsCleanly(
      "pulling manifest\npulling 77665ea48159:   2% 22 MB/1.1 GB\n",
    );
    const ollama = { answers: true, installed: true, has: false };
    const { hf, broadcast, scanLocalModels } = manager(ollama);
    broadcast.mockImplementation((_t: string, d: { phase: unknown }) => phases.push(d.phase));
    await hf.startHfPull("org/model");
    ollama.answers = false;
    await finish();
    expect(phases).not.toContain("success");
    expect(hf.hfPull).toMatchObject({
      phase: "error",
      error: "Ollama isn't running on this host. Open Ollama, then try again.",
    });
    expect(scanLocalModels).not.toHaveBeenCalled();
  });

  it("says the download stopped when Ollama is up but hasn't got the model", async () => {
    oneGgufRepo();
    const finish = pullThatExitsCleanly(DONE);
    const { hf, broadcast } = manager({ answers: true, installed: true, has: false });
    broadcast.mockImplementation((_t: string, d: { phase: unknown }) => phases.push(d.phase));
    await hf.startHfPull("org/model");
    await finish();
    expect(phases).not.toContain("success");
    expect(hf.hfPull).toMatchObject({
      phase: "error",
      error: "The download stopped before it finished. Try again.",
    });
  });
});

describe("reviewing downloads", () => {
  const chat = {
    id: "org/chat",
    pipeline_tag: "text-generation",
    gguf: { chat_template: "{% if tools %}" },
  };
  it("only lists tool chat models and previews the same quant as the pull", async () => {
    const hub = vi.fn(async (url: string) =>
      Response.json(
        url.includes("/tree/")
          ? [
              { path: "m-Q8_0.gguf", size: 200 },
              { path: "m-Q4_K_M.gguf", size: 120 },
            ]
          : [
              chat,
              { ...chat, id: "org/speech", pipeline_tag: "automatic-speech-recognition" },
              { ...chat, id: "org/embedding", pipeline_tag: undefined },
              { ...chat, id: "org/plain", gguf: { chat_template: "plain" } },
            ],
      ),
    );
    vi.stubGlobal("fetch", hub);
    const { hf } = manager({ answers: true, installed: true });
    expect(await hf.hfSearch("m")).toEqual([
      expect.objectContaining({ id: chat.id, sizeBytes: 120, tag: "Q4_K_M" }),
    ]);
    expect(hub).toHaveBeenCalledTimes(2);
    expect(spawn).not.toHaveBeenCalled();
  });
  it("refuses a changed file before starting Ollama", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(url.includes("/tree/") ? [{ path: "m-Q4_K_M.gguf", size: 200 }] : chat),
    );
    const { hf } = manager({ answers: true, installed: true });
    await expect(hf.startHfPull(chat.id, { sizeBytes: 120, tag: "Q4_K_M" })).rejects.toMatchObject({
      status: 409,
    });
    expect(spawn).not.toHaveBeenCalled();
  });
});
