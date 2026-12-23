// @vitest-environment jsdom
// What the form before this one was checked for, and JobForm.test.tsx doesn't cover.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { JOB_EXAMPLES } from "../../BlobForm";
import { systemTimezone } from "../../blobFormat";
import { CAST_MODELS, CAST_NOW, castRoster } from "../../castFixtures";
import {
  addSchedule,
  createBlob,
  listConnections,
  listModels,
  updateBlob,
  updateSchedule,
  type Blob,
  type BlobSaved,
  type ModelList,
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
  addSchedule: vi.fn(),
  updateSchedule: vi.fn(),
  listConnections: vi.fn(),
  getSetupStatus: vi.fn(async () => null),
}));

const chef = (): Blob => castRoster(7).find((b) => b.id === "chef") as Blob;
const onSaved = vi.fn();
const onCancel = vi.fn();

async function draw(blob?: Blob): Promise<void> {
  render(
    <JobForm
      {...(blob ? { blob } : {})}
      others={castRoster(7).filter((b) => b.id !== blob?.id)}
      onSaved={onSaved}
      onCancel={onCancel}
      onChanged={async () => undefined}
      now={CAST_NOW}
    />,
  );
  await act(async () => {});
}
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole("button", { name });
const press = async (name: string | RegExp): Promise<void> => {
  await act(async () => {
    fireEvent.click(button(name));
  });
};
const type = (el: HTMLElement, value: string): void => {
  fireEvent.change(el, { target: { value } });
};
const jobBox = (): HTMLTextAreaElement =>
  screen.getByRole("textbox", { name: /^What (should|does)/ });
const nameBox = (): HTMLInputElement => screen.getByRole("textbox", { name: /^Name/ });
const chosen = (group: string): string | null =>
  within(screen.getByRole("radiogroup", { name: new RegExp(`^${group}`) }))
    .getByRole("radio", { checked: true })
    .getAttribute("aria-label");
const updated = (): unknown => vi.mocked(updateBlob).mock.lastCall?.[1];
const created = (): Parameters<typeof createBlob>[0] | undefined =>
  vi.mocked(createBlob).mock.lastCall?.[0];
