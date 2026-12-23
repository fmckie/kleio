// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { systemTimezone } from "../../blobFormat";
import { CAST_MODELS, CAST_NOW, castRoster } from "../../castFixtures";
import {
  addSchedule,
  createBlob,
  deleteBlob,
  listConnections,
  listModels,
  updateBlob,
  type Blob,
  type ModelList,
  type Schedule,
} from "../../kleioApi";
import type * as KleioApi from "../../kleioApi";
import { JobForm } from "./JobForm";

vi.mock("../../../agent", () => ({ openUrl: vi.fn() }));
vi.mock("../../../RadioButton", () => ({ RadioButton: () => null }));
vi.mock("../../../WindowLayoutButton", () => ({ WindowLayoutButton: () => null }));
vi.mock("../../useKleioRemote", () => ({ useKleioRemote: () => ({ status: null }) }));
vi.mock("../../kleioApi", async (importOriginal) => ({
  ...(await importOriginal<typeof KleioApi>()),
  listModels: vi.fn(),
  createBlob: vi.fn(),
  updateBlob: vi.fn(),
  deleteBlob: vi.fn(),
  addSchedule: vi.fn(),
  listConnections: vi.fn(),
  getSetupStatus: vi.fn(async () => null),
}));

const chef = (): Blob => castRoster(7).find((b) => b.id === "chef") as Blob;
/** A host that can set thinking and keep quiet. */
const NEW_HOST: ModelList = {
  ...CAST_MODELS,
  onlyWhenItMatters: true,
  models: CAST_MODELS.models.map((m) =>
    m.id === "sonnet" ? { ...m, thinking: ["off", "low", "high"] } : m,
  ),
};
const onSaved = vi.fn();
const onCancel = vi.fn();
const onChanged = vi.fn(async () => undefined);

