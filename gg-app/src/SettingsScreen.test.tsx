// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

// Each page is exercised by its own tests; here they are stand-ins, so this
// file covers only the screen: the header, the tabs, and Back.
// The General page saves when pressed.
vi.mock("./kleio/GeneralPage", () => ({
  GeneralPage: ({ onSaved }: { onSaved?: (root: string) => void }) => (
    <button type="button" onClick={() => onSaved?.("/Users/you/Code")}>
      general page
    </button>
  ),
}));
vi.mock("./kleio/ToolsPage", () => ({ ToolsPage: () => <p>tools page</p> }));
// The Steroids page shows the status the screen holds, and reports a fault when pressed.
vi.mock("./kleio/SteroidsPage", () => ({
  SteroidsPage: ({
    status,
    onStatus,
  }: {
    status: { connected: boolean } | null;
    onStatus: (s: { installed: boolean; connected: boolean; error?: string }) => void;
  }) => (
    <button
      type="button"
      onClick={() => onStatus({ installed: true, connected: false, error: "database is locked" })}
    >
      {`steroids page (${status ? (status.connected ? "connected" : "not connected") : "unknown"})`}
    </button>
  ),
}));
vi.mock("./kleio/LazyConnectionPage", async () => {
  const { SettingsHeaderAction, SettingsHeaderStatus } = await import("./settings-header");
  return {
    ConnectionPage: () => (
      <>
        <SettingsHeaderStatus>
          <span>Connected</span>
        </SettingsHeaderStatus>
        <SettingsHeaderAction>
          <button type="button">Check again</button>
        </SettingsHeaderAction>
        <p>connection page</p>
      </>
    ),
  };
});
vi.mock("./kleio/LazyAppsPage", () => ({ AppsPage: () => <p>apps page</p> }));
vi.mock("./kleio/OverviewPage", () => ({
  OverviewPage: ({ onOpenTab }: { onOpenTab: (tab: string) => void }) => (
    <button type="button" onClick={() => onOpenTab("connection")}>
      overview page
    </button>
  ),
}));
vi.mock("./kleio/KleioPage", () => ({
  KleioPage: ({ onIntroduce }: { onIntroduce: () => Promise<void> }) => (
    <button type="button" onClick={() => void onIntroduce()}>
      introduce yourself
    </button>
  ),
}));
vi.mock("./kleio/AboutPage", () => ({ AboutPage: () => <p>about page</p> }));
const providersPageProps = vi.hoisted(() => vi.fn());
vi.mock("./kleio/ProvidersPage", async () => {
  const { SettingsHeaderStatus } = await import("./settings-header");
  return {
    ProvidersPage: (props: { openProvider?: string; onProviderOpened?: () => void }) => {
      providersPageProps(props.openProvider);
      return (
        <>
          <SettingsHeaderStatus>
            <span>3 connected</span>
          </SettingsHeaderStatus>
          <p>providers page</p>
          {props.onProviderOpened && (
            <button onClick={props.onProviderOpened}>window opened</button>
          )}
        </>
      );
    },
  };
});
vi.mock("./agent", () => ({
  waitForReady: () => Promise.resolve(),
  getSteroidsStatus: vi.fn(),
  onSteroidsChange: () => () => {},
}));
vi.mock("./toast", () => ({ toast: vi.fn() }));

import { getSteroidsStatus, type SteroidsStatus } from "./agent";
import { SettingsScreen } from "./SettingsScreen";
import { toast } from "./toast";

beforeEach(() => {
  vi.mocked(getSteroidsStatus).mockResolvedValue({ installed: true, connected: true });
});
afterEach(() => {
  cleanup();
  vi.mocked(toast).mockClear();
  document.documentElement.classList.remove("platform-ios");
});

async function renderScreen(props: Partial<Parameters<typeof SettingsScreen>[0]> = {}) {
  const onClose = vi.fn();
  render(<SettingsScreen onClose={onClose} onIntroduce={vi.fn(async () => {})} {...props} />);
  // Let the status loads settle.
  await act(async () => {
    await Promise.resolve();
  });
  return { onClose };
}

