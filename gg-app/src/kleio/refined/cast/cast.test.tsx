// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOB_FACES, BLOB_SHAPES, BLOB_TONES, type BlobLook } from "../../blobLook";
import { Stage } from "../../welcome/art";
import { God } from "./God";
import { drawGod, GOD, type GodState } from "./gods";
import { Temple, type TempleMember } from "./Temple";
import { buildTemple } from "./templeArt";

// jsdom has no canvas: enough of one to hold real pixels, with bodies filled from their paths.
type Point = [number, number];

function outline(d: string): Point[] {
  const words = d.match(/[A-Z]|-?[\d.]+/g) ?? [];
  const out: Point[] = [];
  let i = 0;
  let cmd = "";
  const num = (): number => Number(words[i++]);
  const curve = (ps: Point[]): void => {
    for (let k = 1; k <= 16; k++) {
      let row = ps;
      while (row.length > 1)
        row = row.slice(1).map((q, j): Point => {
          const p = row[j] ?? q;
          return [p[0] + ((q[0] - p[0]) * k) / 16, p[1] + ((q[1] - p[1]) * k) / 16];
        });
      if (row[0]) out.push(row[0]);
    }
  };
  while (i < words.length) {
    if (/[A-Z]/.test(words[i] ?? "")) cmd = words[i++] ?? "";
    const from = out[out.length - 1] ?? [0, 0];
    if (cmd === "Z") continue;
    else if (cmd === "M") out.push([num(), num()]);
    else if (cmd === "H") out.push([num(), from[1]]);
    else if (cmd === "V") out.push([from[0], num()]);
    else if (cmd === "Q") curve([from, [num(), num()], [num(), num()]]);
    else if (cmd === "C") curve([from, [num(), num()], [num(), num()], [num(), num()]]);
    else if (cmd === "A") {
      const r = num();
      i += 4;
      const to: Point = [num(), num()];
      const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
      const long = Math.hypot(dx, dy);
      const off = Math.sqrt(Math.max(0, r * r - (long / 2) ** 2)) / long;
      const c: Point = [from[0] + dx / 2 - dy * off, from[1] + dy / 2 + dx * off];
      const a = Math.atan2(from[1] - c[1], from[0] - c[0]);
      const sweep = 2 * Math.asin(Math.min(1, long / 2 / r));
      for (let k = 1; k <= 16; k++) {
        const at = a + (sweep * k) / 16;
        out.push([c[0] + r * Math.cos(at), c[1] + r * Math.sin(at)]);
      }
    } else throw new Error(`path command ${cmd}`);
  }
  return out;
}

