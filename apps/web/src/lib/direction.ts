// Where a run's markers go: arrows along its legs, U-turns where it doubles back, the heading it
// leaves the start on, and a walker by each walk. Shared by the map and the SVG export. `k` is world
// units per pixel; the sizes below are in pixels.
import type { Common } from "../data/types.ts";
import {
  Measured,
  arrowMarks,
  endHeading,
  joinLegs,
  px,
  segPoints,
  turnarounds,
  type ArrowMark,
  type XY,
} from "./geo.ts";
import type { OkPlan } from "./plan.ts";

// Direction arrows: gap between arrows, and how far right of the line they sit.
const ARROW_SPACING = 90;
const ARROW_OFFSET = 8.5;
// Turnarounds: how far either side of a bend to judge the heading. A turn within HUB_NEAR of a
// center (a bus looping round the center's bays, say) counts as a turn at the center, and is
// drawn TURN_CLEAR past it, which puts the whole U (12px deep) beyond the numbered marker (about
// 9.5px in radius).
const TURN_SPAN = 14;
const HUB_NEAR = 30;
const TURN_CLEAR = 23;
// A turn away from any center is dropped if it is this close to a center that has a U: it is
// the same visit's bus looping round the area.
const LOOP_NEAR = 45;
// For keeping a U-turn off neighboring centers: the U fits in a circle this big, centered this
// far back from its tip, and a marker in one this big. Tried angles are off the way in, in degrees.
const TURN_R = 6.5;
const TURN_MID = 6;
const MARKER_R = 10;
const TURN_TRIES = [0, 35, -35, 70, -70, 105, -105, 140, -140];
// How far along the first leg to judge the heading the run leaves on.
const START_SPAN = 16;
// Walks: the walker badge's radius, how far from its walk it may sit and at what angles off the
// walk's heading (left of travel first: the direction arrows keep right), and how close two walks'
// middles can be before they share one badge.
const WALK_R = 7.5;
const WALK_GAPS = [13, 22, 32];
const WALK_TRIES = [-90, 90, -45, -135, 45, 135, 0, 180];
const WALK_MERGE = 18;

export interface Leg {
  pts: XY[];
  walk: boolean;
}

/**
 * A plan's legs as map points (waits dropped), and the whole run joined into one line. Where the
 * run changes between two stops without a walk of its own (platforms of one station, say), a
 * short walk joins them, so the line has no breaks.
 */
export function planLegs(common: Common, plan: OkPlan): { legs: Leg[]; route: XY[] } {
  const legs: Leg[] = [];
  for (const segment of plan.x.segments) {
    if (segment.kind === "wait") continue;
    const pts = segPoints(common, segment);
    const last = legs.at(-1)?.pts.at(-1);
    if (last && pts[0] && (last[0] !== pts[0][0] || last[1] !== pts[0][1])) {
      legs.push({ pts: [last, pts[0]], walk: true });
    }
    legs.push({ pts, walk: segment.kind === "walk" });
  }
  return { legs, route: joinLegs(legs.map((leg) => leg.pts)) };
}

export const hubPoints = (common: Common): XY[] => common.hubs.map((h) => px(h.lat, h.lon));

/** Arrows beside each leg, pointing the way of travel. */
export function legArrows(legs: Leg[], k: number): ArrowMark[] {
  return legs.flatMap((leg) =>
    arrowMarks(leg.pts, ARROW_SPACING * k, ARROW_OFFSET * k, ARROW_SPACING * k * 0.4),
  );
}

/** The heading the run leaves its start on, or null if it doesn't go anywhere. */
export const startHeading = (route: XY[], k: number) => endHeading(route, "start", START_SPAN * k);

/**
 * U-turns where the route doubles back. One at a center is set out beyond the center's marker,
 * along the way the run came in if that is clear of other centers, else at the nearest angle round
 * the center that is.
 */
