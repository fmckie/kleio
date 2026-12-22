// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  markWelcomed,
  showWelcomesAgain,
  WELCOME_SECTIONS,
  WELCOMES_KEY,
  welcomeOwed,
} from "./welcomeSeen";

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("welcomeSeen", () => {
  it("owes each section one welcome, unless work is already there", () => {
    expect(welcomeOwed("goals", false)).toBe(true);
    expect(welcomeOwed("goals", true)).toBe(false);
    markWelcomed("goals");
    expect(welcomeOwed("goals", false)).toBe(false);
    expect(welcomeOwed("motion", false)).toBe(true);
  });

  it("shows them all once more when asked, work or not", () => {
    markWelcomed("goals");
    expect(showWelcomesAgain()).toBe(true);
    for (const section of WELCOME_SECTIONS) expect(welcomeOwed(section, true)).toBe(true);
    markWelcomed("goals");
    expect(welcomeOwed("goals", true)).toBe(false);
    expect(welcomeOwed("motion", true)).toBe(true);
  });

  it("reads damaged marks as none", () => {
    for (const raw of ["{", "null", "[]", '{"goals":1}']) {
      localStorage.setItem(WELCOMES_KEY, raw);
      expect(welcomeOwed("goals", false)).toBe(true);
    }
  });

  it("welcomes nobody when this device can't keep it, instead of every time", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(welcomeOwed("goals", false)).toBe(false);
    expect(() => markWelcomed("goals")).not.toThrow();
    expect(showWelcomesAgain()).toBe(false);
  });
});
