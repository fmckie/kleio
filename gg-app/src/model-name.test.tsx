// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { compactModelName, modelDisplayName } from "./model-name";
import { ModelSelect } from "./ModelSelect";
import type { ModelOption } from "./agent";

// ModelSelect only imports ModelOption from ./agent as a type (erased), so the
// module's Tauri side-effects never load. Guard anyway in case that changes.
vi.mock("./agent", () => ({}));

const MODELS: ModelOption[] = [
  { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", provider: "gemini" },
  { id: "gemini-3-flash", name: "Gemini 3.5 Flash", provider: "gemini" },
];

beforeEach(() => document.documentElement.classList.add("platform-macos"));
afterEach(() => {
  cleanup();
  document.documentElement.className = "";
});

describe("modelDisplayName (footer label)", () => {
  it("maps the gemini-3-flash wire id to the friendly 'Gemini 3.5 Flash'", () => {
    expect(modelDisplayName(MODELS, "gemini-3-flash")).toBe("Gemini 3.5 Flash");
  });

  it("names legacy pins and the unpaid Fast fallback without listing them", () => {
    expect(modelDisplayName(MODELS, "claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelDisplayName(MODELS, "claude-sonnet-5-5")).toBe("Claude Sonnet 5.5");
  });

  it("falls back to the raw id when the model isn't in the list", () => {
    expect(modelDisplayName(MODELS, "unknown-model")).toBe("unknown-model");
  });

  it("shows an ellipsis when there is no id yet", () => {
    expect(modelDisplayName(MODELS, undefined)).toBe("\u2026");
    expect(modelDisplayName(MODELS, null)).toBe("\u2026");
  });
});

describe("compactModelName (iPhone footer)", () => {
  it.each([
    ["Claude Opus 4.5", "Opus 4.5"],
    ["Claude Sonnet 4.6", "Sonnet 4.6"],
    ["claude-opus-4-5", "opus-4-5"],
    ["Claude 3.5 Sonnet", "Claude 3.5 Sonnet"],
    ["Gemini 3 Pro", "Gemini 3 Pro"],
    ["GPT-5 Codex", "GPT-5 Codex"],
    ["Claude", "Claude"],
  ])("shortens %j to %j", (name, short) => {
    expect(compactModelName(name)).toBe(short);
  });
});

describe("ModelSelect (native dropdown)", () => {
  it("shows the short name on a compact control and full names in the menu", () => {
    render(
      <ModelSelect
        models={[{ id: "claude-opus-4-5", name: "Claude Opus 4.5", provider: "anthropic" }]}
        currentModel="claude-opus-4-5"
        onSelect={() => {}}
        title="Switch model"
        compact
      />,
    );

    const select = screen.getByLabelText("Switch model") as HTMLSelectElement;
    expect(select.previousElementSibling?.textContent).toBe("Opus 4.5");
    expect(screen.getByRole("option", { name: "Claude Opus 4.5" })).toBeDefined();
  });

  it("renders friendly names, not raw wire ids", () => {
    render(
      <ModelSelect
        models={MODELS}
        currentModel="gemini-3-flash"
        onSelect={() => {}}
        title="Switch model"
      />,
    );
    // The closed control shows the friendly name as plain text (it also
    // appears once more as the <option> inside the hidden select)…
    expect(screen.getAllByText("Gemini 3.5 Flash").length).toBeGreaterThan(0);
    // …and the raw wire id is never shown as visible text.
    expect(screen.queryByText("gemini-3-flash")).toBeNull();
  });

  it("shows the follow choice as selected when Helper follows Kleio", () => {
    render(
      <ModelSelect
        models={MODELS}
        currentModel="gemini-3-flash"
        onSelect={() => {}}
        title="Ken's model"
        onSelectFollow={() => {}}
        followActive
      />,
    );
    const select = screen.getByLabelText("Ken's model") as HTMLSelectElement;
    expect(select.value).toBe("__follow__");
    expect(screen.getByText("Follow Kleio (Gemini 3.5 Flash)")).toBeDefined();
  });
});

describe("ModelSelect (Windows/Linux fallback)", () => {
  it("commits a model selection from the in-webview menu", () => {
    document.documentElement.className = "platform-windows";
    const onSelect = vi.fn();
    render(
      <ModelSelect
        models={MODELS}
        currentModel="gemini-3-flash"
        onSelect={onSelect}
        title="Switch model"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Gemini 3.5 Flash" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Gemini 3.1 Flash Lite" }));

    expect(onSelect).toHaveBeenCalledWith("gemini-3.1-flash-lite");
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
