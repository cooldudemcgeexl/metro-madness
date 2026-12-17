// Where a run's direction markers go: arrows along its legs, U-turns where it doubles back, and
// the heading it leaves the start on. Shared by the map and the SVG export. `k` is world units per
// pixel; the sizes below are in pixels.
import type { Common } from "../data/types.ts";
import {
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