function heading(): string | null {
  return screen.getByRole("heading", { level: 1 }).textContent;
}

describe("SettingsScreen", () => {
  it("titles the header after the open tab and follows the places", async () => {
    await renderScreen();

    expect(heading()).toBe("General");
    expect(screen.getByText("general page")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));

    expect(heading()).toBe("Tools");
    expect(screen.getByText("tools page")).toBeTruthy();
    expect(screen.queryByText("general page")).toBeNull();
  });

  it("puts Overview first, still opens on General, and lets Overview switch tabs", async () => {
    await renderScreen();
    expect(screen.getAllByRole("tab")[0]?.getAttribute("aria-label")).toBe("Overview");
    expect(heading()).toBe("General");

    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect(heading()).toBe("Overview");
    fireEvent.click(screen.getByRole("button", { name: "overview page" }));
    expect(heading()).toBe("Devices");
    expect(screen.getByText("connection page")).toBeTruthy();
  });

  it("hands Kleio's Introduce yourself to the app", async () => {
    const onIntroduce = vi.fn(async () => {});
    await renderScreen({ initialTab: "kleio", onIntroduce });
    expect(heading()).toBe("Kleio");

    fireEvent.click(screen.getByRole("button", { name: "introduce yourself" }));

    expect(onIntroduce).toHaveBeenCalledOnce();
  });

  it("opens on the requested tab", async () => {
    await renderScreen({ initialTab: "steroids" });

    expect(heading()).toBe("Steroids");
    expect(screen.getByRole("tab", { name: "Steroids" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByText("steroids page (connected)")).toBeTruthy();
  });

  it("has AI Providers open the asked-for provider's window once, not on every visit", async () => {
    await renderScreen({ initialTab: "providers", openProvider: "glm" });
    expect(providersPageProps).toHaveBeenLastCalledWith("glm");

    // The page says it opened the window; from then on it is asked for nothing.
    fireEvent.click(screen.getByRole("button", { name: "window opened" }));
    expect(providersPageProps).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    fireEvent.click(screen.getByRole("tab", { name: "AI providers" }));
    expect(screen.getByText("providers page")).toBeTruthy();
    expect(providersPageProps).toHaveBeenLastCalledWith(undefined);
  });

  it("shows a page's status in the header only while that page is open", async () => {
    await renderScreen();
    expect(screen.queryByText("3 connected")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "AI providers" }));
    expect(screen.getByText("3 connected")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    expect(screen.queryByText("3 connected")).toBeNull();
  });

  it("has Devices in place of the Telegram Remote page", async () => {
    await renderScreen({ initialTab: "connection" });

    expect(heading()).toBe("Devices");
    expect(screen.getByText("connection page")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Remote" })).toBeNull();
    const header = document.querySelector(".picker-head");
    expect(header?.textContent).toContain("Connected");
    const check = screen.getByRole("button", { name: "Check again" });
    // In the header bar's right-aligned action group, not the page body.
    expect(check.closest(".settings-head-actions")).not.toBeNull();
  });

  it("has Apps (moved from the home screen) and About", async () => {
    await renderScreen();

    const labels = screen.getAllByRole("tab").map((t) => t.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Overview",
      "Kleio",
      "General",
      "AI providers",
      "Devices",
      "Apps",
      "Tools",
      "Steroids",
      "About",
    ]);

    fireEvent.click(screen.getByRole("tab", { name: "Apps" }));
    expect(heading()).toBe("Apps");
    expect(screen.getByText("apps page")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "About" }));
    expect(heading()).toBe("About");
    expect(screen.getByText("about page")).toBeTruthy();
  });

  it("clears a page's header buttons when another tab opens", async () => {
    await renderScreen({ initialTab: "connection" });
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));

    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  it("shows every place's name, in three groups", async () => {
    await renderScreen();

    const groups = [...document.querySelectorAll(".rf-set-group")].map((group) => [
      group.querySelector("p")?.textContent,
      ...within(group as HTMLElement)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ]);
    expect(groups).toEqual([
      ["You and Kleio", "Overview", "Kleio", "General"],
      ["Connected", "AI providers", "Devices", "Apps", "Tools"],
      ["Kleio itself", "Steroids", "About"],
    ]);
    const devices = screen.getByRole("tab", { name: "Devices", description: "Connected" });
    expect(devices.id).toBe("settings-tab-connection");
  });

  it("moves between the places with the arrow keys, Home and End", async () => {
    await renderScreen();
    const press = (key: string): void => {
      fireEvent.keyDown(screen.getByRole("tab", { selected: true }), { key });
    };
    const at = (): [string | null, string | undefined] => [heading(), document.activeElement?.id];

    press("ArrowDown");
    expect(at()).toEqual(["AI providers", "settings-tab-providers"]);
    press("ArrowUp");
    expect(at()).toEqual(["General", "settings-tab-general"]);
    press("End");
    expect(at()).toEqual(["About", "settings-tab-about"]);
    press("ArrowDown");
    expect(at()).toEqual(["Overview", "settings-tab-setup"]);
    press("ArrowUp");
    expect(at()).toEqual(["About", "settings-tab-about"]);
    press("Home");
    expect(at()).toEqual(["Overview", "settings-tab-setup"]);
    // One stop for the Tab key: the open place.
    expect(screen.getAllByRole("tab").filter((t) => t.tabIndex === 0)).toHaveLength(1);
  });

  it("gives the tabs no tooltips on the phone, which has no hover", async () => {
    document.documentElement.classList.add("platform-ios");
    await renderScreen();

    for (const tab of screen.getAllByRole("tab")) expect(tab.hasAttribute("title")).toBe(false);
  });

  it("goes back with the Back button", async () => {
    const { onClose } = await renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Back to Home" }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens on the list of places on the iPhone, and comes back to it from a page", async () => {
    document.documentElement.classList.add("platform-ios");
    const { onClose } = await renderScreen();

    expect(heading()).toBe("Settings");
    expect(screen.getAllByRole("tab")).toHaveLength(9);
    expect(screen.queryByRole("tab", { selected: true })).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Devices" }));
    expect(heading()).toBe("Devices");
    expect(screen.getByRole("tabpanel").textContent).toContain("connection page");
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));

    fireEvent.click(screen.getByRole("button", { name: "Back to Settings" }));
    expect(heading()).toBe("Settings");
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.queryByText("Connected", { selector: "span" })).toBeNull();
    expect(document.activeElement?.id).toBe("settings-tab-connection");
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Back to Home" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens an asked-for page directly on the iPhone, over the list", async () => {
    document.documentElement.classList.add("platform-ios");
    const { onClose } = await renderScreen({ initialTab: "providers" });

    expect(heading()).toBe("AI providers");
    expect(screen.getByText("providers page")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Back to Settings" }));
    expect(screen.getAllByRole("tab")).toHaveLength(9);
    expect(onClose).not.toHaveBeenCalled();
  });
});

