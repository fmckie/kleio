// How a call is lit and drawn on the GPU: ivory laurel, turned rings, rubies, and the mark
// cut in five parts. `uWarm` is how much of the light is Kleio's own crimson.

const HEAD = `#version 300 es
precision highp float;
`;

// One wide light above and two tall ones, as a jeweller would light it.
const ROOM = `
float strip(float x, float at, float w, float soft) { return smoothstep(w + soft, w, abs(x - at)); }
vec3 room(vec3 r) {
  float top = smoothstep(0.15, 0.85, r.y) * smoothstep(-0.9, 0.5, r.z);
  float tall = strip(r.x + r.y * 0.25, -0.55, 0.07, 0.13) + strip(r.x, 0.72, 0.06, 0.18) * 0.55;
  return vec3(1.0, 0.955, 0.925) * (top * 0.85 + tall) + vec3(0.035, 0.028, 0.03);
}
const vec3 IVORY = vec3(0.9, 0.835, 0.8);
vec3 light() { return mix(vec3(1.0, 0.93, 0.88), vec3(0.95, 0.03, 0.08), uWarm); }
vec3 film(vec3 c) { return pow(c * (1.0 + c * 0.25) / (1.0 + c * 0.62), vec3(0.86)); }
`;

export const LEAF_VERTEX = `${HEAD}
in vec2 aAt;
in vec4 iA; // how far up the branch, which branch, which way it points (2 is stem), size
in vec4 iB; // chance
uniform float uOpen, uTime, uRest, uNear, uWave[17];
uniform mat3 uTurn;
out vec3 vP, vN;
out vec2 vT;
out float vV, vH;
const float PI = 3.14159265;
mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1, 0, 0, 0, c, s, 0, -s, c); }
mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0, -s, 0, 1, 0, s, 0, c); }
mat3 rz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0, -s, c, 0, 0, 0, 1); }
float wave(float x) {
  x = clamp(x, 0.0, 1.0) * 16.0;
  int i = int(floor(x));
  return mix(uWave[clamp(i, 0, 16)], uWave[clamp(i + 1, 0, 16)], fract(x));
}
vec3 leaf(vec2 at, float cup, float curl, float slim) {
  float s = at.x, a = abs(at.y);
  float w = slim * pow(sin(PI * pow(s, 0.8)), 0.9) * (1.0 - 0.2 * s);
  float bend = curl * s * s - cup * w * (1.0 - sqrt(a * a + 0.004));
  return vec3(s, w * at.y, bend + 0.08 * sin(s * PI * 3.0) * a * w);
}
void main() {
  bool stem = iA.z > 1.5;
  float k = iA.x, side = iA.y, kind = stem ? 0.0 : iA.z, v = wave(k) * (0.55 + 0.9 * iB.z);
  float grow = clamp(uOpen * 1.9 - max(k, 0.0) * 0.9, 0.0, 1.0);
  grow = 1.0 - pow(1.0 - grow, 3.0);

  float slim = stem ? 0.03 : 0.165 + 0.03 * iB.y;
  float cup = 0.85 - 0.25 * v, curl = 0.1 + 0.16 * iB.x - 0.12 * v, e = 0.004;
  vec2 at = vec2(clamp(aAt.x, e, 1.0 - e), aAt.y * 2.0 - 1.0);
  vec3 p = leaf(at, cup, curl, slim);
  vec3 a = leaf(at + vec2(e, 0), cup, curl, slim) - leaf(at - vec2(e, 0), cup, curl, slim);
  vec3 b = leaf(at + vec2(0, e), cup, curl, slim) - leaf(at - vec2(0, e), cup, curl, slim);
  vec3 n = normalize(cross(a, b) + vec3(0, 0, 1e-7));

  float th = -PI * 0.5 + side * (-0.02 + k * 2.72), R = 0.7 + 0.012 * (iB.x - 0.5);
  float air = 0.05 * sin(uTime * 0.9 + iB.z * 6.28 + k * 3.0) * (1.0 - uRest);
  float spread = kind * (0.5 + 0.16 * iB.y + 0.3 * v + air) * mix(0.25, 1.0, grow);
  spread *= 1.0 - 0.35 * uRest;
  float lift = ((kind == 0.0 ? 0.36 : 0.14) + 0.24 * iB.w + 0.42 * v + air * 0.6) * grow;
  lift *= 1.0 - 0.5 * uRest;
  mat3 m = stem
    ? rz(th + side * (PI * 0.5 + 0.06))
    : rz(th + side * (PI * 0.5 - spread)) * ry(-lift) * rx((iB.z - 0.5) * 0.7 - kind * side * 0.35);
  p = uTurn * (m * (p * iA.w * grow) + vec3(cos(th) * R, sin(th) * R, 0.0));
  p.z += uNear;

  vP = p;
  vN = uTurn * m * n;
  vT = at;
  vV = v;
  vH = iB.y;
  gl_Position = vec4(p.xy * 5.2, -p.z, 5.2 - p.z);
}`;

