// Everything the call keeps on the GPU, and how one picture of it is drawn. Made afresh if
// the GPU is lost, and freed as a whole.

import { clamp01, smooth } from "../welcome/art";
import { EYES, PAD, type Chiselled } from "./chisel";
import { WAVE, type Pose } from "./motion";
import * as glsl from "./shaders";
import {
  BEAD,
  beadShape,
  CORNER,
  HOOPS,
  hoopShape,
  laurel,
  leafGrid,
  packLeaves,
  spinX,
  spinY,
  times3,
  type Mat3,
} from "./shapes";

export interface Scene {
  /** Room for a picture `side` pixels across, drawn `fine` across before it is brought down to it. */
  size(side: number, fine: number): void;
  draw(pose: Readonly<Pose>): void;
  dispose(): void;
}

interface Part {
  readonly program: WebGLProgram;
  at(name: string): WebGLUniformLocation | null;
}

/** Layers the mark is stacked from, and how deep it is cut. */
const LAYERS = 16;
const DEEP = 0.046;
/** Where the five parts go as the mark comes apart: scrolls, outer column, stem, short column, arm. */
const APART = [
  [0, 0.05, 0.11],
  [-0.062, -0.012, -0.09],
  [-0.022, -0.03, 0.045],
  [0.022, 0.012, -0.1],
  [0.062, -0.022, 0.075],
] as const;

