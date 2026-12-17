// Direction glyphs, drawn in pixels around the origin with +x the way of travel. Place them with
// `place()`. Each takes the route's color and a halo color (the map's background) that keeps it
// readable over streets and other routes. Shared by the map and the SVG export.
import type { XY } from "../lib/geo.ts";

const SURFACE = "var(--surface)";

/** Moves a glyph to (x, y), turns it to `angle` degrees and scales its pixels by `k`. */
export const place = (x: number, y: number, k = 1, angle = 0) =>
  `translate(${x} ${y})${angle ? ` rotate(${angle})` : ""}${k === 1 ? "" : ` scale(${k})`}`;

interface GlyphProps {
  color: string;
  halo?: string;
}

/** A notched arrowhead 10px long. */
export function ArrowGlyph({ color, halo = SURFACE }: GlyphProps) {
  return (
    <path
      d="M5,0 L-5,-4.5 L-2.5,0 L-5,4.5 Z"
      fill={color}
      stroke={halo}
      strokeWidth={1.2}
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
      paintOrder="stroke"
    />
  );
}

/** A line in the route's color over a wider halo. */
function Haloed({ d, color, halo, width = 2 }: GlyphProps & { d: string; width?: number }) {
  const common = {
    d,
    fill: "none",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    vectorEffect: "non-scaling-stroke",
  } as const;
  return (
    <>
      <path {...common} stroke={halo} strokeWidth={width + 2.5} />
      <path {...common} stroke={color} strokeWidth={width} />
    </>
  );
}

/**
 * A U-turn whose far end sits at the origin: in along the right-hand arm (+y), round, and back
 * out along the left (-y), matching the side the direction arrows keep to.
 */
export function TurnGlyph({ color, halo = SURFACE }: GlyphProps) {
  return (
    <>
      <Haloed
        d="M-11,4.5 L-4.5,4.5 A4.5,4.5 0 0 0 -4.5,-4.5 L-7.5,-4.5"
        color={color}
        halo={halo}
      />
      <path
        d="M-12,-4.5 L-7,-8.5 L-7,-0.5 Z"
        fill={color}
        stroke={halo}
        strokeWidth={1.2}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        paintOrder="stroke"
      />
    </>
  );
}

/** A ring around the start center with a pointer the way the run leaves it. */
export function StartGlyph({ color, halo = SURFACE, pointer }: GlyphProps & { pointer: boolean }) {
  return (
    <>
      <circle r={12} fill="none" stroke={halo} strokeWidth={5} vectorEffect="non-scaling-stroke" />
      <circle
        r={12}
        fill="none"
        stroke={color}
        strokeWidth={2.5}
        vectorEffect="non-scaling-stroke"
      />
      {pointer && (
        <path
          d="M25,0 L11.5,-8 L14,0 L11.5,8 Z"
          fill={color}
          stroke={halo}
          strokeWidth={2.5}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          paintOrder="stroke"
        />
      )}
    </>
  );
}

// 3 x 2 checks of the finish flag, flying up and to the left of the pole so the center's
// label (up and to the right) stays clear.
const FLAG_CELLS: XY[] = [
  [-15, -25],
  [-5, -25],
  [-10, -20],
];

/** A checkered flag planted at the finish center. */
export function FinishGlyph({ color, halo = SURFACE }: GlyphProps) {
  return (
    <>
      <Haloed d="M0,0 L0,-25" color={color} halo={halo} width={1.8} />
      <rect
        x={-15}
        y={-25}
        width={15}
        height={10}
        fill={halo}
        stroke={color}
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      {FLAG_CELLS.map(([x, y]) => (
        <rect key={`${x},${y}`} x={x} y={y} width={5} height={5} fill={color} />
      ))}
    </>
  );
}

/**
 * A walker in a round badge, 15px across, facing right (`left` mirrors it). Marks a walk between
 * stops.
 */
export function WalkGlyph({
  color,
  halo = SURFACE,
  left = false,
}: GlyphProps & { left?: boolean }) {
  return (
    <>
      <circle
        r={7.5}
        fill={halo}
        stroke={color}
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <g transform={left ? "scale(-1 1)" : undefined}>
        <circle cx={0.9} cy={-4} r={1.45} fill={color} />
        <path
          d="M0.4,-2.1 L-0.6,1.4 M-0.6,1.4 L-2.5,4.7 M-0.6,1.4 L0.9,2.7 L1.5,4.9 M0.3,-1.8 L-1.4,-0.7 L-2.3,0.9 M0.3,-1.8 L1.5,-0.4 L2.8,0.1"
          fill="none"
          stroke={color}
          strokeWidth={1.4}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </>
  );
}
