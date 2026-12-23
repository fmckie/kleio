import { describe, expect, it } from "vitest";
import windowsRs from "../src-tauri/src/windows.rs?raw";
import pageCss from "./kleio/refined/work/page.css?raw";
import headerCss from "./kleio/refined/work/header.css?raw";
import sideCss from "./kleio/refined/work/side/head.css?raw";

describe("the 48px title row", () => {
  it("is centred on the lights, which macOS draws 30px down, and so is the left side's head", () => {
    const top = Number(/\.rf-work \{[^}]*\n {2}padding: (\d+)px;/.exec(pageCss)?.[1]);
    const height = Number(
      /\.rf-work :is\(\.rf-top, \.rf-side-head\) \{\n {2}height: (\d+)px;/.exec(pageCss)?.[1],
    );
    expect(top + height / 2).toBe(30);
  });

  it("clears the lights, whichever of the two heads is in their corner", () => {
    for (const [css, head] of [
      [headerCss, ".rf-top.is-corner"],
      [sideCss, ".rf-side.is-left .rf-side-head"],
    ])
      expect(css).toContain(`html.platform-macos ${head} {\n  padding-left: 74px;\n}`);
  });

  it("is 48px on Windows and Linux", () => {
    expect(headerCss).toMatch(/^\.rf-top \{[^}]*\n {2}height: 48px;/m);
    expect(sideCss).toMatch(/^\.rf-side-head \{[^}]*\n {2}height: 48px;/m);
  });

  it("lets the iPhone's grow with its second line", () => {
    expect(headerCss).toContain(
      "html.platform-ios .rf-top {\n  height: auto;\n  min-height: 52px;",
    );
  });

  it("puts the lights' 16px frame in a 48px title bar", () => {
    const [, x, y] =
      /MAC_TRAFFIC_LIGHTS: tauri::LogicalPosition<f64> =\s+tauri::LogicalPosition::new\(([\d.]+), ([\d.]+)\);/.exec(
        windowsRs,
      ) ?? [];
    expect(Number(y) + 16).toBe(48);
    expect(Number(x)).toBe(16);
  });

  it("moves the lights on macOS only: one call, inside the macOS-only builder step", () => {
    expect(windowsRs.match(/traffic_light_position/g)).toHaveLength(1);
    const macOnly =
      /#\[cfg\(target_os = "macos"\)\]\npub\(crate\) fn apply_mac_overlay[^}]+\}/.exec(
        windowsRs,
      )?.[0];
    expect(macOnly).toContain(".traffic_light_position(MAC_TRAFFIC_LIGHTS)");
  });
});