/** `markWide` is the mark's width as a share of the picture's. Throws where the GPU can't do it. */
export function createScene(gl: WebGL2RenderingContext, mark: Chiselled, markWide: number): Scene {
  const made: (() => void)[] = [];
  const dispose = (): void => {
    for (const undo of made.splice(0)) undo();
  };
  const keep = <T>(thing: T | null, undo: (thing: T) => void): T => {
    if (!thing) throw new Error("the GPU has no room");
    made.push(() => undo(thing));
    return thing;
  };

  function shader(type: number, source: string): WebGLShader {
    const s = gl.createShader(type);
    if (!s) throw new Error("the GPU has no room");
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s;
    const why = gl.getShaderInfoLog(s) ?? "";
    gl.deleteShader(s);
    throw new Error(`Shader error: ${why}`);
  }
  function part(vertex: string, fragment: string, names: readonly string[]): Part {
    const program = keep(gl.createProgram(), (p) => gl.deleteProgram(p));
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const s = shader(type, source);
      gl.attachShader(program, s);
      gl.deleteShader(s);
    }
    names.forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(`Shader error: ${gl.getProgramInfoLog(program) ?? ""}`);
    const found = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      at(name) {
        const known = found.get(name);
        if (known !== undefined) return known;
        const place = gl.getUniformLocation(program, name);
        found.set(name, place);
        return place;
      },
    };
  }
  const set = (to: Part, values: Readonly<Record<string, number>>): void => {
    for (const name in values) gl.uniform1f(to.at(name), values[name]);
  };
  const fill = (type: number, data: Float32Array | Uint16Array): void => {
    gl.bindBuffer(
      type,
      keep(gl.createBuffer(), (b) => gl.deleteBuffer(b)),
    );
    gl.bufferData(type, data, gl.STATIC_DRAW);
  };
  const array = (): WebGLVertexArrayObject => {
    const a = keep(gl.createVertexArray(), (v) => gl.deleteVertexArray(v));
    gl.bindVertexArray(a);
    return a;
  };
  /** The bound buffer's numbers, `stride` to a corner, dealt out to attributes in order. */
  const deal = (sizes: readonly number[], first = 0, each = 0): void => {
    const stride = sizes.reduce((a, b) => a + b, 0) * 4;
    let offset = 0;
    sizes.forEach((size, i) => {
      gl.enableVertexAttribArray(first + i);
      gl.vertexAttribPointer(first + i, size, gl.FLOAT, false, stride, offset);
      if (each) gl.vertexAttribDivisor(first + i, each);
      offset += size * 4;
    });
  };
  const flat = (data: readonly number[]): WebGLVertexArrayObject => {
    const a = array();
    fill(gl.ARRAY_BUFFER, new Float32Array(data));
    deal([2]);
    return a;
  };
  const solid = (data: Float32Array): { array: WebGLVertexArrayObject; count: number } => {
    const a = array();
    fill(gl.ARRAY_BUFFER, data);
    deal([3, 3, 2]);
    return { array: a, count: data.length / CORNER };
  };

  function build(): Omit<Scene, "dispose"> {
    const leaves = part(glsl.LEAF_VERTEX, glsl.LEAF_FRAGMENT, ["aAt", "iA", "iB"]);
    const glow = part(glsl.PLANE_VERTEX, glsl.GLOW_FRAGMENT, ["aAt"]);
    const crisp = part(glsl.PLANE_VERTEX, glsl.CRISP_FRAGMENT, ["aAt"]);
    const hoop = part(glsl.HOOP_VERTEX, glsl.HOOP_FRAGMENT, ["aAt", "aOut", "aOn"]);
    const chisel = part(glsl.CHISEL_VERTEX, glsl.CHISEL_FRAGMENT, ["aAt"]);

    const plane = flat([-1, -1, 3, -1, -1, 3]);
    const card = flat([-1, -1, 1, -1, -1, 1, 1, 1]);
    const { points, faces } = leafGrid();
    const each = laurel();
    const branch = array();
    fill(gl.ARRAY_BUFFER, points);
    deal([2]);
    fill(gl.ARRAY_BUFFER, packLeaves(each));
    deal([4, 4], 1, 1);
    fill(gl.ELEMENT_ARRAY_BUFFER, faces);
    const rings = HOOPS.map((shape) => ({ ...shape, ...solid(hoopShape(shape)) }));
    const bead = solid(beadShape(BEAD));

    const texture = (unit: number): WebGLTexture => {
      const t = keep(gl.createTexture(), (x) => gl.deleteTexture(x));
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const way of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, way, gl.CLAMP_TO_EDGE);
      return t;
    };
    texture(0);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      mark.w,
      mark.h,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      mark.data,
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

    // Drawn finer than the screen, then brought down to exactly its pixels: nothing is smeared.
    const drawn = texture(1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const buffer = (): WebGLRenderbuffer =>
      keep(gl.createRenderbuffer(), (b) => gl.deleteRenderbuffer(b));
    const frame = (): WebGLFramebuffer =>
      keep(gl.createFramebuffer(), (f) => gl.deleteFramebuffer(f));
    const colour = buffer();
    const depth = buffer();
    const rough = frame();
    const clean = frame();
    const samples = Math.min(4, Number(gl.getParameter(gl.MAX_SAMPLES)) || 1);
    let side = 0;
    let fine = 0;

    function drawRings(pose: Readonly<Pose>, turn: Mat3): void {
      let hung = turn;
      rings.forEach((ring, i) => {
        // Each swings out from behind the mark, the smallest first, and settles with a little weight.
        const t = clamp01(pose.open * 2.1 - 0.75 + i * 0.32) - 1;
        const out = 1 + 2.1 * t * t * t + 1.1 * t * t;
        const scale = 0.94 * Math.max(0, out);
        const swing = pose.angles[i] + (1 - out) * 1.5;
        hung = times3(hung, i === 1 ? spinY(swing) : spinX(swing));
        if (scale < 0.02) return;
        gl.uniformMatrix3fv(hoop.at("uTurn"), false, hung);
        set(hoop, { uScale: scale, uRoll: pose.rolls[i], uTicks: ring.ticks, uRuby: 0 });
        gl.uniform2f(hoop.at("uEdge"), ring.from, ring.to);
        gl.uniform3f(hoop.at("uSpot"), 0, 0, 0);
        gl.bindVertexArray(ring.array);
        gl.drawArrays(gl.TRIANGLES, 0, ring.count);
        if (!i) return;
        // The two rubies it hangs from.
        set(hoop, { uRoll: 0, uRuby: 1 });
        gl.bindVertexArray(bead.array);
        const at = (ring.to + rings[i - 1].from) / 2;
        for (const way of [-1, 1]) {
          gl.uniform3f(hoop.at("uSpot"), i === 2 ? way * at : 0, i === 1 ? way * at : 0, 0);
          gl.drawArrays(gl.TRIANGLES, 0, bead.count);
        }
      });
    }

    function drawMark(pose: Readonly<Pose>, key: number): void {
      const settle = smooth(clamp01(pose.open / 0.5));
      const own = times3(spinX(pose.face[0] * settle), spinY(pose.face[1] * settle));
      const half = markWide * (mark.w / (mark.w - PAD * 2));
      const high = (half * mark.h) / mark.w;
      // It opens to let the rings out, then closes on them.
      const letOut = 0.8 * Math.sin(Math.PI * smooth(clamp01((pose.open - 0.12) / 0.8)));
      const open = Math.max(pose.apart, letOut);
      const parts = APART.map(([x, y, z], id) => {
        const at = [x * open, y * open, z * open + pose.keys[id] * settle] as const;
        return { id, at, z: own[2] * at[0] + own[5] * at[1] + own[8] * at[2] };
      });
      const [scrolls] = parts;
      const grown = smooth(clamp01((pose.open - 0.12) / 0.2));
      if (grown > 0.01) {
        const size = 0.55 * grown;
        gl.bindVertexArray(bead.array);
        gl.uniformMatrix3fv(hoop.at("uTurn"), false, own);
        set(hoop, {
          uNear: pose.near * settle,
          uScale: size,
          uRoll: 0,
          uRuby: 1,
          uKey: key + 0.25 - 0.25 * pose.mute,
          uLevel: Math.max(pose.speak * pose.glow, pose.snap),
        });
        for (const [x, y] of EYES) {
          gl.uniform3f(
            hoop.at("uSpot"),
            ((((x + PAD) / mark.w) * 2 - 1) * half + scrolls.at[0]) / size,
            ((1 - ((y + PAD) / mark.h) * 2) * high + scrolls.at[1]) / size,
            (scrolls.at[2] + 0.002) / size,
          );
          gl.drawArrays(gl.TRIANGLES, 0, bead.count);
        }
      }
      gl.useProgram(chisel.program);
      gl.uniform1i(chisel.at("uMark"), 0);
      set(chisel, {
        uNear: pose.near * settle,
        uWarm: pose.speak,
        uGlow: pose.glow,
        uKey: 0.62 + 0.42 * key - 0.42 * pose.mute,
        uShow: smooth(clamp01(pose.open / 0.12)),
        uLayers: LAYERS,
        uDeep: DEEP,
      });
      gl.uniformMatrix3fv(chisel.at("uTurn"), false, own);
      gl.uniform2f(chisel.at("uHalf"), half, high);
      gl.uniform2f(chisel.at("uPixels"), mark.w, mark.h);
      gl.uniform1fv(chisel.at("uFlow"), pose.wave, 0, WAVE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(card);
      for (const { id, at } of parts.sort((a, b) => a.z - b.z)) {
        gl.uniform1f(chisel.at("uPart"), id);
        gl.uniform3f(chisel.at("uMove"), at[0], at[1], at[2]);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, LAYERS);
      }
      gl.disable(gl.BLEND);
    }

    return {
      size(nextSide, nextFine) {
        side = nextSide;
        if (fine === nextFine) return;
        fine = nextFine;
        for (const [kind, to, spot] of [
          [gl.RGBA8, colour, gl.COLOR_ATTACHMENT0],
          [gl.DEPTH_COMPONENT16, depth, gl.DEPTH_ATTACHMENT],
        ] as const) {
          gl.bindRenderbuffer(gl.RENDERBUFFER, to);
          gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, kind, fine, fine);
          gl.bindFramebuffer(gl.FRAMEBUFFER, rough);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, spot, gl.RENDERBUFFER, to);
        }
        gl.activeTexture(gl.TEXTURE1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fine, fine, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, clean);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, drawn, 0);
      },
      draw(pose) {
        const light = {
          uNear: pose.near,
          uWarm: pose.speak,
          uGlow: pose.glow,
          uKey: pose.key,
          uRest: pose.mute,
        };
        gl.bindFramebuffer(gl.FRAMEBUFFER, rough);
        gl.viewport(0, 0, fine, fine);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(glow.program);
        gl.bindVertexArray(plane);
        set(glow, { uHalo: pose.halo * smooth(pose.open), uWarm: pose.speak });
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.enable(gl.DEPTH_TEST);
        const turn = times3(spinX(pose.turn[0]), spinY(pose.turn[1]));
        gl.useProgram(leaves.program);
        gl.bindVertexArray(branch);
        set(leaves, {
          ...light,
          uOpen: pose.open,
          uTime: pose.time,
          uHand: pose.think,
          uHandAt: pose.handAt,
        });
        gl.uniform1fv(leaves.at("uWave"), pose.wave, 0, WAVE);
        gl.uniformMatrix3fv(leaves.at("uTurn"), false, turn);
        gl.drawElementsInstanced(gl.TRIANGLES, faces.length, gl.UNSIGNED_SHORT, 0, each.length);

        // While it thinks the laurel dims, but not the machine that is doing it.
        const key = pose.key + 0.3 * pose.think;
        gl.useProgram(hoop.program);
        set(hoop, { ...light, uKey: key, uLevel: pose.speak * pose.glow });
        drawRings(pose, turn);
        drawMark(pose, key);

        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rough);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, clean);
        gl.blitFramebuffer(0, 0, fine, fine, 0, 0, fine, fine, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, side, side);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(crisp.program);
        gl.uniform1i(crisp.at("uDrawn"), 1);
        set(crisp, { uSide: side });
        gl.bindVertexArray(plane);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
    };
  }

  try {
    return { ...build(), dispose };
  } catch (e) {
    dispose();
    throw e;
  }
}
