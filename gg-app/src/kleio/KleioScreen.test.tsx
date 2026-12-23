// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { KleioScreen } from "./KleioScreen";
import settingsCss from "./kleio-settings.css?raw";

vi.mock("../RadioButton", () => ({ RadioButton: () => <button type="button">Radio</button> }));
vi.mock("../WindowLayoutButton", () => ({
  WindowLayoutButton: () => <button type="button">Layout</button>,
}));
// The pages' own behaviour is tested beside them; here only the screen's wiring.
vi.mock("./BlobsPage", async () => {
  const { TeamSwitch } = await import("./refined/cast/TeamSwitch");
  return {
    BlobsPage: ({
      onOpenApps,
      onGroups,
      open,
    }: {
      onOpenApps: () => void;
      onGroups: () => void;
      open?: { id: string | null };
    }) => (
      <>
        <TeamSwitch value="specialists" onSwitch={onGroups} />
        <p>{open ? `Specialist ${open.id}` : "Specialists list"}</p>
        <button type="button" onClick={onOpenApps}>
          Connect apps
        </button>
      </>
    ),
  };
});
vi.mock("./GroupsPage", async () => {
  const { TeamSwitch } = await import("./refined/cast/TeamSwitch");
  return {
    GroupsPage: ({ onSpecialists }: { onSpecialists: () => void }) => (
      <>
        <TeamSwitch value="groups" onSwitch={onSpecialists} />
        <p>Groups list</p>
      </>
    ),
  };
});
vi.mock("./LazyAppsPage", () => ({ AppsPage: () => <p>The apps page</p> }));

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("platform-ios");
});

describe("KleioScreen", () => {
  it("opens Apps from the Specialists list, and Back returns to the list", async () => {
    await act(async () => {
      render(<KleioScreen onClose={() => undefined} />);
    });

    fireEvent.click(screen.getByRole("button", { name: "Connect apps" }));
    expect(screen.getByRole("heading", { name: "Apps" })).toBeTruthy();
    expect(screen.getByText("The apps page")).toBeTruthy();
    // The Specialists and Groups switch belongs to the lists only.
    expect(screen.queryByRole("button", { name: "Groups" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Connect apps" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Groups" })).toBeTruthy();
  });

  it("draws Apps in Settings' look, under Kleio's own header", async () => {
    await act(async () => {
      render(<KleioScreen onClose={() => undefined} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect apps" }));

    // The shelf has no styles outside `.settings-screen`: it rendered as bare text.
    expect(settingsCss).toContain("html:root .settings-screen .ap-shelf {");
    const page = screen.getByText("The apps page");
    expect(page.closest(".settings-scroll")?.matches(".kleio-page > .settings-screen")).toBe(true);
    expect(settingsCss).toContain(
      "html:root .kleio-page > .settings-screen {\n  --bg: inherit;\n}",
    );
    // The header stays outside it, so it keeps the flat top bar and its size.
    expect(screen.getByRole("heading", { name: "Apps" }).closest(".settings-screen")).toBeNull();
  });

  it("draws the iPhone's Apps page in Settings' look too", async () => {
    document.documentElement.classList.add("platform-ios");
    await act(async () => {
      render(<KleioScreen onClose={() => undefined} />);
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect apps" }));
    const page = screen.getByText("The apps page");
    expect(page.closest(".settings-scroll")?.matches(".kleio-page > .settings-screen")).toBe(true);
    expect(screen.getByRole("heading", { name: "Apps" }).closest(".settings-screen")).toBeNull();
  });

  it.each(["", "platform-ios"])(
    "switches between the two lists and back (%s)",
    async (platform) => {
      if (platform) document.documentElement.classList.add(platform);
      await act(async () => {
        render(<KleioScreen open={{ tab: "blobs", id: "b1", key: 1 }} onClose={() => undefined} />);
      });
      expect(screen.getByText("Specialist b1")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Groups" }));
      expect(screen.getByText("Groups list")).toBeTruthy();
      // The switch pressed went with its page: the new one has the focus.
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Groups" }));
      fireEvent.click(screen.getByRole("button", { name: "Specialists" }));
      expect(screen.getByText("Specialists list")).toBeTruthy();
      expect(screen.queryByRole("tablist")).toBeNull();
    },
  );
});