// kleio/settingsLayout.tsx: one set of tabs and pages, for the desktop and the iPhone.
describe.each([
  ["the desktop", null],
  ["the iPhone", "platform-ios"],
] as const)("SettingsScreen's tabs and pages on %s", (_device, platform) => {
  beforeEach(() => {
    if (platform) document.documentElement.classList.add(platform);
  });

  // The iPhone's places are a page of their own, one Back from the open one.
  const toPlaces = (): void => {
    if (platform) fireEvent.click(screen.getByRole("button", { name: "Back to Settings" }));
  };

  /** The dot, which the place's name must say in words too. */
  const steroidsDot = (): Element | null => {
    const place = screen.getByRole("tab", { name: /^Steroids/ });
    const dot = place.querySelector(".rf-set-alert");
    expect(place.getAttribute("aria-label")).toBe(dot ? "Steroids, needs attention" : "Steroids");
    return dot;
  };

  async function withSteroids(status: SteroidsStatus): Promise<void> {
    vi.mocked(getSteroidsStatus).mockResolvedValue(status);
    await renderScreen();
  }

  it("has nine tabs: Overview first, Kleio second, and MCP as Tools", async () => {
    await renderScreen();

    const labels = screen.getAllByRole("tab").map((t) => t.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Overview",
      "Kleio",
      "General",
      "AI providers",
      "Devices",
      "Apps",
      "Tools",
      "Steroids",
      "About",
    ]);
  });

  it("opens Overview for the tab id Setup has always had", async () => {
    await renderScreen({ initialTab: "setup" });

    expect(heading()).toBe("Overview");
    expect(screen.getByRole("button", { name: "overview page" })).toBeTruthy();
    toPlaces();
    expect(screen.getByRole("tab", { name: "Overview" }).id).toBe("settings-tab-setup");
    expect(screen.getByRole("tab", { name: "Tools" }).id).toBe("settings-tab-mcp");
  });

  it("lets Overview switch tabs, and Kleio introduce you", async () => {
    const onIntroduce = vi.fn(async () => {});
    await renderScreen({ initialTab: "kleio", onIntroduce });

    expect(heading()).toBe("Kleio");
    fireEvent.click(screen.getByRole("button", { name: "introduce yourself" }));
    expect(onIntroduce).toHaveBeenCalledOnce();

    toPlaces();
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: "overview page" }));
    expect(heading()).toBe("Devices");
  });

  it("opens the ring for AI Providers, with its count in the header", async () => {
    await renderScreen({ initialTab: "providers" });

    expect(heading()).toBe("AI providers");
    expect(screen.getByText("providers page")).toBeTruthy();
    expect(screen.getByText("3 connected")).toBeTruthy();
  });

  it("opens the workbench for Tools", async () => {
    await renderScreen({ initialTab: "mcp" });

    expect(heading()).toBe("Tools");
    expect(screen.getByText("tools page")).toBeTruthy();
  });

  it("shows no Steroids dot when it isn't installed", async () => {
    await withSteroids({ installed: false, connected: false });

    expect(steroidsDot()).toBeNull();
  });

  it("shows no Steroids dot for an empty corpus", async () => {
    await withSteroids({ installed: true, connected: false, repos: 0 });

    expect(steroidsDot()).toBeNull();
  });

  it("shows the Steroids dot when it's installed and failing", async () => {
    await withSteroids({
      installed: true,
      connected: false,
      error: "steroids: database is locked",
    });

    expect(steroidsDot()).not.toBeNull();
    expect(document.querySelectorAll(".rf-set-alert")).toHaveLength(1);
  });

  it("shows no Steroids dot while it works", async () => {
    await withSteroids({ installed: true, connected: true, repos: 12 });

    expect(steroidsDot()).toBeNull();
  });

  it("opens the folder page for General", async () => {
    await renderScreen({ initialTab: "general" });

    expect(heading()).toBe("General");
    expect(screen.getByRole("button", { name: "general page" })).toBeTruthy();
    // Save is on the page: nothing is put in the header.
    expect(document.querySelector(".settings-head-actions")?.childNodes).toHaveLength(0);
  });

  it("says the folder was saved when the General page saves", async () => {
    await renderScreen({ initialTab: "general" });
    expect(toast).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "general page" }));

    expect(toast).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith("Project folder saved.", "success");
  });

  it("opens the one-section page for Steroids, with the status the screen holds", async () => {
    await renderScreen({ initialTab: "steroids" });

    expect(heading()).toBe("Steroids");
    expect(screen.getByRole("button", { name: "steroids page (connected)" })).toBeTruthy();
  });

  it("puts the dot on the Steroids tab when its page reports a fault", async () => {
    await renderScreen({ initialTab: "steroids" });
    expect(document.querySelector(".rf-set-alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "steroids page (connected)" }));

    expect(screen.getByRole("button", { name: "steroids page (not connected)" })).toBeTruthy();
    toPlaces();
    expect(steroidsDot()).not.toBeNull();
    expect(document.querySelectorAll(".rf-set-alert")).toHaveLength(1);
  });

  it("opens About", async () => {
    await renderScreen({ initialTab: "about" });
    expect(screen.getByText("about page")).toBeTruthy();
  });
});