const looks = (): string[] => castRoster(7).map((b) => `${b.shape},${b.face},${b.color}`);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(listModels).mockResolvedValue(CAST_MODELS);
  vi.mocked(listConnections).mockResolvedValue({ configured: true, connections: [] });
  vi.mocked(createBlob).mockImplementation(async () => ({ blob: { ...chef(), schedules: [] } }));
  vi.mocked(updateBlob).mockImplementation(async () => ({ blob: chef() }));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("editing a specialist", () => {
  it("opens as the host holds it, and sends a trimmed name with everything else as it was", async () => {
    await draw(chef());
    expect(screen.getByRole("heading", { name: "Edit Chef" })).toBeTruthy();
    expect([nameBox().value, jobBox().value]).toEqual(["Chef", chef().job]);
    expect(nameBox().required && jobBox().required).toBe(true);
    // Only a new one is offered example jobs.
    expect(screen.queryByRole("group", { name: "Example jobs" })).toBeNull();
    await press(/^Looks/);
    expect([chosen("Shape"), chosen("Face"), chosen("Colour")]).toEqual([
      "Mochi",
      "Happy",
      "Peach",
    ]);
    type(nameBox(), "  Sous chef ");
    // Enter in the name saves too.
    await act(async () => {
      fireEvent.submit(screen.getByRole("form", { name: "Edit Chef" }));
    });
    expect(updated()).toEqual({
      name: "Sous chef",
      ...{ shape: "mochi", face: "happy", color: "peach" },
      job: chef().job,
      model: null,
    });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("counts the job's length once it is long enough to matter", async () => {
    await draw(chef());
    type(jobBox(), "x".repeat(5999));
    expect(screen.queryByText(/ \/ 8,000$/)).toBeNull();
    type(jobBox(), "x".repeat(6000));
    expect(screen.getByText("6,000 / 8,000")).toBeTruthy();
    expect([jobBox().maxLength, nameBox().maxLength]).toEqual([8000, 40]);
  });

  it("moves through a row of looks with the arrow keys", async () => {
    await draw(chef());
    await press(/^Looks/);
    fireEvent.keyDown(screen.getByRole("radio", { name: "Mochi" }), { key: "ArrowRight" });
    expect(chosen("Shape")).toBe("Drop");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Drop" }));
    fireEvent.keyDown(screen.getByRole("radio", { name: "Sky" }), { key: "ArrowLeft" });
    expect(chosen("Colour")).toBe("Slate");
    await press("Save");
    expect(updated()).toMatchObject({ shape: "drop", face: "happy", color: "slate" });
  });

  it("asks before Back loses a schedule edit, and leaves without saving either", async () => {
    await draw(chef());
    await press(/^When/);
    type(screen.getByLabelText("Schedule name"), "Thursday shop");
    await press(/^Back/);
    expect(screen.getByRole("dialog", { name: "Discard schedule changes?" })).toBeTruthy();
    expect(onCancel).not.toHaveBeenCalled();
    await press("Discard");
    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(updateBlob).not.toHaveBeenCalled();
    expect(updateSchedule).not.toHaveBeenCalled();
  });

  it("doesn't ask once the schedule edit is put back", async () => {
    await draw(chef());
    await press(/^When/);
    type(screen.getByLabelText("Schedule name"), "Thursday shop");
    await press("Cancel schedule changes");
    await press("Cancel");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("has nothing among the schedules that would save the specialist", async () => {
    await draw(chef());
    await press(/^When/);
    const week = screen.getByRole("region", { name: /schedules, times in/ });
    const inside = within(week).getAllByRole<HTMLButtonElement>("button");
    expect(inside.length).toBeGreaterThan(0);
    for (const b of inside) expect(b.type, b.textContent ?? "").toBe("button");
    expect(button("Save").form).toBe(screen.getByRole("form", { name: "Edit Chef" }));
  });

  it("offers the models once they load, and says where each runs", async () => {
    let land: (v: ModelList) => void = () => undefined;
    vi.mocked(listModels).mockImplementation(() => new Promise((ok) => (land = ok)));
    await draw(chef());
    await press(/^Thinks with/);
    expect(button(/^Thinks with/).textContent).toContain("Loading models…");
    expect(screen.queryByRole("group", { name: "Model" })).toBeNull();
    await act(async () => land(CAST_MODELS));
    const rows = within(screen.getByRole("group", { name: "Model" })).getAllByRole("button");
    expect(rows.map((r) => [...r.querySelectorAll("span")].map((s) => s.textContent))).toEqual([
      ["Kleio picks", "now Claude Sonnet 4.5"],
      ["Qwen3 14B", "private, runs on your host"],
      ["Llama 3.3 70B (Tinfoil)", "private, in Tinfoil’s sealed cloud"],
      ["Claude Sonnet 4.5", "cloud"],
      ["Claude Haiku 4.5", "cloud"],
    ]);
  });
});

describe("making a specialist", () => {
  it("starts empty, ready for the job, and can't be made yet", async () => {
    await draw();
    expect(screen.getByRole("form", { name: "New specialist" })).toBeTruthy();
    expect(jobBox().value).toBe("");
    expect(document.activeElement).toBe(jobBox());
    expect(button("Bring it to life").disabled).toBe(true);
    const examples = within(screen.getByRole("group", { name: "Example jobs" }));
    expect(examples.getAllByRole("button").map((b) => b.textContent)).toEqual(
      JOB_EXAMPLES.map((x) => x.job),
    );
  });

  it("makes one from an example on this Mac's clock, unlike the others, and only once", async () => {
    const job = JOB_EXAMPLES[1]?.job ?? "";
    let land: (v: BlobSaved) => void = () => undefined;
    vi.mocked(createBlob).mockImplementation(() => new Promise((ok) => (land = ok)));
    await draw();
    await press(job);
    type(nameBox(), "Pat");
    await press("Bring Pat to life");
    expect(button("Saving…").disabled).toBe(true);
    expect(created()).toMatchObject({
      name: "Pat",
      job,
      timezone: systemTimezone(),
      autoSchedule: true,
    });
    const { shape, face, color } = created() ?? {};
    expect(looks()).not.toContain(`${shape},${face},${color}`);
    await act(async () => land({ blob: chef(), autoSchedules: { status: "ok", count: 1 } }));
    expect(createBlob).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledOnce();
    expect(updateBlob).not.toHaveBeenCalled();
  });

  it("makes one with a chosen model that runs only when you ask, whatever its words say", async () => {
    await draw();
    type(jobBox(), "Every weekday at 8am, read the news");
    await press(/^When/);
    expect(screen.getByText(new RegExp(`^Times are in ${systemTimezone()}`))).toBeTruthy();
    await press("Only when you ask");
    await press(/^Thinks with/);
    await press(/^Claude Haiku 4\.5/);
    await press(/^Bring .* to life$/);
    expect(created()).toMatchObject({ model: "haiku", autoSchedule: false });
    expect(addSchedule).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledOnce();
  });
});