export const LEAF_FRAGMENT = `${HEAD}
in vec3 vP, vN;
in vec2 vT;
in float vV, vH;
out vec4 oColour;
uniform float uWarm, uGlow, uKey, uHand, uHandAt;
${ROOM}
void main() {
  vec3 n = normalize(vN), v = normalize(vec3(0, 0, 5.2) - vP);
  if (dot(n, v) < 0.0) n = -n;
  float a = abs(vT.y);
  float veins = mix(1.0, 0.95 + 0.05 * sin(vT.x * 46.0 - a * 15.0), smoothstep(0.0, 0.2, a));
  vec3 r = reflect(-v, n), seen = room(r);
  float dif = max(dot(n, normalize(vec3(-0.4, 0.8, 0.55))), 0.0);
  vec3 c = IVORY * seen * veins * (0.75 + 0.5 * vH) * (1.0 + 0.4 * smoothstep(0.07, 0.0, a));
  c += seen * pow(1.0 - max(dot(n, v), 0.0), 4.0) * 0.5;
  c = (c + IVORY * ((dif * dif * 0.34 + 0.02) * veins + 0.06 * smoothstep(0.78, 1.0, a))) * uKey;

  // Lit from the middle, where the voice is.
  vec3 to = vec3(0.0, 0.0, 0.28) - vP;
  float far = length(to);
  to /= far;
  float face = max(dot(n, to), 0.0), shine = pow(max(dot(r, to), 0.0), 7.0);
  c += light() * (face * face * 0.3 + shine * 1.7) * uGlow * (0.3 + 1.5 * vV)
    / (0.4 + far * far * 1.4) * mix(1.25, 0.3, smoothstep(0.56, 0.84, length(vP.xy)));

  // The one light that goes round while it thinks.
  float turn = mod(atan(vP.x, vP.y) - uHandAt + 3.14159265, 6.2831853) - 3.14159265;
  c += IVORY * uHand * exp(-turn * turn * 7.0) * (0.10 + seen * 1.5);
  c *= mix(0.55, 1.0, smoothstep(-0.25, 0.2, vP.z));
  oColour = vec4(film(c), 1.0);
}`;

export const PLANE_VERTEX = `${HEAD}
in vec2 aAt;
out vec2 vP;
void main() { vP = aAt; gl_Position = vec4(aAt, 0.999, 1.0); }`;

export const GLOW_FRAGMENT = `${HEAD}
in vec2 vP;
out vec4 oColour;
uniform float uWarm, uHalo;
float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float r = length(vP), h = exp(-r * r * 5.0) * smoothstep(1.0, 0.6, r) * uHalo;
  vec3 c = mix(vec3(0.42, 0.37, 0.36), vec3(0.8, 0.06, 0.12), uWarm) * h;
  // A speck of grain, or the faint glow shows as rings.
  c = max(c + (grain(gl_FragCoord.xy) - 0.5) / 255.0 * step(0.0005, uHalo), 0.0);
  oColour = vec4(c, max(c.r, max(c.g, c.b)));
}`;

export const CRISP_FRAGMENT = `${HEAD}
in vec2 vP;
out vec4 oColour;
uniform sampler2D uDrawn;
uniform float uSide;
vec4 at(vec2 p, vec2 by) { return texture(uDrawn, p + by / uSide); }
void main() {
  // Four fine points make each screen point, then edges are sharpened, never past what is
  // already around them.
  vec2 p = vP * 0.5 + 0.5;
  vec4 c = (at(p, vec2(-0.25, -0.25)) + at(p, vec2(0.25, -0.25))
    + at(p, vec2(-0.25, 0.25)) + at(p, vec2(0.25, 0.25))) * 0.25;
  vec4 n = at(p, vec2(0, 1)), s = at(p, vec2(0, -1)), e = at(p, vec2(1, 0)), w = at(p, vec2(-1, 0));
  vec4 low = min(c, min(min(n, s), min(e, w))), high = max(c, max(max(n, s), max(e, w)));
  oColour = clamp(c + (c - (n + s + e + w) * 0.25) * 0.7, low, high);
  oColour.a = max(oColour.a, max(oColour.r, max(oColour.g, oColour.b)));
}`;

