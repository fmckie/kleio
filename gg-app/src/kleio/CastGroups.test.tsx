// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CAST_NOW, castGroups, type GroupListSize } from "./castFixtures";
import { CastGroupForm } from "./CastGroupForm";
import { CastGroups } from "./CastGroups";
import { createGroup, deleteGroup, listModels, updateGroup, type Blob } from "./kleioApi";
import type * as KleioApi from "./kleioApi";
import type { PurposeGroup, PurposeOffer } from "./refined/cast/GroupHall";

// The group's parts come by way of useGroupChat, whose Markdown reaches the Tauri bridge on import.
vi.mock("../agent", () => ({ openProjectPath: vi.fn(), sendPrompt: vi.fn() }));
vi.mock("../RadioButton", () => ({ RadioButton: () => null }));
vi.mock("../WindowLayoutButton", () => ({ WindowLayoutButton: () => null }));
vi.mock("./kleioApi", async (importOriginal) => ({
  ...(await importOriginal<typeof KleioApi>()),
  listModels: vi.fn(),
  createGroup: vi.fn(),
  updateGroup: vi.fn(),
  deleteGroup: vi.fn(),
}));

const OLD_HOST: PurposeOffer = { models: [], defaultBlobModel: "" };
const NEW_HOST: PurposeOffer = {
  ...OLD_HOST,
  groupAim: true,
  groupAnswers: ["best", "everyone"],
};

const onClose = vi.fn();
const onCreate = vi.fn();
const onOpen = vi.fn();
const onEdit = vi.fn();
const onSaved = vi.fn();
const onCancel = vi.fn();
const onDeleted = vi.fn();

function drawList(
  size: GroupListSize,
  over: { groups?: PurposeGroup[] | null; blobs?: Blob[]; error?: string | null } = {},
): void {
  const list = castGroups(size);
  render(
    <CastGroups
      groups={over.groups === undefined ? list.groups : over.groups}
      blobs={over.blobs ?? list.blobs}
      error={over.error ?? null}
      onClose={onClose}
      onCreate={onCreate}
      onOpen={onOpen}
      onEdit={onEdit}
      now={CAST_NOW}
    />,
  );
}

async function drawForm(
  group?: PurposeGroup,
  { host = NEW_HOST, blobs = castGroups(12).blobs }: { host?: PurposeOffer; blobs?: Blob[] } = {},
): Promise<void> {
  vi.mocked(listModels).mockResolvedValue(host);
  await act(async () => {
    render(
      <CastGroupForm
        {...(group ? { group } : {})}
        blobs={blobs}
        onSaved={onSaved}
        onCancel={onCancel}
        onDeleted={onDeleted}
      />,
    );
  });
}

const temple = (): HTMLElement => screen.getByRole("group", { name: "Groups" });
const band = (name: string): HTMLElement =>
  within(temple()).getByRole("button", { name: new RegExp(`^${name}\\.`) });
const card = (name: string): HTMLElement => screen.getByRole("region", { name });
const chosen = (): (string | null)[] =>
  within(temple())
    .getAllByRole("button", { pressed: true })
    .map((b) => b.querySelector("strong")?.textContent ?? null);
const named = (id: string): PurposeGroup =>
  castGroups(12).groups.find((g) => g.id === id) as PurposeGroup;
/** As a host that has the new fields sends it. */
const onNewHost = (id: string, over: Partial<PurposeGroup> = {}): PurposeGroup => ({
  ...named(id),
  aim: null,
  answers: null,
  waiting: false,
  ...over,
});
const who = (): HTMLElement => screen.getByRole("region", { name: "Who’s in" });
const picks = (): HTMLButtonElement[] => within(who()).queryAllByRole("button");
const pick = (name: string): HTMLButtonElement => within(who()).getByRole("button", { name });
const standing = (): number => document.querySelectorAll(".rf-band-hall .rf-band-crowd > *").length;
const aimBox = (): HTMLTextAreaElement =>
  screen.getByLabelText(/^What (are they working on|should they work on together)\?$/);
