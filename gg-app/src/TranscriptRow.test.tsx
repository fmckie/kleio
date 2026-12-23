// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentsAt, MOCK_RUN } from "./olympus/fixtures";

// Counts each time the rows are asked for.
const rowsChunk = vi.hoisted(() => ({ loads: 0 }));
vi.mock("./olympus/OlympusRows", async (original) => {
  rowsChunk.loads += 1;
  return original();
});

// The row's imports reach agent.ts, which reads the current window at load.
mockWindows("main");
mockIPC(() => new Promise(() => {}));
const { TranscriptRow } = await import("./TranscriptRow");
const { FileViewerProvider } = await import("./kleio/FileViewerProvider");

afterEach(() => {
  cleanup();
  document.documentElement.className = "";
});

// Regression: on an iPhone a tap on an attached picture did nothing: it was
// handed to an iOS call that ignores local files and reports success.
describe("a picture attached to a message", () => {
  const FIRST = "data:image/png;base64,Zmlyc3Q=";
  const SECOND = "data:image/png;base64,c2Vjb25k";
  const message = { kind: "user" as const, id: 7, text: "Look", images: [FIRST, SECOND] };

  /** Every call to the shell from here on. */
  function shellCalls(): [string, unknown][] {
    const calls: [string, unknown][] = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return new Promise(() => {});
    });
    return calls;
  }
  const openings = (calls: [string, unknown][]): unknown[] =>
    calls.filter(([cmd]) => cmd === "open_image_data").map(([, args]) => args);

  it.each(["platform-ios", "platform-macos"])("opens in the viewer (%s)", async (platform) => {
    document.documentElement.classList.add(platform);
    const calls = shellCalls();
    render(
      <FileViewerProvider>
        <TranscriptRow item={message} />
      </FileViewerProvider>,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Open attached image" })[1]!);
    const viewer = await screen.findByRole("dialog", { name: "Attached image" });
    const shown = within(viewer).getByRole("img", { name: "Attached image" });
    expect(shown.getAttribute("src")).toBe(SECOND);
    expect(openings(calls)).toEqual([]);

    fireEvent.click(within(viewer).getByRole("button", { name: "Open in app" }));
    expect(openings(calls)).toEqual([{ mediaType: "image/png", data: "c2Vjb25k" }]);
  });

  it("opens in its own app where there is no viewer", () => {
    const calls = shellCalls();
    render(<TranscriptRow item={message} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Open attached image" })[0]!);
    expect(openings(calls)).toEqual([{ mediaType: "image/png", data: "Zmlyc3Q=" }]);
  });
});

// In this order: the feed only stands in the first time the rows are asked for.
describe("a turn's subagents", () => {
  const group = {
    kind: "subagent_group" as const,
    id: 40,
    agents: agentsAt(MOCK_RUN, 12_000),
  };

  /** Opens the turn's helpers, once they have loaded. */
  async function openHelpers(): Promise<void> {
    fireEvent.click(await screen.findByRole("button", { name: /^4 helpers/ }));
  }

  it("on the desktop: a plain feed while they load, then one line that opens to a row each", async () => {
    document.documentElement.classList.add("platform-macos");
    const { container } = render(<TranscriptRow item={group} />);
    expect(container.querySelector(".subagents-head")?.textContent).toContain("4 agents running");
    expect(container.querySelectorAll(".subagent")).toHaveLength(4);
    expect(container.querySelector(".oly-rows")).toBeNull();
    await openHelpers();
    expect(container.querySelector(".oly-rows")).not.toBeNull();
    expect(rowsChunk.loads).toBe(1);
    expect(container.querySelector(".subagents")).toBeNull();
    expect([...container.querySelectorAll(".oly-god")].map((god) => god.textContent)).toEqual([
      "Athena",
      "Hephaestus",
      "Argus",
      "Nike",
    ]);
  });

  it("on the iPhone: the same rows, from the same chunk", async () => {
    document.documentElement.classList.add("platform-ios");
    const { container } = render(<TranscriptRow item={group} />);
    await openHelpers();
    expect(container.querySelectorAll(".oly-row")).toHaveLength(4);
    expect(rowsChunk.loads).toBe(1);
    expect(container.querySelector(".subagents")).toBeNull();
    expect([...container.querySelectorAll(".oly-god")].map((god) => god.textContent)).toEqual([
      "Athena",
      "Hephaestus",
      "Argus",
      "Nike",
    ]);
  });

  it("on the desktop: a stopped run reaches the rows as stopped", async () => {
    document.documentElement.classList.add("platform-macos");
    const { container } = render(<TranscriptRow item={{ ...group, aborted: true }} />);
    expect(await screen.findByRole("button", { name: "4 helpers, 4 stopped" })).toBeTruthy();
    await openHelpers();
    expect(container.querySelectorAll(".oly-row.is-stop")).toHaveLength(4);
  });
});

describe("a question to Helper", () => {
  it("wraps its leading mention in a span and keeps its full text", () => {
    const text = "@Help how do I copy a block?";
    const { container } = render(<TranscriptRow item={{ kind: "user", id: 1, text, ken: true }} />);
    const bubble = container.querySelector(".user-msg.user-ken");
    const mentions = container.querySelectorAll(".helper-mention");
    expect(mentions).toHaveLength(1);
    expect(mentions[0]?.textContent).toBe("@Help");
    expect(bubble?.textContent).toBe(text);
  });

  it("has no span when the text does not start with a mention", () => {
    const text = "ask @helper about this, or see @helper.ts";
    const { container } = render(<TranscriptRow item={{ kind: "user", id: 2, text, ken: true }} />);
    expect(container.querySelector(".helper-mention")).toBeNull();
    expect(container.querySelector(".user-msg.user-ken")?.textContent).toBe(text);
  });

  it("leaves a message to Kleio alone, even one that opens with the mention", () => {
    const text = "@helper is the name of the trigger";
    const { container } = render(<TranscriptRow item={{ kind: "user", id: 3, text }} />);
    expect(container.querySelector(".helper-mention")).toBeNull();
    expect(container.querySelector(".user-msg")?.textContent).toBe(text);
  });
});