async function draw(
  blob?: Blob,
  over: Partial<React.ComponentProps<typeof JobForm>> = {},
): Promise<void> {
  render(
    <JobForm
      {...(blob ? { blob } : {})}
      others={castRoster(7).filter((b) => b.id !== blob?.id)}
      {...over}
      onSaved={onSaved}
      onCancel={onCancel}
      onChanged={onChanged}
      now={CAST_NOW}
    />,
  );
  await act(async () => {});
}
const press = async (name: string | RegExp): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const say = (job: string): void => {
  fireEvent.change(screen.getByRole("textbox", { name: /^What (should|does)/ }), {
    target: { value: job },
  });
};
const sent = (): unknown => vi.mocked(createBlob).mock.calls[0]?.[0];

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(listModels).mockResolvedValue(CAST_MODELS);
  vi.mocked(listConnections).mockResolvedValue({ configured: true, connections: [] });
  vi.mocked(createBlob).mockImplementation(async () => ({ blob: { ...chef(), schedules: [] } }));
  vi.mocked(updateBlob).mockImplementation(async () => ({ blob: chef() }));
  vi.mocked(addSchedule).mockImplementation(async () => ({ id: "s1" }) as Schedule);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("making a specialist", () => {
  it("sends an older host nothing it doesn't know", async () => {
    await draw();
    say("Every weekday at 8am, read my Gmail and tell me only if one needs a reply");
    expect(screen.queryByRole("button", { name: /^Tells you/ })).toBeNull();
    await press(/^Thinks with/);
    expect(screen.queryByRole("group", { name: "How hard it thinks" })).toBeNull();
    await press("Bring Envoy to life");
    expect(sent()).toEqual({
      name: "Envoy",
      job: "Every weekday at 8am, read my Gmail and tell me only if one needs a reply",
      ...{ shape: "ghost", face: "calm", color: "sky" },
      timezone: systemTimezone(),
      autoSchedule: true,
    });
    expect(addSchedule).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("sends thinking and keeping quiet to a host that offers them", async () => {
    vi.mocked(listModels).mockResolvedValue(NEW_HOST);
    await draw();
    say("Every weekday at 8am, read my Gmail and tell me only if one needs a reply");
    await press(/^Thinks with/);
    await press("High");
    await press("Bring Envoy to life");
    expect(sent()).toMatchObject({ thinking: "high", onlyWhenItMatters: true });
  });

  it("adds the schedule itself when the words name no time", async () => {
    await draw();
    say("Watch the price of the lamp");
    await press("Bring Haggler to life");
    expect(sent()).toMatchObject({ autoSchedule: false });
    expect(vi.mocked(addSchedule).mock.calls[0]?.[1]).toMatchObject({
      kind: "interval",
      everyMinutes: 120,
      prompt: "Watch the price of the lamp",
    });
  });

  it("uses a time you pick instead of the words", async () => {
    await draw();
    say("Every weekday at 8am, read the news");
    await press(/^When/);
    await press("At a time you pick");
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "09:15" } });
    await press("Bring Crier to life");
    expect(sent()).toMatchObject({ autoSchedule: false });
    expect(vi.mocked(addSchedule).mock.calls[0]?.[1]).toMatchObject({
      kind: "weekly",
      days: [1, 2, 3, 4, 5],
      time: "09:15",
    });
  });

  it("keeps the time it showed you when the host couldn't read it", async () => {
    vi.mocked(createBlob).mockResolvedValueOnce({
      blob: { ...chef(), schedules: [] },
      autoSchedules: { status: "failed", count: 0, error: "model unavailable" },
    });
    await draw();
    say("Every weekday at 08:00, tell me a fact about the sea");
    await press(/^Bring .* to life$/);
    expect(sent()).toMatchObject({ autoSchedule: true });
    expect(vi.mocked(addSchedule).mock.calls[0]?.[1]).toMatchObject({
      kind: "weekly",
      days: [1, 2, 3, 4, 5],
      time: "08:00",
      notify: true,
    });
    expect(onSaved.mock.calls[0]?.[0]).not.toHaveProperty("autoSchedules");
    cleanup();
    vi.mocked(addSchedule).mockClear();

    // The host read it: nothing is added twice.
    vi.mocked(createBlob).mockResolvedValueOnce({
      blob: chef(),
      autoSchedules: { status: "ok", count: 1 },
    });
    await draw();
    say("Every weekday at 08:00, tell me a fact about the sea");
    await press(/^Bring .* to life$/);
    expect(addSchedule).not.toHaveBeenCalled();
  });

  it("starts with a model the host has when its default isn't there", async () => {
    vi.mocked(listModels).mockResolvedValue({ ...NEW_HOST, defaultBlobModel: "gone" });
    await draw();
    say("Read the news");
    await press(/^Bring .* to life$/);
    expect(sent()).toMatchObject({ model: NEW_HOST.models[0]?.id });
    cleanup();

    await draw({ ...chef(), model: null });
    expect(screen.getByRole("button", { name: /^Thinks with/ }).textContent).toContain(
      "Not available",
    );
    // What isn't there isn't offered.
    await press(/^Thinks with/);
    expect(screen.queryByRole("button", { name: /^Kleio picks/ })).toBeNull();
  });

  it("never makes a second one when only its schedule failed", async () => {
    vi.mocked(addSchedule).mockRejectedValueOnce(new Error("no room"));
    await draw();
    say("Watch the price of the lamp");
    await press("Bring Haggler to life");
    expect(screen.getByRole("alert").textContent).toContain("is made, but its schedule");
    await press("Try again");
    expect(createBlob).toHaveBeenCalledOnce();
    expect(addSchedule).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("keeps a name you typed when the job changes", async () => {
    await draw();
    say("Read my email");
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Pat" } });
    say("Read the news");
    expect(screen.getByRole("button", { name: "Bring Pat to life" })).toBeTruthy();
  });

  it("offers a sign-in for an app the job names", async () => {
    await draw();
    say("Read my Gmail");
    await press(/^Can use/);
    expect(screen.getByRole("button", { name: "Sign in to Gmail" })).toBeTruthy();
    expect(screen.getByText(/Connections are shared by every specialist/)).toBeTruthy();
  });
});

describe("editing a specialist", () => {
  it("sends the new fields only to a host that offers them", async () => {
    await draw(chef());
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Cook" } });
    await press("Save");
    const old = vi.mocked(updateBlob).mock.calls[0]?.[1];
    expect(old).toMatchObject({ name: "Cook" });
    for (const key of ["thinking", "onlyWhenItMatters", "autoSchedule", "waiting"])
      expect(old).not.toHaveProperty(key);
    cleanup();

    vi.mocked(listModels).mockResolvedValue(NEW_HOST);
    await draw({ ...chef(), model: "sonnet", thinking: "low", onlyWhenItMatters: false });
    await press(/^Tells you/);
    await press("Only when it matters");
    await press("Save");
    expect(vi.mocked(updateBlob).mock.calls[1]?.[1]).toMatchObject({
      thinking: "low",
      onlyWhenItMatters: true,
    });
  });

  it("names where Back goes: the one being edited, or the list", async () => {
    await draw(chef());
    expect(screen.getByRole("button", { name: "Back to Chef" })).toBeTruthy();
    cleanup();
    await draw();
    expect(screen.getByRole("button", { name: "Back to Specialists" })).toBeTruthy();
  });

  it("asks before leaving with changes, and not without", async () => {
    await draw(chef());
    await press("Cancel");
    expect(onCancel).toHaveBeenCalledOnce();
    say("Something else");
    await press("Cancel");
    expect(onCancel).toHaveBeenCalledOnce();
    await press("Discard");
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("deletes only once you confirm", async () => {
    await draw(chef());
    await press("Delete");
    expect(deleteBlob).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole("button", { name: "Delete" });
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
    });
    expect(deleteBlob).toHaveBeenCalledWith("chef");
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

describe("what the form has always done", () => {
  const box = (name: RegExp): HTMLInputElement => screen.getByRole("textbox", { name });
  const save = (): HTMLButtonElement => screen.getByRole("button", { name: "Save" });
  const last = (): unknown => vi.mocked(updateBlob).mock.lastCall?.[1];

  it("starts from the job it was opened with", async () => {
    const job = "Every weekday at 6pm, teach me some Spanish";
    await draw(undefined, { startJob: job });
    expect(box(/^What should/).value).toBe(job);
    expect(screen.queryByRole("group", { name: "Example jobs" })).toBeNull();
    // Nothing is yours yet, so leaving asks nothing.
    await press("Cancel");
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("fills the job from an example", async () => {
    await draw();
    const [example] = within(screen.getByRole("group", { name: "Example jobs" })).getAllByRole(
      "button",
    );
    fireEvent.click(example as HTMLElement);
    expect(box(/^What should/).value).not.toBe("");
    expect(screen.queryByRole("group", { name: "Example jobs" })).toBeNull();
  });

  it("reads the timing again when the job changes, unless you switch that off", async () => {
    await draw(chef());
    say("Every Saturday at 10, plan the week’s dinners.");
    await press("Save");
    expect(last()).toMatchObject({ timezone: systemTimezone(), autoSchedule: true });
    cleanup();

    await draw(chef());
    say("Plan dinners when I ask.");
    await press(/^When/);
    fireEvent.click(screen.getByRole("checkbox", { name: /timing/i }));
    await press("Save");
    expect(last()).toMatchObject({ autoSchedule: false });
  });

  it("won't save without a name or a job, nor twice at once", async () => {
    await draw(chef());
    fireEvent.change(box(/^Name/), { target: { value: "  " } });
    expect(save().disabled).toBe(true);
    fireEvent.change(box(/^Name/), { target: { value: "Cook" } });
    expect(save().disabled).toBe(false);
    say("");
    expect(save().disabled).toBe(true);
    say("Cook");
    vi.mocked(updateBlob).mockReturnValueOnce(new Promise(() => undefined));
    await press("Save");
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("says what went wrong when the host refuses, and lets you try again", async () => {
    vi.mocked(updateBlob).mockRejectedValueOnce(new Error("That name is taken."));
    await draw(chef());
    fireEvent.change(box(/^Name/), { target: { value: "Scout" } });
    await press("Save");
    expect(screen.getByRole("alert").textContent).toBe("That name is taken.");
    expect(onSaved).not.toHaveBeenCalled();
    await press("Save");
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("saves the look and the model you pick", async () => {
    await draw(chef());
    await press(/^Looks/);
    fireEvent.click(screen.getByRole("radio", { name: "Star" }));
    fireEvent.click(screen.getByRole("radio", { name: "Wink" }));
    fireEvent.click(screen.getByRole("radio", { name: "Teal" }));
    await press(/^Thinks with/);
    await press(/^Qwen3 14B/);
    await press("Save");
    expect(last()).toMatchObject({ shape: "star", face: "wink", color: "teal", model: "qwen" });
  });

  it("shuffles to another look", async () => {
    await draw(chef());
    await press("Shuffle the look");
    await press("Save");
    const { shape, face, color } = chef();
    expect(last()).not.toMatchObject({ shape, face, color });
  });

  it("offers an older host only the six colours it knows, and sends it no shape or face", async () => {
    const old = ({ shape: _shape, face: _face, ...rest }: Blob): Blob => rest;
    await draw(old(chef()), { others: castRoster(7).slice(0, 3).map(old) });
    await press(/^Looks/);
    const colours = screen.getByRole("radiogroup", { name: /^Colour/ });
    expect(within(colours).getAllByRole("radio")).toHaveLength(6);
    fireEvent.change(box(/^Name/), { target: { value: "Cook" } });
    await press("Save");
    expect(last()).toEqual({ name: "Cook", color: "peach", job: chef().job, model: null });
  });

  it("still opens and saves when the host can't list its models", async () => {
    vi.mocked(listModels).mockRejectedValue(new Error("offline"));
    await draw(chef());
    fireEvent.change(box(/^Name/), { target: { value: "Cook" } });
    await press("Save");
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("keeps the schedules out of its own form, and asks before an edit to one is lost", async () => {
    await draw(chef());
    await press(/^When/);
    const label = screen.getByLabelText<HTMLInputElement>("Schedule name");
    expect(screen.getByRole("form", { name: "Edit Chef" }).contains(label)).toBe(false);
    fireEvent.change(label, { target: { value: "Thursday shop" } });
    await press("Cancel");
    const ask = screen.getByRole("dialog", { name: "Discard schedule changes?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(onCancel).not.toHaveBeenCalled();
    expect(label.value).toBe("Thursday shop");
    // Saving the specialist would leave it behind too.
    fireEvent.change(box(/^Name/), { target: { value: "Cook" } });
    await press("Save");
    expect(updateBlob).not.toHaveBeenCalled();
    await press("Discard");
    expect(last()).toMatchObject({ name: "Cook" });
  });
});
