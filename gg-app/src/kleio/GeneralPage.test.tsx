// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AppSettings, PermissionsStatus } from "../agent";

import { rememberThisMacHost } from "./host-name";
const remote = vi.hoisted(() => ({ host: "" }));
vi.mock("./useKleioRemote", () => ({
  useKleioRemote: () => ({
    status: { active: remote.host ? { host: remote.host, deviceId: "self", admin: false } : null },
  }),
}));
vi.mock("./kleioApi", () => ({
  notificationSettings: vi.fn(async () => ({ quoteText: false })),
  getHostInfo: vi.fn(async () => ({ kind: { laptop: false } })),
}));
vi.mock("../agent", () => ({
  readSettings: vi.fn(),
  saveSettings: vi.fn(),
  getPermissionsStatus: vi.fn(),
  openPermissionsSettings: vi.fn(async () => undefined),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("../toast", () => ({ toast: vi.fn() }));
vi.mock("../sounds", () => ({
  isSoundEnabled: () => true,
  setSoundEnabled: vi.fn(),
  playSound: vi.fn(),
}));

import { open } from "@tauri-apps/plugin-dialog";
import {
  getPermissionsStatus,
  readSettings,
  openPermissionsSettings,
  saveSettings,
} from "../agent";
import { SettingsHeaderProvider } from "../settings-header";
import { playSound, setSoundEnabled } from "../sounds";
import { toast } from "../toast";
import { GeneralPage } from "./GeneralPage";
import { markWelcomed, welcomeOwed, WELCOMES_KEY } from "./welcomeSeen";

const FOLDER = "/Users/you/gg-projects";
const GRANTED: PermissionsStatus = { applicable: true, granted: true };
const NOT_GRANTED: PermissionsStatus = { applicable: true, granted: false };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  remote.host = "";
  rememberThisMacHost(null);
  vi.clearAllMocks();
  vi.useRealTimers();
});

// The clock is fake, so no test waits on a real timer inside an act.
const flush = (): Promise<void> => act(async () => {});

async function renderPage(
  opts: { settings?: AppSettings | null; permissions?: PermissionsStatus } = {},
) {
  vi.mocked(readSettings).mockResolvedValue(
    opts.settings === null
      ? { ok: false, reconnecting: false, error: "offline" }
      : { ok: true, settings: opts.settings ?? { projectsRoot: FOLDER, configured: true } },
  );
  vi.mocked(getPermissionsStatus).mockResolvedValue(opts.permissions ?? GRANTED);
  vi.mocked(saveSettings).mockResolvedValue(undefined);
  const onSaved = vi.fn();
  const view = render(<GeneralPage onSaved={onSaved} />);
  await flush();
  return { onSaved, ...view };
}

const field = (): HTMLInputElement => screen.getByRole("textbox", { name: "Project folder" });
const saveButton = (): HTMLButtonElement => screen.getByRole("button", { name: /^Sav/ });
const grantButton = (): HTMLButtonElement =>
  screen.getByRole("button", { name: "Allow… Full Disk Access" });
const type = (value: string): void => {
  fireEvent.change(field(), { target: { value } });
};
const filled = (): (string | null)[] =>
  screen
    .getAllByRole("button")
    .filter((b) => b.classList.contains("rf-go"))
    .map((b) => b.textContent);
const openLessUsed = (): void => {
  fireEvent.click(screen.getByRole("button", { name: "Less used", expanded: false }));
};
const comeBack = async (): Promise<void> => {
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await flush();
};

describe("GeneralPage: the project folder", () => {
  it("reads the saved folder into a field named Project folder", async () => {
    await renderPage();

    expect(readSettings).toHaveBeenCalledOnce();
    expect(field().value).toBe(FOLDER);
    expect(field().placeholder).toBe("/Users/you/gg-projects");
    expect(field().getAttribute("spellcheck")).toBe("false");
    expect(screen.getByRole("heading", { name: "Project folder" })).toBeTruthy();
    expect(screen.getByText("New projects are created on this Mac.")).toBeTruthy();
  });

  it("shows read and reconnect failures instead of an editable empty path, and retries", async () => {
    await renderPage({ settings: null });
    expect(screen.getByRole("alert").textContent).toContain("offline");
    expect(screen.queryByRole("textbox")).toBeNull();
    vi.mocked(readSettings)
      .mockResolvedValueOnce({ ok: false, reconnecting: true, error: "session lost" })
      .mockResolvedValueOnce({ ok: true, settings: { projectsRoot: FOLDER, configured: true } });
    fireEvent.click(screen.getByText("Try again"));
    expect(screen.getByText("Checking the project folder…").getAttribute("role")).toBe("status");
    await flush();
    expect(screen.getByRole("alert").textContent).toContain("Reconnecting");
    fireEvent.click(screen.getByText("Try again"));
    await flush();
    expect(field().value).toBe(FOLDER);
    expect(saveSettings).not.toHaveBeenCalled();
  });
  it("shows the host's notification setting read-only on a paired non-admin device", async () => {
    remote.host = "mini.example";
    await renderPage();
    const quote = screen.getByRole<HTMLInputElement>("checkbox", { name: "Quote what was said" });
    expect(quote.checked).toBe(false);
    expect(quote.disabled).toBe(true);
    expect(screen.getByText("Only an admin device can change this.")).toBeTruthy();
  });

  it("never opens a local picker for another Mac", async () => {
    remote.host = "mini.example";
    await renderPage();
    expect(screen.getByText(/New projects are created on mini\./)).toBeTruthy();
    expect(screen.queryByText("Browse…")).toBeNull();
    type("/work");
    fireEvent.click(saveButton());
    await flush();
    expect(saveSettings).toHaveBeenCalledWith("/work");
  });
  it("allows Browse for this Mac's own paired host, keeping the draft on picker failure", async () => {
    remote.host = "local";
    rememberThisMacHost(remote.host);
    await renderPage();
    type("/draft");
    vi.mocked(open).mockRejectedValueOnce(new Error("unavailable"));
    fireEvent.click(screen.getByText("Browse…"));
    await flush();
    expect(field().value).toBe("/draft");
    expect(screen.getByRole("alert").textContent).toContain("unavailable");
  });

  it("keeps Save off until the folder changes, saves it trimmed, and goes off again", async () => {
    const { onSaved } = await renderPage();
    expect(saveButton().disabled).toBe(true);
    expect(saveButton().classList.contains("rf-go")).toBe(false);

    type("  /Users/you/Code  ");
    expect(saveButton().disabled).toBe(false);
    expect(saveButton().classList.contains("rf-go")).toBe(true);

    saveButton().focus();
    fireEvent.click(saveButton());
    await flush();

    expect(saveSettings).toHaveBeenCalledOnce();
    expect(saveSettings).toHaveBeenCalledWith("/Users/you/Code");
    expect(onSaved).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledWith("/Users/you/Code");
    expect(saveButton().disabled).toBe(true);
    expect(saveButton().textContent).toBe("Save");
    // The field shows the folder as it was saved.
    expect(field().value).toBe("/Users/you/Code");
    // Save is off, so focus went back to the field rather than nowhere.
    expect(document.activeElement).toBe(field());
    // The screen says "saved"; the page raises no toast of its own.
    expect(toast).not.toHaveBeenCalled();
  });

  it("goes live again when the saved folder is edited, and off when it is put back", async () => {
    await renderPage();

    type("/Users/you/Code");
    expect(saveButton().disabled).toBe(false);
    type(` ${FOLDER} `);
    expect(saveButton().disabled).toBe(true);
    expect(saveButton().title).toBe("No changes to save");
  });

  it("saves with Enter in the field", async () => {
    const { onSaved } = await renderPage();
    type("/Users/you/Code");

    const form = field().closest("form");
    expect(form).not.toBeNull();
    if (form) fireEvent.submit(form);
    await flush();

    expect(saveSettings).toHaveBeenCalledWith("/Users/you/Code");
    expect(onSaved).toHaveBeenCalledWith("/Users/you/Code");
    expect(saveButton().disabled).toBe(true);
  });

  it("says Saving…, keeps focus and ignores a second press while it saves", async () => {
    let finish: () => void = () => {};
    await renderPage();
    vi.mocked(saveSettings).mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    type("/Users/you/Code");
    saveButton().focus();
    fireEvent.click(saveButton());
    await flush();

    expect(saveButton().textContent).toBe("Saving…");
    expect(saveButton().getAttribute("aria-disabled")).toBe("true");
    expect(saveButton().disabled).toBe(false);
    expect(document.activeElement).toBe(saveButton());
    expect(filled()).toEqual([]);

    fireEvent.click(saveButton());
    await flush();
    expect(saveSettings).toHaveBeenCalledOnce();

    finish();
    await flush();
    expect(saveButton().textContent).toBe("Save");
    expect(saveButton().hasAttribute("aria-disabled")).toBe(false);
    expect(saveButton().disabled).toBe(true);
  });

  it("lets the default folder be saved as it stands while none has been saved", async () => {
    // Home keeps Code shut until a folder is saved, and sends people here.
    const { onSaved } = await renderPage({ settings: { projectsRoot: FOLDER, configured: false } });
    expect(field().value).toBe(FOLDER);
    expect(saveButton().disabled).toBe(false);
    expect(filled()).toEqual(["Save"]);

    fireEvent.click(saveButton());
    await flush();

    expect(saveSettings).toHaveBeenCalledWith(FOLDER);
    expect(onSaved).toHaveBeenCalledWith(FOLDER);
    expect(saveButton().disabled).toBe(true);
    expect(filled()).toEqual([]);
  });

  it("never saves an empty folder", async () => {
    await renderPage({ settings: { projectsRoot: FOLDER, configured: false } });

    type("   ");
    expect(saveButton().disabled).toBe(true);
    expect(saveButton().hasAttribute("title")).toBe(false);
    const form = field().closest("form");
    if (form) fireEvent.submit(form);
    await flush();

    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("says why a save failed and keeps the change unsaved", async () => {
    const { onSaved } = await renderPage();
    vi.mocked(saveSettings).mockRejectedValue(new Error("the disk is full"));
    type("  /Users/you/Code ");

    fireEvent.click(saveButton());
    await flush();

    expect(screen.getByRole("alert").textContent).toContain("the disk is full");
    expect(toast).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith("Couldn't save: the disk is full", "error");
    expect(onSaved).not.toHaveBeenCalled();
    // Left exactly as typed.
    expect(field().value).toBe("  /Users/you/Code ");
    expect(saveButton().disabled).toBe(false);
    expect(saveButton().textContent).toBe("Save");
    expect(filled()).toEqual(["Save"]);
  });

  it("fills the field from Browse and makes Save live", async () => {
    await renderPage();
    vi.mocked(open).mockResolvedValue("/Users/you/Documents/Work");

    fireEvent.click(screen.getByRole("button", { name: "Browse…" }));
    await flush();

    expect(open).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: "Projects folder",
    });
    expect(field().value).toBe("/Users/you/Documents/Work");
    expect(saveButton().disabled).toBe(false);
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("offers no Browse on the iPhone, whose own picker can't see the host's folders", async () => {
    document.documentElement.classList.add("platform-ios");
    try {
      await renderPage();
      expect(screen.queryByRole("button", { name: "Browse…" })).toBeNull();
      // The folder can still be typed and saved.
      type("/Users/you/Code");
      expect(saveButton().disabled).toBe(false);
    } finally {
      document.documentElement.classList.remove("platform-ios");
    }
  });

  it("changes nothing when Browse is cancelled", async () => {
    await renderPage();
    vi.mocked(open).mockResolvedValue(null);

    fireEvent.click(screen.getByRole("button", { name: "Browse…" }));
    await flush();

    expect(field().value).toBe(FOLDER);
    expect(saveButton().disabled).toBe(true);
  });
});

describe("GeneralPage: permissions", () => {
  it("has no Permissions section where there is nothing to grant", async () => {
    await renderPage({ permissions: { applicable: false, granted: false } });

    openLessUsed();
    expect(screen.queryByText("Full Disk Access")).toBeNull();
    expect(screen.queryByRole("button", { name: "Allow… Full Disk Access" })).toBeNull();
    expect(screen.queryByText("Full Disk Access is granted.")).toBeNull();
    expect(screen.getByText("Section introductions")).toBeTruthy();
  });

  it("offers Grant with what happens next, and no badge, while access is missing", async () => {
    await renderPage({ permissions: NOT_GRANTED });

    // Less used opens by itself while access is missing.
    expect(screen.getByRole("button", { name: "Less used" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(screen.getByText("Full Disk Access")).toBeTruthy();
    expect(screen.getByText(/Lets Kleio read protected files on this Mac/)).toBeTruthy();
    expect(
      screen.getByText("System Settings opens: switch Kleio on there, then come back."),
    ).toBeTruthy();
    expect(screen.queryByText("Not granted")).toBeNull();
    expect(document.querySelector(".badge")).toBeNull();
    expect(screen.queryByText("Full Disk Access is granted.")).toBeNull();

    fireEvent.click(grantButton());
    expect(openPermissionsSettings).toHaveBeenCalledOnce();
  });

  it("says access is granted as a status, with no button", async () => {
    await renderPage({ permissions: GRANTED });
    expect(screen.queryByText("Full Disk Access is granted.")).toBeNull();
    openLessUsed();

    const status = screen.getByText("Full Disk Access is granted.");
    expect(status.getAttribute("role")).toBe("status");
    expect(screen.queryByRole("button", { name: /Allow|Grant/i })).toBeNull();
    expect(screen.queryByText("Granted")).toBeNull();
    expect(document.querySelector(".badge")).toBeNull();
  });

  it("reads the permission again when the window regains focus, and moves focus to the status", async () => {
    await renderPage({ permissions: NOT_GRANTED });
    expect(getPermissionsStatus).toHaveBeenCalledOnce();
    grantButton().focus();
    fireEvent.click(grantButton());
    // Opening System Settings changes nothing here by itself.
    await flush();
    expect(screen.queryByText("Full Disk Access is granted.")).toBeNull();

    vi.mocked(getPermissionsStatus).mockResolvedValue(GRANTED);
    await comeBack();

    expect(getPermissionsStatus).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Allow… Full Disk Access" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByText("Full Disk Access is granted."));
  });

  it("leaves focus where it is when Grant didn't have it", async () => {
    await renderPage({ permissions: NOT_GRANTED });
    field().focus();

    vi.mocked(getPermissionsStatus).mockResolvedValue(GRANTED);
    await comeBack();

    expect(screen.getByText("Full Disk Access is granted.")).toBeTruthy();
    expect(document.activeElement).toBe(field());
  });

  it("stops reading the permission once the page has closed", async () => {
    const { unmount } = await renderPage({ permissions: NOT_GRANTED });
    unmount();

    await comeBack();

    expect(getPermissionsStatus).toHaveBeenCalledOnce();
  });
});

describe("GeneralPage: one filled button, Effects and the header", () => {
  it.each([
    ["granted, nothing to save", GRANTED, false, []],
    ["granted, a changed folder", GRANTED, true, ["Save"]],
    ["not granted, nothing to save", NOT_GRANTED, false, ["Allow…"]],
    ["not granted, a changed folder", NOT_GRANTED, true, ["Save"]],
  ])("fills one button at most: %s", async (_name, permissions, edited, want) => {
    await renderPage({ permissions });
    if (edited) type("/Users/you/Code");

    expect(filled()).toEqual(want);
  });

  it("hands the fill back to Grant once the folder is saved", async () => {
    await renderPage({ permissions: NOT_GRANTED });
    type("/Users/you/Code");
    expect(filled()).toEqual(["Save"]);

    fireEvent.click(saveButton());
    await flush();

    expect(filled()).toEqual(["Allow…"]);
  });

  it("switches sounds and the moving background, and has no Power switch", async () => {
    await renderPage();

    const sounds = screen.getByRole("switch", { name: "Sounds" });
    const background = screen.getByRole("switch", { name: "Moving background on Home" });
    expect(screen.getAllByRole("switch")).toEqual([sounds, background]);
    expect(sounds.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sounds);
    expect(setSoundEnabled).toHaveBeenLastCalledWith(false);
    expect(sounds.getAttribute("aria-checked")).toBe("false");
    expect(playSound).not.toHaveBeenCalled();
    fireEvent.click(sounds);
    expect(setSoundEnabled).toHaveBeenLastCalledWith(true);
    expect(playSound).toHaveBeenCalledExactlyOnceWith("click");

    expect(background.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(background);
    expect(background.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(background);
    expect(background.getAttribute("aria-checked")).toBe("true");

    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(/power|awake/i)).toBeNull();
  });

  it("lets every section introduce itself again", async () => {
    markWelcomed("chat");
    await renderPage();
    openLessUsed();
    fireEvent.click(screen.getByRole("button", { name: /^Show again/ }));
    expect(welcomeOwed("chat", true)).toBe(true);
    expect(toast).toHaveBeenCalledWith(
      "Each section will introduce itself the next time you open it.",
    );
    localStorage.removeItem(WELCOMES_KEY);
  });

  it("orders the page: the folder, the switches, then what is less used", async () => {
    await renderPage({ permissions: NOT_GRANTED });

    expect(
      [...screen.getAllByRole("button"), ...screen.getAllByRole("switch")]
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
        .map((b) => b.textContent || b.getAttribute("aria-label")),
    ).toEqual([
      "Browse…",
      "Save",
      "Sounds",
      "Moving background on Home",
      "Less used",
      "Show again",
      "Allow…",
    ]);
  });

  it("puts nothing in the screen's header", async () => {
    const status = document.createElement("span");
    const actions = document.createElement("span");
    document.body.append(status, actions);
    vi.mocked(readSettings).mockResolvedValue({
      ok: true,
      settings: { projectsRoot: FOLDER, configured: true },
    });
    vi.mocked(getPermissionsStatus).mockResolvedValue(NOT_GRANTED);
    render(
      <SettingsHeaderProvider slots={{ status, actions }}>
        <GeneralPage />
      </SettingsHeaderProvider>,
    );
    await flush();
    type("/Users/you/Code");

    expect(status.childNodes).toHaveLength(0);
    expect(actions.childNodes).toHaveLength(0);
    // Save is on the page, in the field's own row.
    expect(saveButton().closest("form")).toBe(field().closest("form"));
    status.remove();
    actions.remove();
  });
});
