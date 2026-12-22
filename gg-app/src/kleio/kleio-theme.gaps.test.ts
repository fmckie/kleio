import { describe, expect, it } from "vitest";
import themeCss from "./kleio-theme.css?raw";
import { PLATE_H, PLATE_W } from "./KleioPlate";
import homeCss from "./refined/home.css?raw";

describe("the desktop's small gaps", () => {
  it("lays Home's six plates out three to a row, two on the iPhone", () => {
    expect(homeCss).toMatch(
      /\n\.kleio-home \.home-actions \{[^}]*grid-template-columns: repeat\(3, auto\);/,
    );
    expect(homeCss).toMatch(
      /html\.platform-ios \.kleio-home \.home-actions \{[^}]*grid-template-columns: repeat\(2, auto\);/,
    );
  });

  it("dulls an off plate once: App.css's .is-dimmed fade is undone on it", () => {
    expect(themeCss).toContain(
      ".kleio-plate.is-dimmed,\n.kleio-plate.is-dimmed:hover {\n  opacity: 1;\n  filter: none;\n}",
    );
    expect(themeCss).toContain(
      ".kleio-plate.is-dimmed .kleio-plate-layer {\n  filter: saturate(0.45) brightness(0.7);\n}",
    );
  });

  it("sizes a plate to the canvases KleioPlate draws", () => {
    expect(themeCss).toContain(`width: calc(${PLATE_W}px * var(--s));`);
    expect(themeCss).toContain(`height: calc(${PLATE_H}px * var(--s));`);
  });

  it("sets Home's and the connect screens' name in the serif, without Bungee's shade", () => {
    expect(themeCss).toContain(
      [
        ":is(.home, .kleio-gate) .kleio-mark .kleio-wordmark {",
        '  font-family: Didot, "Bodoni 72", "Bodoni MT", "Times New Roman", serif;',
      ].join("\n"),
    );
    expect(themeCss).toContain(
      ":is(.home, .kleio-gate) .kleio-mark .kleio-wordmark::after {\n  content: none;\n}",
    );
  });

  it("outweighs the old half-opacity rule on the iPhone too, tapped or not", () => {
    // (0,3,0) for the old rule and its hover; the shared rule adds the root: (0,3,1).
    expect(themeCss).toContain(
      "\n.kleio-cloisonne.is-dimmed,\n.kleio-cloisonne.is-dimmed:hover {\n  opacity: 0.5;\n",
    );
    expect(themeCss).not.toMatch(/html\.platform-ios[^{]*\.kleio-cloisonne/);
  });

  it("steps the five effort bars from 2px to 10px in the mockup's blue", () => {
    const bar = "html:root .app.app-session > .footer .effort-mark i:nth-child";
    [2, 4, 6, 8, 10].forEach((height, index) => {
      expect(themeCss).toContain(`${bar}(${index + 1}) {\n  height: ${height}px;\n}`);
    });
    expect(themeCss).toMatch(/\.effort-mark i \{\n {2}width: 2px;\n {2}background: #94a2c4;\n\}/);
  });

  it("uses the system sans and more line spacing for replies, not plan reviews", () => {
    const reply = /\.transcript \.assistant-text \.markdown \{[^}]*\}/.exec(themeCss)?.[0] ?? "";
    expect(reply).toContain("font-family: var(--sans);");
    expect(reply).toContain("font-size: 15px;");
    expect(reply).toContain("font-weight: 400;");
    expect(reply).toContain("line-height: 1.7;");
    expect(themeCss).toContain(
      '.plan-review-body .markdown {\n  font-family: "Mukta Malar", var(--sans);',
    );
  });

  it("ships Mukta Malar in Regular and Bold only: Medium is not a woff2 yet", () => {
    const faces = themeCss.match(/font-family: "Mukta Malar";\n {2}src: [^\n]+/g) ?? [];
    expect(faces.map((face) => /MuktaMalar-(\w+)\.woff2/.exec(face)?.[1])).toEqual([
      "Regular",
      "Bold",
    ]);
  });

  // An error's words under the steps widen the card: the list mustn't follow it.
  it("gives setup's steps one width, whatever sits under them", () => {
    const rule = /\.kleio-where-steps \{[^}]*\}/.exec(themeCss)?.[0] ?? "";
    expect(rule).toContain("\n  width: 360px;\n  max-width: calc(100vw - 48px);\n");
    expect(themeCss).not.toContain("width: min(360px, 100%)");
  });
});
