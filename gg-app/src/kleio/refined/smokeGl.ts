// The smoke of smoke.ts, worked out by the GPU: the same picture, cheap enough to draw at
// the pace the eye sees as movement. Here a pixel fades from one shade to the next instead
// of snapping, or the whole field flickers. Change the shape in one and change it in both.

import { calmOf, SHADES, type Calm, type Glow } from "./smoke";

/** One way of drawing the smoke on its canvas. */
export interface Smoke {
  /** Room for a picture this many art pixels big. */
  size(w: number, h: number, calm: Calm): void;
  paint(t: number, glow: Glow): void;
  dispose(): void;
}

/** How far either side of its threshold a pixel is between two shades. */
const FADE = 0.12;

const glsl = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);
const colour = (hex: string): string =>
  `vec3(${[1, 3, 5].map((at) => glsl(parseInt(hex.slice(at, at + 2), 16) / 255)).join(",")})`;

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform vec4 uCalm; // middle, then reach
uniform vec3 uGlow; // middle, then heat
uniform float uTime;
out vec4 colour;
const int TOP = ${SHADES.length - 1};
const vec3 SHADES[${SHADES.length}] = vec3[](${SHADES.map(colour).join(", ")});
const float BAYER[16] = float[](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);

float smoke(vec2 at) {
  float u = at.x * 0.017;
  float q = at.y * 0.02;
  for (float n = 1.0; n < 5.0; n++) {
    float k = u;
    u += (0.9 / n) * sin(n * 1.2 * q + uTime * 0.23 + n * 1.7);
    q += (0.9 / n) * cos(n * 1.1 * k - uTime * 0.18 + n * 0.6);
  }
  float body = 0.5 + 0.5 * sin(u * 0.9 - q * 0.8 + 0.6);
  float wisp = smoothstep(0.0, 1.0, 1.0 - abs(sin(u * 1.1 + q * 0.9)));
  return 0.42 * pow(body, 2.2) + 0.32 * wisp * wisp * (0.25 + 0.75 * body);
}

void main() {
  vec2 at = vec2(floor(gl_FragCoord.x), uSize.y - 1.0 - floor(gl_FragCoord.y));
  float far = length((at - uCalm.xy) / uCalm.zw);
  float shown = 1.08 * (0.08 + 0.92 * smoothstep(0.0, 1.0, (far - 0.5) / 0.65));
  float v = 0.02 + shown * smoke(at - vec2(uSize.x / 2.0, uCalm.y));
  float near = max(0.0, 1.0 - length((at - uGlow.xy) * vec2(1.0, 1.5)) / 62.0);
  v += near * near * 0.4 * uGlow.z;

  ivec2 cell = ivec2(at) & 3;
  float past = clamp(v, 0.0, 1.0) * float(TOP) - (BAYER[cell.y * 4 + cell.x] + 0.5) / 16.0;
  float edge = floor(past + 0.5);
  colour = vec4(mix(
    SHADES[clamp(int(edge), 0, TOP)],
    SHADES[clamp(int(edge) + 1, 0, TOP)],
    smoothstep(-${FADE}, ${FADE}, past - edge)
  ), 1.0);
}`;

/** Throws where WebGL2 or its shaders aren't there; the canvas is then spent. */
export function createSmokeGl(canvas: HTMLCanvasElement): Smoke {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
  });
  if (!gl) throw new Error("WebGL2 unavailable");
  // Webviews allow only a handful of these at once. It frees all that is made below.
  const dispose = (): void => gl.getExtension("WEBGL_lose_context")?.loseContext();
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) continue;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const why = gl.getProgramInfoLog(program) ?? "";
    dispose();
    throw new Error(`Shader error: ${why}`);
  }
  gl.useProgram(program);
  const [size, calm, glow, time] = ["uSize", "uCalm", "uGlow", "uTime"].map((name) =>
    gl.getUniformLocation(program, name),
  );

  return {
    size(w, h, quiet) {
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const { cx, cy, rx, ry } = calmOf(quiet, w);
      gl.viewport(0, 0, w, h);
      gl.uniform2f(size ?? null, w, h);
      gl.uniform4f(calm ?? null, cx, cy, rx, ry);
    },
    paint(t, { x, y, heat }) {
      gl.uniform3f(glow ?? null, x, y, heat);
      gl.uniform1f(time ?? null, t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose,
  };
}