export const HOOP_VERTEX = `${HEAD}
in vec3 aAt, aOut;
in vec2 aOn;
uniform mat3 uTurn;
uniform float uRoll, uScale, uNear;
uniform vec3 uSpot;
out vec3 vP, vN, vAlong;
out vec2 vOn;
out float vFace;
void main() {
  float c = cos(uRoll), s = sin(uRoll);
  mat3 roll = mat3(c, s, 0, -s, c, 0, 0, 0, 1);
  vec3 at = roll * aAt, p = uTurn * (at + uSpot) * uScale;
  p.z += uNear;
  vP = p;
  vN = uTurn * roll * aOut;
  vAlong = uTurn * vec3(-at.y, at.x, 0.0);
  vOn = aOn;
  vFace = step(0.9, abs(aOut.z));
  gl_Position = vec4(p.xy * 5.2, -p.z, 5.2 - p.z);
}`;

export const HOOP_FRAGMENT = `${HEAD}
in vec3 vP, vN, vAlong;
in vec2 vOn;
in float vFace;
out vec4 oColour;
uniform float uWarm, uGlow, uKey, uTicks, uRuby, uLevel;
uniform vec2 uEdge;
${ROOM}
float brushed(vec3 along, vec3 v, vec3 from, float tight) {
  float x = dot(along, normalize(from + v));
  return pow(sqrt(max(0.0, 1.0 - x * x)), tight);
}
void main() {
  vec3 n = normalize(vN), v = normalize(vec3(0, 0, 5.2) - vP);
  if (dot(n, v) < 0.0) n = -n;
  vec3 r = reflect(-v, n), seen = room(r), c;
  float nv = max(dot(n, v), 0.0), edge = pow(1.0 - nv, 4.0);
  float dif = max(dot(n, normalize(vec3(-0.4, 0.8, 0.55))), 0.0);
  if (uRuby > 0.5) {
    c = vec3(0.42, 0.008, 0.03) * (0.35 + dif) * uKey * 1.3;
    c += vec3(1.0, 0.07, 0.12) * pow(nv, 2.5) * (0.16 + 0.95 * uLevel) + seen * (0.12 + edge) * uKey;
  } else {
    // Turned on a lathe: the light lies across the grain in wedges that stay put while it turns.
    vec3 along = normalize(vAlong);
    float grain = brushed(along, v, vec3(-0.75, 0.75, 0.35), 34.0) * 0.8
      + brushed(along, v, vec3(0.9, 0.25, 0.35), 60.0) * 0.45;
    c = IVORY * mix(seen * 0.95 + dif * dif * 0.3, seen * 0.55 + grain * 0.62 + 0.085, vFace);
    c += seen * edge * 0.5;
    if (uTicks > 0.5 && vFace > 0.5) {
      float x = vOn.x / 6.2831853 * uTicks, wide = fwidth(x), at = abs(fract(x + 0.5) - 0.5);
      float big = step(abs(mod(floor(x + 0.5), 5.0)), 0.5);
      float across = (vOn.y - uEdge.x) / (uEdge.y - uEdge.x);
      float cut = smoothstep(wide * 1.5 + 0.10, 0.10, at)
        * smoothstep(0.0, 0.08, across - mix(0.52, 0.2, big)) * smoothstep(0.0, 0.08, 0.86 - across);
      c *= 1.0 - 0.9 * cut;
    }
    c *= uKey;
    vec3 to = vec3(0.0, 0.0, 0.10) - vP;
    float far = length(to);
    to /= far;
    float face = max(dot(n, to), 0.0), shine = pow(max(dot(r, to), 0.0), 9.0);
    c += light() * (face * 0.42 + shine * 1.1) * uGlow / (0.35 + far * far * 2.2);
  }
  c *= mix(0.42, 1.0, smoothstep(-0.32, 0.12, vP.z));
  oColour = vec4(film(c), 1.0);
}`;