class FakeCtx {
  fillStyle = "";
  imageSmoothingEnabled = true;
  private k = 1;
  data = new Uint32Array(0);
  constructor(readonly canvas: HTMLCanvasElement) {}
  private put(x: number, y: number, v: number): void {
    const { width, height } = this.canvas;
    if (this.data.length !== width * height) this.data = new Uint32Array(width * height);
    if (x >= 0 && y >= 0 && x < width && y < height) this.data[y * width + x] = v;
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    const v = (0xff000000 | parseInt(this.fillStyle.slice(1), 16)) >>> 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.put(x + i, y + j, v);
  }
  clearRect(): void {
    this.data.fill(0);
  }
  scale(k: number): void {
    this.k = k;
  }
  setTransform(): void {
    this.k = 1;
  }
  fill({ d }: { d: string }): void {
    const ps = outline(d);
    for (let y = 0; y < this.canvas.height; y++)
      for (let x = 0; x < this.canvas.width; x++) {
        const [px, py] = [(x + 0.5) / this.k, (y + 0.5) / this.k];
        let inside = false;
        ps.forEach((a, i) => {
          const b = ps[(i + 1) % ps.length] ?? a;
          if (a[1] > py !== b[1] > py && px < a[0] + ((py - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
            inside = !inside;
        });
        if (inside) this.put(x, y, 0xff000000);
      }
  }
  createImageData(w: number, h: number): { data: Uint8ClampedArray } {
    return { data: new Uint8ClampedArray(w * h * 4) };
  }
  getImageData(): { data: Uint8ClampedArray } {
    return { data: new Uint8ClampedArray(this.data.slice().buffer) };
  }
  putImageData(img: { data: Uint8ClampedArray }): void {
    this.data = new Uint32Array(img.data.slice().buffer);
  }
  drawImage(from: HTMLCanvasElement, x: number, y: number, w = from.width, h = from.height): void {
    const { data } = from.getContext("2d") as unknown as FakeCtx;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const sy = Math.floor((j * from.height) / h);
        const v = data[sy * from.width + Math.floor((i * from.width) / w)] ?? 0;
        if (v) this.put(x + i, y + j, v);
      }
  }
  save(): void {}
  restore(): void {}
  beginPath(): void {}
  rect(): void {}
  clip(): void {}
}

const made = new WeakMap<HTMLCanvasElement, FakeCtx>();
beforeEach(() => {
  vi.stubGlobal(
    "Path2D",
    class {
      constructor(readonly d: string) {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    const ctx = made.get(this) ?? new FakeCtx(this);
    made.set(this, ctx);
    return ctx as unknown as null;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LOOK: BlobLook = { shape: "orb", face: "calm", color: "sky" };
const COLORS = Object.keys(BLOB_TONES) as BlobLook["color"][];

function pixels(look: Partial<BlobLook>, state: GodState = {}, t = 1): string {
  const canvas = document.createElement("canvas");
  const st = Stage.on(canvas, GOD.w, GOD.h);
  if (!st) throw new Error("no stage");
  drawGod(st, { ...LOOK, ...look }, state, GOD.w / 2, GOD.foot, t);
  const { data } = made.get(canvas) ?? { data: [] };
  expect(data.filter(Boolean).length).toBeGreaterThan(300);
  return data.join();
}

describe("the small gods", () => {
  it("tells every shape, face and colour apart", () => {
    expect(new Set(BLOB_SHAPES.map((shape) => pixels({ shape }))).size).toBe(8);
    for (const shape of BLOB_SHAPES)
      expect(new Set(BLOB_FACES.map((face) => pixels({ shape, face }))).size).toBe(8);
    expect(new Set(COLORS.map((color) => pixels({ color }))).size).toBe(12);
  });

  it("shows resting, working and waiting, and blinks", () => {
    const plain = pixels({});
    expect(pixels({}, { resting: true })).toBe(pixels({ face: "sleepy" }, { resting: true }));
    expect(pixels({}, { resting: true })).not.toBe(plain);
    expect(pixels({}, { working: true })).not.toBe(plain);
    expect(pixels({}, { waiting: true })).not.toBe(plain);
    expect(pixels({}, {}, 4.35)).not.toBe(pixels({}, {}, 4.5));
  });

  it("is named only when asked to be", () => {
    const { container, rerender } = render(<God look={LOOK} size={34} still />);
    expect(container.querySelector("canvas")?.getAttribute("aria-hidden")).toBe("true");
    rerender(<God look={LOOK} size={34} still label="Courier" />);
    expect(screen.getByRole("img", { name: "Courier" })).toBeTruthy();
  });
});

const member = (name: string, state: Partial<TempleMember> = {}): TempleMember => ({
  id: name.toLowerCase(),
  name,
  look: LOOK,
  ...state,
});
const CREW = [
  member("Herald", { line: "Tomorrow, 07:30" }),
  member("Courier", { working: true }),
  member("Ledger", { waiting: true }),
  member("Gardener", { resting: true }),
];

describe("the temple", () => {
  it("lights the chosen one, and leaves an empty plinth empty", () => {
    const canvas = document.createElement("canvas");
    const hall = buildTemple(canvas, 180, 120, 60, 3);
    const shot = (chosen: number, first: TempleMember | null = CREW[0] ?? null): string => {
      hall?.paint(1, [first, CREW[1] ?? null], chosen);
      return made.get(canvas)?.data.join() ?? "";
    };
    expect(new Set([shot(-1), shot(0), shot(1), shot(-1, null)]).size).toBe(4);
    expect(shot(2)).toBe(shot(-1));
  });

  it("has a named button for each, with its state in words", () => {
    const onPick = vi.fn();
    render(<Temple crew={CREW} chosen="courier" onPick={onPick} />);
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Herald, Tomorrow, 07:30",
      "Courier, Working now",
      "Ledger, Needs you",
      "Gardener, Resting",
    ]);
    expect(screen.getByRole("button", { pressed: true }).textContent).toContain("Courier");
    fireEvent.click(screen.getByRole("button", { name: /Ledger/ }));
    expect(onPick).toHaveBeenCalledWith("ledger");
  });

  it("moves between them with the arrow keys, stopping at the ends", () => {
    const onPick = vi.fn();
    render(<Temple crew={CREW} chosen="courier" onPick={onPick} />);
    const [first, courier, ledger, last] = screen.getAllByRole("button");
    expect([first?.tabIndex, courier?.tabIndex]).toEqual([-1, 0]);
    courier?.focus();
    const press = (key: string): void => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key });
    };
    press("ArrowRight");
    expect(document.activeElement).toBe(ledger);
    expect(onPick).toHaveBeenLastCalledWith("ledger");
    press("End");
    expect(document.activeElement).toBe(last);
    press("ArrowRight");
    expect(onPick).toHaveBeenCalledTimes(2);
    press("Home");
    expect(document.activeElement).toBe(first);
  });

  it("stands seven at most", () => {
    const many = Array.from({ length: 9 }, (_, i) => member(`Number ${i}`));
    render(<Temple crew={many} onPick={() => {}} />);
    expect(screen.getAllByRole("button")).toHaveLength(7);
  });
});