export function placeTurns(route: XY[], hubs: XY[], k: number): ArrowMark[] {
  const out: ArrowMark[] = [];
  const loose: ArrowMark[] = [];
  const turnedAt = new Set<number>();
  let lastHub = -1;
  for (const t of turnarounds(route, TURN_SPAN * k)) {
    let near = -1;
    let best = HUB_NEAR * k;
    hubs.forEach((h, i) => {
      const d = Math.hypot(h[0] - t.x, h[1] - t.y);
      if (d < best) [near, best] = [i, d];
    });
    // Loops round a center's bays can read as several turns: show one U there.
    if (near >= 0 && near === lastHub) continue;
    lastHub = near;
    if (near < 0) {
      loose.push(t);
      continue;
    }
    turnedAt.add(near);
    const [hx, hy] = hubs[near];
    const at = (angle: number): ArrowMark => {
      const r = (angle * Math.PI) / 180;
      return { x: hx + Math.cos(r) * TURN_CLEAR * k, y: hy + Math.sin(r) * TURN_CLEAR * k, angle };
    };
    const clear = (m: ArrowMark) => {
      const r = (m.angle * Math.PI) / 180;
      const midX = m.x - Math.cos(r) * TURN_MID * k;
      const midY = m.y - Math.sin(r) * TURN_MID * k;
      return hubs.every(([x, y]) => Math.hypot(x - midX, y - midY) >= (TURN_R + MARKER_R) * k);
    };
    const tries = TURN_TRIES.map((d) => at(t.angle + d));
    out.push(tries.find(clear) ?? tries[0]);
  }
  for (const t of loose) {
    const nearTurn = [...turnedAt].some(
      (i) => Math.hypot(hubs[i][0] - t.x, hubs[i][1] - t.y) < LOOP_NEAR * k,
    );
    if (!nearTurn) out.push(t);
  }
  // Two U's on top of each other say no more than one.
  return out.filter(
    (m, i) => !out.slice(0, i).some((o) => Math.hypot(o.x - m.x, o.y - m.y) < TURN_R * 2 * k),
  );
}

/** A circle a marker must keep out of, in world units. */
export interface Keepout {
  x: number;
  y: number;
  r: number;
}

/** Where the start ring, finish flag and U-turns sit, for keeping walkers off them. */
export function glyphKeepouts(
  start: XY | undefined,
  finish: XY | undefined,
  turns: ArrowMark[],
  k: number,
): Keepout[] {
  const out: Keepout[] = turns.map((t) => {
    const r = (t.angle * Math.PI) / 180;
    return {
      x: t.x - Math.cos(r) * TURN_MID * k,
      y: t.y - Math.sin(r) * TURN_MID * k,
      r: TURN_R * k,
    };
  });
  if (start) out.push({ x: start[0], y: start[1], r: 15 * k });
  // the flag flies up and to the left of its pole
  if (finish) out.push({ x: finish[0] - 8 * k, y: finish[1] - 17 * k, r: 11 * k });
  return out;
}

/** A walker badge: where it goes, and whether it faces left (the walk heads that way). */
export interface WalkMark {
  x: number;
  y: number;
  left: boolean;
}

/**
 * A walker beside each walk, set off to the side so it doesn't hide the walk or a center's marker.
 * Walks whose middles are close together (a change of platforms then a walk to a bus stop, say)
 * share one.
 */
export function placeWalks(legs: Leg[], hubs: XY[], k: number, keepouts: Keepout[] = []) {
  const out: WalkMark[] = [];
  const middles: XY[] = [];
  for (const leg of legs) {
    if (!leg.walk || leg.pts.length < 2) continue;
    const line = new Measured(leg.pts);
    const [mx, my] = line.at(line.total / 2);
    if (middles.some(([x, y]) => Math.hypot(x - mx, y - my) < WALK_MERGE * k)) continue;
    middles.push([mx, my]);
    const [x0, y0] = leg.pts[0];
    const [x1, y1] = leg.pts[leg.pts.length - 1];
    const heading = x1 === x0 && y1 === y0 ? 0 : Math.atan2(y1 - y0, x1 - x0);
    const clear = (x: number, y: number) =>
      hubs.every(([hx, hy]) => Math.hypot(hx - x, hy - y) >= (MARKER_R + WALK_R) * k) &&
      out.every((o) => Math.hypot(o.x - x, o.y - y) >= (WALK_R * 2 + 1) * k) &&
      keepouts.every((c) => Math.hypot(c.x - x, c.y - y) >= c.r + WALK_R * k);
    const tries = WALK_GAPS.flatMap((gap) =>
      WALK_TRIES.map((deg): XY => {
        const a = heading + (deg * Math.PI) / 180;
        return [mx + Math.cos(a) * gap * k, my + Math.sin(a) * gap * k];
      }),
    );
    const [x, y] = tries.find(([tx, ty]) => clear(tx, ty)) ?? tries[0];
    out.push({ x, y, left: x1 < x0 });
  }
  return out;
}

/**
 * A walk's dots, as a stroke-dasharray in pixels: a dot at each end and evenly between, about
 * `spacing` apart. There is always at least one between: the end dots sit under the rides' round
 * ends, so a short walk would otherwise look like a gap in the line.
 */
export function walkDots(leg: Leg, k: number, spacing: number): string {
  const length = new Measured(leg.pts).total / k;
  const gaps = Math.max(2, Math.round(length / spacing));
  // a hair short, so rounding never loses the dot at the far end
  return `0 ${Math.max(0.01, (length / gaps) * 0.9999).toFixed(3)}`;
}
