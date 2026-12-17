// Map projection and path helpers. World units are ~1/1000 of a degree, equirectangular around St. Louis.
import type { Common } from "../data/types.ts";
import type { Place, Segment } from "@metro-madness/router";

export type XY = [number, number];

export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PROJ_K = Math.cos((38.63 * Math.PI) / 180);
export const px = (lat: number, lon: number): XY => [
  (lon + 90.3) * PROJ_K * 1000,
  (38.65 - lat) * 1000,
];

export function refXY(C: Common, ref: Place): XY {
  if ("hub" in ref) {
    const h = C.hubs[ref.hub];
    return px(h.lat, h.lon);
  }
  const s = C.stops[ref.stop];
  return px(s[1], s[2]);
}

/**
 * Geometry of a ride along its route shape (clipped to the boarded section and run on to the
 * stops at either end, which sit a little off the shape), or a straight line.
 */
export function segPoints(C: Common, segment: Segment): XY[] {
  if (segment.kind === "wait") return [];
  const from = refXY(C, segment.from);
  const to = refXY(C, segment.to);
  const shape = segment.kind === "ride" ? C.shapes[segment.shapeIndex] : undefined;
  if (segment.kind === "ride" && shape && segment.shapeEnd > segment.shapeStart) {
    const points: XY[] = [];
    shape.sourceIndices.forEach((sourceIndex, pointIndex) => {
      if (sourceIndex >= segment.shapeStart && sourceIndex <= segment.shapeEnd) {
        points.push(px(...shape.points[pointIndex]));
      }
    });
    if (points.length >= 2) {
      if (!samePoint(points[0], from)) points.unshift(from);
      if (!samePoint(points[points.length - 1], to)) points.push(to);
      return points;
    }
  }
  return [from, to];
}

const samePoint = (a: XY, b: XY) => a[0] === b[0] && a[1] === b[1];

export const pathD = (pts: XY[]) =>
  pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join("");

/** A view box framing every center at the given aspect ratio. */
export function fitView(C: Common, aspect: number): ViewBox {
  const pts = C.hubs.map((h) => px(h.lat, h.lon));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  let x0 = Math.min(...xs);
  let x1 = Math.max(...xs);
  let y0 = Math.min(...ys);
  let y1 = Math.max(...ys);
  const padX = (x1 - x0) * 0.06 + 6;
  const padY = (y1 - y0) * 0.1 + 6;
  x0 -= padX;
  x1 += padX;
  y0 -= padY;
  y1 += padY;
  let w = x1 - x0;
  let h = y1 - y0;
  const ar = aspect || 1.6;
  if (w / h < ar) {
    const nw = h * ar;
    x0 -= (nw - w) / 2;
    w = nw;
  } else {
    const nh = w / ar;
    y0 -= (nh - h) / 2;
    h = nh;
  }
  return { x: x0, y: y0, w, h };
}

export interface ArrowMark {
  x: number;
  y: number;
  /** Direction of travel, degrees clockwise from +x (SVG rotate). */
  angle: number;
}

/**
 * Points along a polyline, every `spacing` world units (the first half a spacing in), each set
 * `offset` units to the right of the direction of travel and facing along it. A line shorter
 * than one spacing gets one mark at its middle, unless it is shorter than `minLength`.
 */
export function arrowMarks(
  pts: XY[],
  spacing: number,
  offset: number,
  minLength: number,
): ArrowMark[] {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  if (!(spacing > 0) || total < minLength) return [];
  const count = Math.max(1, Math.floor(total / spacing));
  // Center the marks on the line so both ends get the same margin.
  const first = (total - (count - 1) * spacing) / 2;
  const marks: ArrowMark[] = [];
  let next = first;
  let walked = 0;
  for (let i = 1; i < pts.length && marks.length < count; i++) {
    const [x0, y0] = pts[i - 1];
    const dx = pts[i][0] - x0;
    const dy = pts[i][1] - y0;
    const len = Math.hypot(dx, dy);
    if (!len) continue;
    while (next <= walked + len && marks.length < count) {
      const t = (next - walked) / len;
      const ux = dx / len;
      const uy = dy / len;
      // y points down, so (-uy, ux) is the right-hand side of travel
      marks.push({
        x: x0 + dx * t - uy * offset,
        y: y0 + dy * t + ux * offset,
        angle: (Math.atan2(dy, dx) * 180) / Math.PI,
      });
      next += spacing;
    }
    walked += len;
  }
  return marks;
}

/** A polyline measured by distance along it, for sampling points and headings. */
export class Measured {
  readonly cum: number[] = [0];
  readonly total: number;
  constructor(readonly pts: XY[]) {
    for (let i = 1; i < pts.length; i++) {
      this.cum.push(
        this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]),
      );
    }
    this.total = this.cum[this.cum.length - 1] ?? 0;
  }
  /** The point `s` units along the line, clamped to its ends. */
  at(s: number): XY {
    const { cum, pts } = this;
    if (s <= 0) return pts[0];
    if (s >= this.total) return pts[pts.length - 1];
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const len = cum[hi] - cum[lo];
    const t = len ? (s - cum[lo]) / len : 0;
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
  }
}

const angleOf = (from: XY, to: XY) =>
  (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;

/** Joins legs into one line, dropping repeated points where one leg ends and the next begins. */
export function joinLegs(legs: XY[][]): XY[] {
  const out: XY[] = [];
  for (const leg of legs) {
    for (const p of leg) {
      const last = out[out.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
    }
  }
  return out;
}

/**
 * Heading in degrees (as arrowMarks) leaving the start of the line, or arriving at its end,
 * judged over the first or last `span` units so a kink at the stop doesn't set it.
 */
export function endHeading(pts: XY[], end: "start" | "finish", span: number): number | null {
  const m = new Measured(pts);
  if (!(m.total > 0)) return null;
  return end === "start"
    ? angleOf(pts[0], m.at(Math.min(span, m.total)))
    : angleOf(m.at(Math.max(0, m.total - span)), pts[pts.length - 1]);
}

/**
 * Places where the line doubles back: heading in over the last `span` units and out over the
 * next `span` differ by at least `minTurn` degrees. Measured in screen-sized units, so a loop too
 * small to see at this zoom counts as a turnaround. `angle` is the heading coming in.
 */
export function turnarounds(pts: XY[], span: number, minTurn = 140): ArrowMark[] {
  const m = new Measured(pts);
  if (!(span > 0) || m.total < span) return [];
  const maxCos = Math.cos((minTurn * Math.PI) / 180);
  const found: ArrowMark[] = [];
  let best: { i: number; cos: number; s: number } | null = null;
  const flush = () => {
    if (!best) return;
    const p = pts[best.i];
    found.push({ x: p[0], y: p[1], angle: angleOf(m.at(best.s - span), p) });
    best = null;
  };
  for (let i = 1; i < pts.length - 1; i++) {
    const s = m.cum[i];
    // a cluster of sharp vertices within one span is one turn: keep its sharpest vertex
    if (best && s - best.s > span) flush();
    const p = pts[i];
    const a = m.at(s - span);
    const b = m.at(s + span);
    const ax = p[0] - a[0];
    const ay = p[1] - a[1];
    const bx = b[0] - p[0];
    const by = b[1] - p[1];
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la < span * 0.5 || lb < span * 0.5) continue;
    const cos = (ax * bx + ay * by) / (la * lb);
    if (cos <= maxCos && (!best || cos < best.cos)) best = { i, cos, s };
  }
  flush();
  return found;
}
