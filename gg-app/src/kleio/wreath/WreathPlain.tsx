// The wreath without WebGL: the same leaves and rings laid flat. It doesn't move, so it never
// passes for a measured voice; its colours alone tell the moods apart (wreath.css).

import type { OrbMood } from "../VoiceOrb";
import { HOOPS, laurel, type Leaf } from "./shapes";

/** The picture's middle to its edge, in the wreath's own units (scene.ts draws the same reach). */
const REACH = 1.08;
const RADIUS = 0.7;
const DEGREES = 180 / Math.PI;
const round = (n: number): number => Math.round(n * 1000) / 1000;

/** A leaf lying along x from its stalk, 1 long. */
const BLADE = "M0 0C.2-.17 .55-.2 1 0C.55.2 .2.17 0 0Z";

function place({ along, side, kind, size, chance }: Leaf): string {
  // Up is negative here, so angles are the shader's turned over.
  const at = -Math.PI / 2 + side * (-0.02 + along * 2.72);
  const lean = at + side * (Math.PI / 2 - kind * (0.5 + 0.16 * chance[1]));
  const x = round(Math.cos(at) * RADIUS);
  const y = round(-Math.sin(at) * RADIUS);
  return `translate(${x} ${y}) rotate(${round(-lean * DEGREES)}) scale(${round(size)})`;
}

const LEAVES = laurel()
  .filter((leaf) => leaf.kind !== 2)
  .map((leaf) => ({ place: place(leaf), shade: round(0.55 + 0.45 * leaf.chance[1]) }));

const [OUTER, MIDDLE, INNER] = HOOPS.map(({ from, to }) => ({
  r: round(((from + to) / 2) * 0.94),
  wide: round((to - from) * 0.94),
}));
const HIGH = round((OUTER.r + MIDDLE.r) / 2);
const ACROSS = round((MIDDLE.r + INNER.r) / 2);
const RUBIES = [
  [0, -HIGH],
  [0, HIGH],
  [-ACROSS, 0],
  [ACROSS, 0],
] as const;

export function WreathPlain({ mood }: { readonly mood: OrbMood }): React.ReactElement {
  return (
    <svg
      className="rf-wreath-plain"
      data-mood={mood}
      viewBox={`${-REACH} ${-REACH} ${REACH * 2} ${REACH * 2}`}
    >
      <g className="rf-wreath-leaves">
        {LEAVES.map((leaf) => (
          <path key={leaf.place} d={BLADE} transform={leaf.place} opacity={leaf.shade} />
        ))}
      </g>
      <g className="rf-wreath-rings">
        {[OUTER, MIDDLE, INNER].map(({ r, wide }) => (
          <circle key={r} r={r} strokeWidth={wide} />
        ))}
      </g>
      <g className="rf-wreath-rubies">
        {RUBIES.map(([x, y]) => (
          <circle key={`${x} ${y}`} cx={x} cy={y} r={0.016} />
        ))}
      </g>
    </svg>
  );
}