const button = (name: string): HTMLButtonElement => screen.getByRole("button", { name });
const type = (el: HTMLElement, value: string): void => {
  fireEvent.change(el, { target: { value } });
};
const press = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(el);
  });
};
const answer = async (name: RegExp): Promise<void> => {
  fireEvent.click(screen.getByRole("button", { name: /^Who answers/ }));
  await press(
    within(screen.getByRole("group", { name: "Who answers" })).getByRole("button", { name }),
  );
};

beforeEach(() => {
  vi.useFakeTimers({ now: CAST_NOW, toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
  document.documentElement.className = "";
});

describe("the groups in their temple", () => {
  it("waits with a skeleton, and shows why the host could not be read", () => {
    drawList(0, { groups: null });
    expect(document.querySelector(".list-skeleton")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "No groups yet" })).toBeNull();
    cleanup();

    drawList(0, { groups: null, error: "The host is not reachable." });
    expect(screen.getByRole("alert").textContent).toBe("The host is not reachable.");
    expect(document.querySelector(".list-skeleton")).toBeNull();
  });

  it("with no specialists, says to make one first and holds New group back", () => {
    drawList(0, { blobs: [] });
    expect(screen.getByRole("heading", { name: "No groups yet" })).toBeTruthy();
    expect(screen.getByText(/Create a specialist first, then add it to a group\./)).toBeTruthy();
    expect(button("New group").disabled).toBe(true);
    expect(button("New group").title).toBe("Create a specialist first");
  });

  it("with no groups, offers one button to make the first", () => {
    drawList(0);
    expect(screen.getByRole("heading", { name: "No groups yet" })).toBeTruthy();
    fireEvent.click(button("New group"));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("keeps a free plinth beside one group, which makes the next", () => {
    drawList(1);
    expect(chosen()).toEqual(["Lisbon offsite"]);
    expect(band("Lisbon offsite").getAttribute("aria-label")).toMatch(
      /^Lisbon offsite\. Replying…\. Ledger: /,
    );
    fireEvent.click(within(temple()).getByRole("button", { name: "New group" }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 in all, 1 replying")).toBeTruthy();
  });

  it("shows who is in the chosen one, who is replying and the latest message", () => {
    drawList(1);
    const c = card("Lisbon offsite");
    expect(within(c).getByText("Scout, Ledger, Quill and Courier")).toBeTruthy();
    expect(within(c).getByText("Quill is replying…")).toBeTruthy();
    // Said plainly: the reply's own link and emphasis marks are not shown.
    const last = c.querySelector(".rf-band-last")?.textContent ?? "";
    expect(last).toMatch(/^Ledger, today 14:09: Taberna do Largo fits: €456 for 12/);
    expect(last).not.toMatch(/[[\]*]|out\//);
    fireEvent.click(within(c).getByRole("button", { name: "Open chat" }));
    expect(onOpen).toHaveBeenCalledWith("lisbon");
    fireEvent.click(within(c).getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledWith("lisbon");
  });

  it("starts on the one replying, moves on a click, and stays there when read again", () => {
    const list = castGroups(3);
    const props = {
      blobs: list.blobs,
      error: null,
      onClose,
      onCreate,
      onOpen,
      onEdit,
      now: CAST_NOW,
    };
    const { rerender } = render(<CastGroups groups={list.groups} {...props} />);
    expect(chosen()).toEqual(["Lisbon offsite"]);
    fireEvent.click(band("Kitchen crew"));
    expect(chosen()).toEqual(["Kitchen crew"]);
    expect(onOpen).not.toHaveBeenCalled();
    expect(within(card("Kitchen crew")).getByText("2 members")).toBeTruthy();
    fireEvent.click(band("Money desk"));
    expect(within(card("Money desk")).getByText("No messages yet. Say hello.")).toBeTruthy();
    rerender(<CastGroups groups={castGroups(3).groups} {...props} />);
    expect(chosen()).toEqual(["Money desk"]);
    // It is gone: back to the one replying.
    rerender(<CastGroups groups={castGroups(1).groups} {...props} />);
    expect(chosen()).toEqual(["Lisbon offsite"]);
  });

  it("stands five in the temple and lists the others, which step in when picked", () => {
    drawList(12);
    expect(within(temple()).getAllByRole("button")).toHaveLength(5);
    const more = card("More groups");
    expect(within(more).getAllByRole("button")).toHaveLength(7);
    fireEvent.click(within(more).getByRole("button", { name: /^Travel desk/ }));
    expect(chosen()).toEqual(["Travel desk"]);
    expect(document.activeElement).toBe(card("Travel desk"));
    expect(
      within(card("Travel desk")).getByText("1 deleted specialist. Edit the group to remove it."),
    ).toBeTruthy();
  });

  it("says Needs you on its plinth, its card and its row, and goes to it from the top", () => {
    const { groups } = castGroups(12);
    drawList(12, {
      groups: groups.map((g, i) => ({ ...g, waiting: i === 2 || i === 11 })),
    });
    // Both stand in the temple, and it starts on the first.
    const [third, last] = [groups[2]?.name ?? "", groups[11]?.name ?? ""];
    expect(chosen()).toEqual([third]);
    expect(within(band(third)).getByText("Needs you")).toBeTruthy();
    expect(within(card(third)).getByText("Needs you")).toBeTruthy();
    fireEvent.click(button("2 need you"));
    expect(chosen()).toEqual([last]);
    cleanup();

    // More need you than there are places.
    drawList(12, { groups: groups.map((g) => ({ ...g, waiting: true })) });
    expect(within(card("More groups")).getAllByText("Needs you")).toHaveLength(7);
  });

  it("shows what a group is for where the host knows it", () => {
    drawList(1, { groups: [onNewHost("troupe-1", { aim: "Feed everyone." })] });
    expect(within(card("Kitchen crew")).getByText("Feed everyone.")).toBeTruthy();
    cleanup();
    drawList(1, { groups: [named("troupe-1")] });
    expect(screen.queryByText(/what it is for/)).toBeNull();
  });
});

describe("the group form", () => {
  it("starts a new group empty, with its purpose in focus and the button held back", async () => {
    await drawForm();
    expect(screen.getByRole("form", { name: "New group" })).toBeTruthy();
    const name = screen.getByLabelText("Name") as HTMLInputElement;
    expect(name.maxLength).toBe(40);
    expect(document.activeElement).toBe(screen.getByLabelText(/^What should they work on/));
    expect(standing()).toBe(0);
    expect(picks()).toHaveLength(26);
    expect(picks().every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(screen.getByText("Pick at least one")).toBeTruthy();
    expect(button("Bring them together").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.getByText(/sees all of its messages, each other’s too\./)).toBeTruthy();
    fireEvent.click(button("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("makes a group of one, with nothing sent that was not set", async () => {
    const made = named("troupe-1");
    vi.mocked(createGroup).mockResolvedValue(made);
    await drawForm();
    type(screen.getByLabelText("Name"), "  Crew  ");
    fireEvent.click(pick("Chef"));
    expect(standing()).toBe(1);
    await press(button("Bring them together"));
    expect(createGroup).toHaveBeenCalledWith({
      name: "Crew",
      emoji: "💬",
      color: "lilac",
      members: ["chef"],
    });
    expect(onSaved).toHaveBeenCalledWith(made);
  });

  it("sends what a new group is for and who answers", async () => {
    vi.mocked(createGroup).mockResolvedValue(named("troupe-1"));
    await drawForm();
    type(aimBox(), " Feed everyone. ");
    type(screen.getByLabelText("Name"), "Crew");
    fireEvent.click(pick("Chef"));
    await answer(/^Everyone/);
    await press(button("Bring them together"));
    expect(vi.mocked(createGroup).mock.calls[0]?.[0]).toMatchObject({
      aim: "Feed everyone.",
      answers: "everyone",
    });
  });

  it("suggests who and a name from the purpose, until you choose", async () => {
    await drawForm();
    const box = screen.getByLabelText(/^What should they work on/);
    vi.useFakeTimers();
    try {
      const say = (words: string): void => {
        fireEvent.change(box, { target: { value: words } });
        act(() => void vi.advanceTimersByTime(500));
      };
      say("Plan the week’s dinners");
      const names = (): (string | null)[] =>
        picks()
          .filter((b) => b.getAttribute("aria-pressed") === "true")
          .map((b) => b.textContent);
      expect(names()).toContain("Chef");
      expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Symposium");
      expect(button("Bring them together").disabled).toBe(false);
      say("Nothing they know");
      expect(names()).toEqual([]);

      // What you pick or name yourself stays.
      say("Plan the week’s dinners");
      const chef = picks().find((b) => b.textContent === "Chef") as HTMLElement;
      fireEvent.click(chef);
      fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Us" } });
      const mine = names();
      say("Plan the dinners and the trip");
      expect(names()).toEqual(mine);
      expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Us");
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes up to eight, and lets one out again", async () => {
    await drawForm();
    for (const b of picks().slice(0, 8)) fireEvent.click(b);
    expect(standing()).toBe(8);
    expect(screen.getByText("8 of 8. The group is full")).toBeTruthy();
    const rest = picks().filter((b) => b.getAttribute("aria-pressed") === "false");
    expect(rest).toHaveLength(18);
    expect(rest.every((b) => b.disabled)).toBe(true);
    fireEvent.click(picks()[0] as HTMLElement);
    expect(standing()).toBe(7);
    expect(picks().some((b) => b.disabled)).toBe(false);
  });

  it("finds a specialist by name or job", async () => {
    await drawForm();
    type(screen.getByLabelText("Find a specialist by name or job"), "chef");
    expect(picks().map((b) => b.textContent)).toContain("Chef");
    expect(picks().length).toBeLessThan(26);
    type(screen.getByLabelText("Find a specialist by name or job"), "zzz");
    expect(screen.getByText("Nobody matches that.")).toBeTruthy();
  });

  it("hides what an older host doesn't offer, and sends none of it", async () => {
    const kitchen: PurposeGroup = { ...named("troupe-1"), color: "mint", emoji: "🍳" };
    vi.mocked(updateGroup).mockResolvedValue(kitchen);
    await drawForm(kitchen, { host: OLD_HOST });
    expect(screen.queryByRole("textbox", { name: /^What/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Who answers/ })).toBeNull();
    fireEvent.click(pick("Herald"));
    await press(button("Save"));
    expect(updateGroup).toHaveBeenCalledWith("troupe-1", {
      name: "Kitchen crew",
      emoji: "🍳",
      color: "mint",
      members: ["chef", "gardener", "herald"],
    });
    expect(onSaved).toHaveBeenCalledWith(kitchen);
  });

  it("leaves unset what was unset when something else is saved", async () => {
    vi.mocked(updateGroup).mockResolvedValue(named("troupe-1"));
    await drawForm(onNewHost("troupe-1"));
    expect(button("Who answersThey work it out")).toBeTruthy();
    expect(button("Save").disabled).toBe(true);
    type(screen.getByLabelText("Name"), "Cooks");
    await press(button("Save"));
    const sent = vi.mocked(updateGroup).mock.calls[0]?.[1];
    expect(sent).toMatchObject({ name: "Cooks" });
    expect(sent).not.toHaveProperty("aim");
    expect(sent).not.toHaveProperty("answers");
  });

  it("clears what it was for and who answers with null", async () => {
    vi.mocked(updateGroup).mockResolvedValue(named("troupe-1"));
    await drawForm(onNewHost("troupe-1", { aim: "Feed everyone.", answers: "best" }));
    expect(aimBox().value).toBe("Feed everyone.");
    type(aimBox(), "  ");
    await answer(/^They work it out/);
    await press(button("Save"));
    expect(vi.mocked(updateGroup).mock.calls[0]?.[1]).toMatchObject({ aim: null, answers: null });
  });

  it("refuses what is too long before sending it, and keeps the words", async () => {
    await drawForm(onNewHost("troupe-1"));
    type(aimBox(), "a".repeat(303));
    expect(screen.getByRole("alert").textContent).toBe(
      "Keep it to 300 characters. This is 3 too many.",
    );
    expect(button("Save").disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form", { name: "Edit Kitchen crew" }));
    expect(updateGroup).not.toHaveBeenCalled();
    expect(aimBox().value).toHaveLength(303);
    type(aimBox(), "a".repeat(300));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button("Save").disabled).toBe(false);
  });

  it("holds Save back without a name or without a member", async () => {
    await drawForm(named("troupe-3"));
    type(screen.getByLabelText("Name"), "   ");
    expect(button("Save").disabled).toBe(true);
    type(screen.getByLabelText("Name"), "Desk");
    expect(button("Save").disabled).toBe(false);
    fireEvent.click(pick("Herald"));
    expect(button("Save").disabled).toBe(true);
  });

  it("lists a deleted member so it can be taken out", async () => {
    await drawForm(named("troupe-5"));
    expect(screen.getByText("3 of 8")).toBeTruthy();
    expect(standing()).toBe(2);
    expect(pick("Deleted specialist").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(pick("Deleted specialist"));
    expect(screen.getByText("2 of 8")).toBeTruthy();
    expect(screen.queryByText("Deleted specialist")).toBeNull();
  });

  it("says there is nobody to pick when there are no specialists", async () => {
    await drawForm(undefined, { blobs: [] });
    expect(screen.getByText("No specialists yet. Create one first.")).toBeTruthy();
    expect(picks()).toHaveLength(0);
  });

  it("is held back while saving; an error keeps everything typed and lets you try again", async () => {
    let fail: (e: Error) => void = () => undefined;
    vi.mocked(updateGroup).mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    await drawForm(onNewHost("troupe-1"));
    type(aimBox(), "Feed everyone.");
    type(screen.getByLabelText("Name"), "Cooks");
    fireEvent.click(pick("Herald"));
    await answer(/^Whoever fits best/);
    await press(button("Save"));
    expect(button("Saving…").disabled).toBe(true);
    expect(button("Delete").disabled).toBe(true);
    await act(async () => fail(new Error("The host said no.")));
    expect(screen.getByRole("alert").textContent).toBe("The host said no.");
    expect(onSaved).not.toHaveBeenCalled();
    expect(aimBox().value).toBe("Feed everyone.");
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Cooks");
    expect(pick("Herald").getAttribute("aria-pressed")).toBe("true");
    expect(button("Who answersWhoever fits best")).toBeTruthy();
    expect(button("Save").disabled).toBe(false);
  });

  it("asks before leaving with changes", async () => {
    await drawForm(named("troupe-1"));
    type(screen.getByLabelText("Name"), "Cooks");
    fireEvent.click(button("Cancel"));
    expect(onCancel).not.toHaveBeenCalled();
    const ask = screen.getByRole("dialog", { name: "Leave without saving?" });
    await press(within(ask).getByRole("button", { name: "Discard" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("asks before deleting, and deletes only on the answer", async () => {
    vi.mocked(deleteGroup).mockResolvedValue(undefined);
    await drawForm(named("troupe-1"));
    fireEvent.click(button("Delete"));
    expect(deleteGroup).not.toHaveBeenCalled();
    const ask = screen.getByRole("dialog", { name: "Delete Kitchen crew?" });
    await press(within(ask).getByRole("button", { name: "Delete" }));
    expect(deleteGroup).toHaveBeenCalledWith("troupe-1");
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("on a Mac that can be the host, says who receives messages when AI chooses", async () => {
    document.documentElement.className = "platform-macos";
    await drawForm();
    expect(screen.getByText(/Typesafe Jev receives specialist details/)).toBeTruthy();
  });
});