export const CHISEL_VERTEX = `${HEAD}
in vec2 aAt;
uniform mat3 uTurn;
uniform vec2 uHalf;
uniform float uNear, uLayers, uDeep;
uniform vec3 uMove;
out vec2 vT;
out vec3 vP;
out float vTop;
void main() {
  float k = float(gl_InstanceID) / (uLayers - 1.0);
  vTop = step(0.999, k);
  vec3 p = uTurn * vec3(aAt * uHalf, (k - 1.0) * uDeep) + uTurn * uMove;
  p.z += uNear;
  vP = p;
  vT = vec2(aAt.x, -aAt.y) * 0.5 + 0.5;
  gl_Position = vec4(p.xy * 5.2, -p.z, 5.2 - p.z);
}`;

// The numbers in q are the mark's own pixels (chisel.ts).
export const CHISEL_FRAGMENT = `${HEAD}
in vec2 vT;
in vec3 vP;
in float vTop;
out vec4 oColour;
uniform sampler2D uMark;
uniform mat3 uTurn;
uniform float uWarm, uGlow, uKey, uShow, uPart, uFlow[17];
uniform vec2 uPixels;
${ROOM}
float flow(float x) {
  x = clamp(x, 0.0, 1.0) * 16.0;
  int i = int(floor(x));
  return mix(uFlow[clamp(i, 0, 16)], uFlow[clamp(i + 1, 0, 16)], fract(x));
}
void main() {
  // The parts overlap a hair, so the closed mark has no seams.
  vec4 m = texture(uMark, vT, -1.0);
  vec2 q = vT * uPixels - 12.0;
  bool top = m.a > 0.5;
  float slant = 143.5 - 1.134 * (q.x - 180.0) - q.y, d = (m.b - 0.5) * 56.0;
  if (top != (uPart < 0.5)) discard;
  if (uPart > 3.5) d = min(d, min(q.x - 151.5, -slant));
  else if (uPart > 2.5) d = min(d, min(q.x - 151.5, slant));
  else if (uPart > 1.5) d = min(d, min(q.x - 114.5, 153.5 - q.x));
  else if (uPart > 0.5) d = min(d, 116.5 - q.x);
  float pixel = max(fwidth(q.x) + fwidth(q.y), 0.01);
  float cover = clamp(d / pixel * 1.4 + 0.5, 0.0, 1.0);
  if (cover < 0.02) discard;

  float lit = flow(top ? (m.a - 0.5) * 0.9 : 0.42 + m.a * 1.25) * uWarm;
  lit = smoothstep(0.34, 0.84, lit);
  // Where the ruby lies when shut, and when open.
  vec2 seam = uPart < 0.5 ? vec2(11.0, 6.8)
    : uPart < 1.5 ? vec2(12.0, 7.2) : uPart < 3.5 ? vec2(15.0, 9.6) : vec2(28.0, 21.5);
  vec3 ivory = vec3(0.98, 0.945, 0.925), c;
  if (vTop > 0.5) {
    vec3 n = normalize(uTurn * normalize(vec3((m.rg - 0.5) * 2.4, 1.0)));
    vec3 v = normalize(vec3(0, 0, 5.2) - vP);
    float dif = max(dot(n, normalize(vec3(-0.5, 0.75, 0.62))), 0.0);
    c = ivory * (0.16 + 1.2 * dif * dif + 0.34 * dif) + room(reflect(-v, n)) * 0.5;
    c = c * uKey * 1.8 + light() * max(dot(n, normalize(vec3(0.35, -0.9, 0.1))), 0.0) * uGlow * 0.6;
    // A slit opens down the middle of each stroke on a line of ruby, and her voice runs along it.
    float into = d - mix(seam.x, seam.y, smoothstep(0.0, 0.9, uWarm));
    float open = smoothstep(0.02, 0.2, uWarm);
    float slit = clamp(into / (pixel * 0.7) + 0.5, 0.0, 1.0) * open, heart = smoothstep(0.0, 3.5, into);
    vec3 ruby = mix(vec3(0.20, 0.004, 0.012), vec3(0.42, 0.010, 0.03), heart) * uKey
      + vec3(1.7, 0.05, 0.085) * lit * (0.35 + 0.65 * heart)
      + vec3(0.5, 0.32, 0.28) * pow(lit, 3.0) * heart;
    c = mix(c * (1.0 - 0.35 * smoothstep(-2.5, 0.0, into) * open), ruby, slit);
  } else {
    // Dark sides, so the face stands clear of them.
    c = ivory * mix(0.17, 0.07, uWarm) * uKey + light() * (uGlow * 0.07 + lit * 0.12);
  }
  float a = cover * uShow;
  oColour = vec4(film(c) * a, a);
}`;
