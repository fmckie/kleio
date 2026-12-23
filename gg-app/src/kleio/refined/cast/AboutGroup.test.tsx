// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Asset } from "../../AssetsPanel";
import { castGroup } from "../../castFixtures";
import { roomOf } from "../../castLayout";
import type { GroupTurnOutcome } from "../../kleioApi";
import type * as ViewerContext from "../../viewerContext";
import css from "./about-group.css?raw";
import { GroupFiles, GroupSetup, WhosIn } from "./AboutGroup";
import type { PurposeGroup } from "./GroupHall";

const openAt = vi.hoisted(() => vi.fn());
vi.mock("../../../RadioButton", () => ({ RadioButton: () => null }));
vi.mock("../../../WindowLayoutButton", () => ({ WindowLayoutButton: () => null }));
vi.mock("../../viewerContext", async (importOriginal) => ({
  ...(await importOriginal<typeof ViewerContext>()),
  useOpenFile: () => openAt,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const { group, blobs } = castGroup(4);
const byId = new Map(blobs.map((b) => [b.id, b]));
const job = (id: string): string => byId.get(id)?.job ?? "";

describe("who's in", () => {
  const onCall = vi.fn();
  const onOpen = vi.fn();
  const onEdit = vi.fn();
  const draw = (
    over: {
      typing?: string[];
      outcomes?: Record<string, GroupTurnOutcome>;
      asking?: string[];
      gone?: number;
    } = {},
  ): void => {
    const { typing = [], outcomes = {}, asking = [], gone = 0 } = over;
    render(
      <WhosIn
        group={group}
        room={roomOf(blobs, { typing, outcomes, messages: [] })}
        asking={asking}
        gone={gone}
        onCall={onCall}
        onOpen={onOpen}
        onEdit={onEdit}
      />,
    );
  };
  const calls = (): (string | null)[] =>
    screen.getAllByRole("button", { name: /^Call on / }).map((b) => b.getAttribute("aria-label"));

  it("gives each member a row with its god and its job", () => {
    draw();
    const rows = within(screen.getByRole("list", { name: "Who’s in Lisbon offsite" }));
    expect(rows.getAllByRole("listitem")).toHaveLength(4);
    expect(document.querySelectorAll(".rf-item .rf-god")).toHaveLength(4);
    expect(calls()).toEqual(blobs.map((b) => `Call on ${b.name}. ${b.job}`));
    expect(screen.queryByText(/deleted specialist/)).toBeNull();
  });

  it("says who waits for you, who is replying and whose turn went wrong", () => {
    draw({
      typing: ["quill", "courier"],
      asking: ["courier"],
      outcomes: {
        scout: { kind: "timed_out", reason: "took over 2 min" } as GroupTurnOutcome,
        ledger: { kind: "replied" } as GroupTurnOutcome,
      },
    });
    expect(calls()).toEqual([
      "Call on Scout. Stopped: took over 2 min",
      // A turn that went well needs no word: its job is back.
      `Call on Ledger. ${job("ledger")}`,
      "Call on Quill. Replying…",
      "Call on Courier. Waiting for you",
    ]);
    expect(screen.getByText("Waiting for you").className).toBe("rf-about-you");
  });

  it("calls on a member, opens its own chat and changes who's in", () => {
    draw();
    fireEvent.click(screen.getByRole("button", { name: /^Call on Quill\./ }));
    expect(onCall).toHaveBeenCalledExactlyOnceWith(byId.get("quill"));
    expect(onOpen).not.toHaveBeenCalled();
    const own = screen.getByRole("button", { name: "Open Quill’s own chat" });
    expect(own.title).toBe("Open Quill’s own chat");
    fireEvent.click(own);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("quill");
    expect(onCall).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Change who’s in" }));
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("hides the way to its own chat until looked at, and never on the iPhone", () => {
    const hiding = css.split("}").filter((rule) => rule.includes("opacity: 0"));
    expect(hiding).toHaveLength(1);
    expect(hiding[0]).toContain("html:not(.platform-ios)");
    expect(hiding[0]).toContain(":not(:hover, :focus-within)");
  });

  it("counts the deleted ones still in it", () => {
    draw({ gone: 1 });
    expect(screen.getByText("1 deleted specialist. Edit the group to remove it.")).toBeTruthy();
    cleanup();
    draw({ gone: 2 });
    expect(screen.getByText("2 deleted specialists. Edit the group to remove them.")).toBeTruthy();
  });
});

describe("their files", () => {
  const asset = (path: string, label: string, blobId = "scout", by = "Scout"): Asset => ({
    owner: { kind: "group", groupId: group.id, blobId } as Asset["owner"],
    path,
    label,
    by,
  });
  const onError = vi.fn();

  it("says so when there are none", () => {
    render(<GroupFiles assets={[]} byId={byId} onError={onError} />);
    expect(screen.getByText("Nothing yet. What they make together is kept here.")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("opens one, saying so while it opens", async () => {
    let opened: () => void = () => undefined;
    openAt.mockReturnValue(new Promise<void>((done) => (opened = done)));
    const plan = asset("out/plan.pdf", "The plan");
    const site = asset("site/index.html", "The site", "gone", "Old friend");
    render(<GroupFiles assets={[plan, site]} byId={byId} onError={onError} />);
    const row = screen.getByRole<HTMLButtonElement>("button", {
      name: "Open The plan, from Scout",
    });
    expect(row.textContent).toBe("The planFrom Scout");
    // One whose maker was deleted still says who made it.
    expect(screen.getByText("From Old friend")).toBeTruthy();
    expect(document.querySelectorAll(".rf-god")).toHaveLength(1);

    fireEvent.click(row);
    expect(openAt).toHaveBeenCalledExactlyOnceWith(plan.owner, plan.path, plan.label);
    expect(row.textContent).toBe("The planOpening…");
    expect(row.disabled).toBe(true);
    await act(async () => opened());
    expect(row.textContent).toBe("The planFrom Scout");
    expect(onError).not.toHaveBeenCalled();
  });

  it("hands on why one didn't open", async () => {
    openAt.mockRejectedValue(new Error("no"));
    render(<GroupFiles assets={[asset("a.txt", "Notes")]} byId={byId} onError={onError} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Open Notes/ }));
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(String));
  });

  it("on the iPhone says it above the list, until the next one is tried", async () => {
    document.documentElement.classList.add("platform-ios");
    try {
      onError.mockClear();
      openAt.mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce(undefined);
      render(<GroupFiles assets={[asset("a.txt", "Notes")]} byId={byId} onError={onError} />);
      const open = async (): Promise<void> => {
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: /^Open Notes/ }));
        });
      };
      await open();
      expect(screen.getByRole("alert").textContent).toBeTruthy();
      expect(onError).not.toHaveBeenCalled();
      await open();
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      document.documentElement.classList.remove("platform-ios");
    }
  });
});

describe("its setup", () => {
  const onEdit = vi.fn();
  const onDelete = vi.fn<() => Promise<string | null>>();

  function Setup({ over = {} }: { over?: Partial<PurposeGroup> }): React.ReactElement {
    const [asking, setAsking] = useState(false);
    return (
      <GroupSetup
        group={{ ...group, ...over }}
        onEdit={onEdit}
        onDelete={onDelete}
        asking={asking}
        onAsking={setAsking}
      />
    );
  }
  const facts = (): (string | null)[][] =>
    [...document.querySelectorAll(".rf-facts > div")].map((row) =>
      [...row.children].map((c) => c.textContent),
    );
  const HANDING = ["Handing over", "They can call on each other with @"];

  it("says what it is for and who answers", () => {
    render(<Setup over={{ aim: "Plan the trip.", answers: "best" }} />);
    expect(facts()).toEqual([
      ["For", "Plan the trip."],
      ["Who answers", "Whoever fits best"],
      HANDING,
    ]);
    cleanup();
    render(<Setup over={{ aim: null, answers: null }} />);
    expect(facts()).toEqual([
      ["For", "Nothing written yet"],
      ["Who answers", "They work it out"],
      HANDING,
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("leaves out what an older host doesn't say", () => {
    render(<Setup />);
    expect(facts()).toEqual([HANDING]);
  });

  it("asks once before deleting, and can be kept", async () => {
    onDelete.mockResolvedValue(null);
    render(<Setup />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).not.toHaveBeenCalled();
    const words = "Delete Lisbon offsite and this chat? Its specialists stay.";
    expect(screen.getByRole("group", { name: words })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByText(words)).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(onDelete).toHaveBeenCalledOnce();
    expect(screen.queryByText(words)).toBeNull();
  });

  it("keeps a refusal on screen", async () => {
    onDelete.mockResolvedValue("Your host is away.");
    render(<Setup />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(screen.getByRole("alert").textContent).toBe("Your host is away.");
    expect(screen.getByRole("button", { name: "Keep" })).toBeTruthy();
  });
});
