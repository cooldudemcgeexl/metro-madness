import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Common } from "../data/types.ts";
import { useElementSize } from "../hooks/useElementSize.ts";
import { useShownPlans } from "../hooks/useShownPlans.ts";
import { fmt, fmtS } from "../lib/format.ts";
import {
  arrowMarks,
  endHeading,
  type ArrowMark,
  fitView,
  joinLegs,
  pathD,
  px,
  segPoints,
  turnarounds,
  type ViewBox,
  type XY,
} from "../lib/geo.ts";
import type { Visit } from "@metro-madness/router";
import { hubTitle, planName, reqHubs, shortName, type OkPlan } from "../lib/plan.ts";
import { slotColor, useAppStore, usePlanColor } from "../store/useAppStore.ts";
import { useTooltip } from "../store/useTooltip.ts";
import { Panel } from "./Panel.tsx";
import { cx, focusRing, note } from "./ui.tsx";

const zoomButton = cx(
  "size-8 rounded-md border border-line bg-surface font-bold text-ink",
  focusRing,
);

const MIN_W = 8;

// Direction arrows, in screen pixels: gap between arrows, and how far right of the line they sit.
const ARROW_SPACING = 90;
const ARROW_OFFSET = 8.5;
const ARROWS_KEY = "tcr-map-arrows";
// Turnarounds: how far either side of a bend to judge the heading. A turn within HUB_NEAR of a
// center is drawn TURN_CLEAR past the center, which puts the whole U (12px deep) beyond the
// numbered marker (about 9.5px in radius).
const TURN_SPAN = 14;
const HUB_NEAR = 12;
const TURN_CLEAR = 23;
// For keeping a U-turn off neighboring centers: the U fits in a circle this big, centered this
// far back from its tip, and a marker in one this big. Tried angles are off the way in, in degrees.
const TURN_R = 6.5;
const TURN_MID = 6;
const MARKER_R = 10;
const TURN_TRIES = [0, 35, -35, 70, -70, 105, -105, 140, -140];

function readArrowsPref(): boolean {
  try {
    return localStorage.getItem(ARROWS_KEY) === "1";
  } catch {
    return false;
  }
}

export function MapPanel() {
  const common = useAppStore((s) => s.common);
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const { width: boxW, height: boxH } = useElementSize(boxRef);
  const [vb, setVb] = useState<ViewBox | null>(null);
  const homeRef = useRef<ViewBox | null>(null);
  const [arrows, setArrows] = useState(readArrowsPref);
  const toggleArrows = () =>
    setArrows((on) => {
      try {
        localStorage.setItem(ARROWS_KEY, on ? "0" : "1");
      } catch {
        // Storage blocked: the choice lasts until the page reloads.
      }
      return !on;
    });

  const fit = useCallback(() => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!common || !box || !box.width) return;
    const v = fitView(common, box.width / box.height);
    homeRef.current = v;
    setVb(v);
  }, [common]);

  // Frame the centers on load (not on resize or selection changes, to keep the user's view).
  const hasSize = boxW > 0;
  useEffect(() => {
    if (hasSize) fit();
  }, [fit, hasSize]);

  // When the box changes size (window, column or panel resize), keep the view's center and scale
  // and show more or less of the map, rather than letterboxing the old view.
  const lastBox = useRef<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const prev = lastBox.current;
    lastBox.current = boxW && boxH ? { w: boxW, h: boxH } : null;
    if (!prev || !boxW || !boxH || (prev.w === boxW && prev.h === boxH)) return;
    setVb((v) => {
      if (!v) return v;
      const k = Math.max(v.w / prev.w, v.h / prev.h); // world units per pixel, as drawn
      const w = boxW * k;
      const h = boxH * k;
      return { x: v.x + (v.w - w) / 2, y: v.y + (v.h - h) / 2, w, h };
    });
  }, [boxW, boxH]);

  const zoomAt = useCallback((f: number, clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const home = homeRef.current;
    if (!svg || !home) return;
    const b = svg.getBoundingClientRect();
    setVb((v) => {
      if (!v) return v;
      const wx = v.x + ((clientX - b.left) / b.width) * v.w;
      const wy = v.y + ((clientY - b.top) / b.height) * v.h;
      const nw = Math.min(Math.max(v.w * f, MIN_W), home.w * 3);
      const ff = nw / v.w;
      return { x: wx - (wx - v.x) * ff, y: wy - (wy - v.y) * ff, w: v.w * ff, h: v.h * ff };
    });
  }, []);

  const zoomCenter = (f: number) => {
    const b = svgRef.current?.getBoundingClientRect();
    if (b) zoomAt(f, b.left + b.width / 2, b.top + b.height / 2);
  };

  // ctrl/cmd + wheel zooms. Needs a non-passive listener to stop the page zooming.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAt(Math.exp(e.deltaY * 0.01), e.clientX, e.clientY);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // drag to pan, two-finger pinch to zoom
  const pointers = useRef(new Map<number, [number, number]>());
  const drag = useRef<{ x: number; y: number; vb: ViewBox } | null>(null);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointers.current.size === 1 && vb) drag.current = { x: e.clientX, y: e.clientY, vb };
    setDragging(true);
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    if (!prev) return;
    ps.set(e.pointerId, [e.clientX, e.clientY]);
    if (ps.size === 2) {
      const [a, b] = [...ps.values()];
      const other = [...ps.entries()].find(([k]) => k !== e.pointerId)![1];
      const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]);
      const d1 = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (d0 > 0 && d1 > 0) zoomAt(d0 / d1, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      drag.current = null;
      return;
    }
    const d = drag.current;
    if (!d) return;
    const bb = e.currentTarget.getBoundingClientRect();
    setVb(
      (v) =>
        v && {
          ...v,
          x: d.vb.x - ((e.clientX - d.x) / bb.width) * v.w,
          y: d.vb.y - ((e.clientY - d.y) / bb.height) * v.h,
        },
    );
  };
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (!pointers.current.size) {
      drag.current = null;
      setDragging(false);
    }
  };

  // world units per screen pixel, so hub markers and labels keep a constant on-screen size
  const k = vb && boxW ? vb.w / boxW : 1;

  return (
    <Panel
      title="Map"
      resizeId="map"
      aside={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={note}>Drag to pan. Pinch, ctrl-scroll or the buttons to zoom.</span>
          <button
            type="button"
            aria-pressed={arrows}
            title="Show small arrows beside each route, pointing the way it travels"
            className={cx(
              "inline-flex items-center gap-[5px] rounded-full border border-line bg-surface px-2 pt-[3px] pb-px text-[11px] font-bold tracking-[.04em] text-ink-2 uppercase aria-pressed:border-accent aria-pressed:text-ink",
              focusRing,
            )}
            onClick={toggleArrows}
          >
            <svg viewBox="-5 -5 10 10" className="size-2.5" aria-hidden="true">
              <path d="M-3,-4 L3,0 L-3,4" fill="none" stroke="currentColor" strokeWidth={2} />
            </svg>
            Direction
          </button>
        </div>
      }
      padded={false}
    >
      <div
        className="relative h-[520px] touch-none overflow-hidden rounded-b-[10px] bg-surface group-data-[sized]/panel:h-full! max-[700px]:h-[380px]"
        ref={boxRef}
      >
        {/* Pointer handlers add drag/pinch on top of the zoom buttons, which cover keyboard users. */}
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
        <svg
          ref={svgRef}
          className={cx(
            "block size-full select-none",
            dragging ? "cursor-grabbing" : "cursor-grab",
          )}
          role="img"
          aria-label="Map of Metro transit centers, MetroLink stations and the compared runs"
          viewBox={vb ? `${vb.x} ${vb.y} ${vb.w} ${vb.h}` : undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={(e) => zoomAt(0.5, e.clientX, e.clientY)}
        >
          {common && vb && <MapLayers common={common} k={k} arrows={arrows} />}
        </svg>
        <div className="absolute top-2.5 right-2.5 flex flex-col gap-1.5">
          <button
            type="button"
            className={cx(zoomButton, "text-[17px]")}
            aria-label="Zoom in"
            onClick={() => zoomCenter(0.6)}
          >
            +
          </button>
          <button
            type="button"
            className={cx(zoomButton, "text-[17px]")}
            aria-label="Zoom out"
            onClick={() => zoomCenter(1 / 0.6)}
          >
            −
          </button>
          <button
            type="button"
            className={cx(zoomButton, "text-xs")}
            aria-label="Fit all centers"
            onClick={fit}
          >
            Fit
          </button>
        </div>
        {common && <MapLegend common={common} arrows={arrows} />}
      </div>
    </Panel>
  );
}

// Memoized so panning (which only changes the view box) doesn't re-render the layers.
const MapLayers = memo(function MapLayers({
  common,
  k,
  arrows,
}: {
  common: Common;
  k: number;
  arrows: boolean;
}) {
  const shown = useShownPlans();
  const focus = useAppStore((s) => s.focus);
  const colorOf = usePlanColor();

  const network = useMemo(
    () =>
      common.network.map((line, index) => {
        const rail = common.routes[line.routeIndex][2] === 2;
        return (
          <path
            key={index}
            d={pathD(line.points.map((point) => px(...point)))}
            fill="none"
            stroke={`var(${rail ? "--rail" : "--net"})`}
            strokeWidth={rail ? 2.4 : 1}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        );
      }),
    [common],
  );

  // focused plan drawn last (on top)
  const drawn = useMemo(
    () => [...shown].sort((a, b) => Number(a.id === focus) - Number(b.id === focus)),
    [shown, focus],
  );

  const [mx, my] = px(38.7, -90.45);
  const [ix, iy] = px(38.66, -90.0);

  return (
    <>
      <rect x={-2000} y={-2000} width={5000} height={5000} fill="var(--surface)" />
      <text
        className="fill-muted font-sans font-extrabold tracking-[.25em] opacity-45"
        x={mx}
        y={my}
        fontSize={9}
        textAnchor="middle"
      >
        MISSOURI
      </text>
      <text
        className="fill-muted font-sans font-extrabold tracking-[.25em] opacity-45"
        x={ix}
        y={iy}
        fontSize={9}
        textAnchor="middle"
      >
        ILLINOIS
      </text>
      <g>{network}</g>
      <g>
        {drawn.map((p) => (
          <PlanPath
            key={p.id}
            common={common}
            plan={p}
            color={colorOf(p.id)}
            focused={p.id === focus}
            arrowScale={arrows ? k : 0}
          />
        ))}
      </g>
      <HubMarkers common={common} k={k} drawn={drawn} colorOf={colorOf} />
      {/* Turnarounds, start and finish go over the centers' markers, so nothing hides them. */}
      {arrows && (
        <g pointerEvents="none">
          {drawn.map((p) => (
            <PlanMarkers
              key={p.id}
              common={common}
              plan={p}
              color={colorOf(p.id)}
              focused={p.id === focus}
              k={k}
            />
          ))}
        </g>
      )}
    </>
  );
});

/** A plan's legs as map points (waits dropped), and the whole run joined into one line. */
function usePlanLegs(common: Common, plan: OkPlan) {
  return useMemo(() => {
    const legs = plan.x.segments
      .filter((segment) => segment.kind !== "wait")
      .map((segment) => {
        const pts = segPoints(common, segment);
        return { pts, d: pathD(pts), walk: segment.kind === "walk" };
      });
    return { legs, route: joinLegs(legs.map((leg) => leg.pts)) };
  }, [common, plan]);
}

/** Where a run starts, finishes and doubles back. */
function PlanMarkers({
  common,
  plan,
  color,
  focused,
  k,
}: {
  common: Common;
  plan: OkPlan;
  color: string;
  focused: boolean;
  k: number;
}) {
  const { route } = usePlanLegs(common, plan);
  const hubXY = useMemo(() => common.hubs.map((h) => px(h.lat, h.lon)), [common]);
  const turns = useMemo(() => {
    const out: ArrowMark[] = [];
    let lastHub = -1;
    for (const t of turnarounds(route, TURN_SPAN * k)) {
      let near = -1;
      let best = HUB_NEAR * k;
      hubXY.forEach((h, i) => {
        const d = Math.hypot(h[0] - t.x, h[1] - t.y);
        if (d < best) [near, best] = [i, d];
      });
      // Bays a few pixels apart can read as two turns at one center: show one U there.
      if (near >= 0 && near === lastHub) continue;
      lastHub = near;
      if (near < 0) {
        out.push(t);
        continue;
      }
      // At a center, set the U-turn out beyond its marker: along the way the run came in if
      // that is clear of other centers, else the nearest angle round the center that is.
      const [hx, hy] = hubXY[near];
      const at = (angle: number): ArrowMark => {
        const r = (angle * Math.PI) / 180;
        return {
          x: hx + Math.cos(r) * TURN_CLEAR * k,
          y: hy + Math.sin(r) * TURN_CLEAR * k,
          angle,
        };
      };
      const clear = (m: ArrowMark) => {
        const r = (m.angle * Math.PI) / 180;
        const midX = m.x - Math.cos(r) * TURN_MID * k;
        const midY = m.y - Math.sin(r) * TURN_MID * k;
        return hubXY.every(([x, y]) => Math.hypot(x - midX, y - midY) >= (TURN_R + MARKER_R) * k);
      };
      const tries = TURN_TRIES.map((d) => at(t.angle + d));
      out.push(tries.find(clear) ?? tries[0]);
    }
    return out;
  }, [route, hubXY, k]);
  const visits = plan.x.visits;
  if (!visits.length) return null;
  const heading = endHeading(route, "start", 16 * k);
  return (
    <g opacity={focused ? 1 : 0.75}>
      {turns.map((t, i) => (
        <g key={i} transform={place(t.x, t.y, k, t.angle)}>
          <TurnGlyph color={color} />
        </g>
      ))}
      <g transform={place(...hubXY[visits[0].hub], k, heading ?? 0)}>
        <StartGlyph color={color} pointer={heading !== null} />
      </g>
      <g transform={place(...hubXY[visits[visits.length - 1].hub], k)}>
        <FinishGlyph color={color} />
      </g>
    </g>
  );
}

function PlanPath({
  common,
  plan,
  color,
  focused,
  arrowScale,
}: {
  common: Common;
  plan: OkPlan;
  color: string;
  focused: boolean;
  /** World units per screen pixel, or 0 for no direction arrows. */
  arrowScale: number;
}) {
  const { legs: paths } = usePlanLegs(common, plan);
  const arrows = useMemo(() => {
    const k = arrowScale;
    if (!k) return null;
    return paths.flatMap((s) =>
      arrowMarks(s.pts, ARROW_SPACING * k, ARROW_OFFSET * k, ARROW_SPACING * k * 0.4),
    );
  }, [paths, arrowScale]);
  return (
    <g>
      {paths.map((s, i) => (
        <path
          key={i}
          d={s.d}
          fill="none"
          stroke={color}
          strokeWidth={focused ? 4.5 : 3}
          strokeDasharray={s.walk ? "2 5" : undefined}
          strokeOpacity={focused ? 0.95 : 0.6}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}
      {arrows && (
        <g opacity={focused ? 1 : 0.75}>
          {arrows.map((m, i) => (
            <path
              key={`a${i}`}
              d={ARROW_D}
              transform={place(m.x, m.y, arrowScale, m.angle)}
              fill={color}
              stroke="var(--surface)"
              strokeWidth={1.2}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              paintOrder="stroke"
            />
          ))}
        </g>
      )}
    </g>
  );
}

const place = (x: number, y: number, k: number, angle = 0) =>
  `translate(${x} ${y}) rotate(${angle}) scale(${k})`;

// Direction glyphs, drawn in screen pixels (scaled by k) with +x the way of travel.

// a notched arrowhead 10px long
const ARROW_D = "M5,0 L-5,-4.5 L-2.5,0 L-5,4.5 Z";

/** Shared look: a line in the route's color over a wider halo in the map's background. */
function Haloed({ d, color, width = 2 }: { d: string; color: string; width?: number }) {
  const common = {
    d,
    fill: "none",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    vectorEffect: "non-scaling-stroke",
  } as const;
  return (
    <>
      <path {...common} stroke="var(--surface)" strokeWidth={width + 2.5} />
      <path {...common} stroke={color} strokeWidth={width} />
    </>
  );
}

/**
 * A U-turn whose far end sits at the origin: in along the right-hand arm (+y), round, and back
 * out along the left (-y), matching the side the direction arrows keep to.
 */
function TurnGlyph({ color }: { color: string }) {
  return (
    <>
      <Haloed d="M-11,4.5 L-4.5,4.5 A4.5,4.5 0 0 0 -4.5,-4.5 L-7.5,-4.5" color={color} />
      <path
        d="M-12,-4.5 L-7,-8.5 L-7,-0.5 Z"
        fill={color}
        stroke="var(--surface)"
        strokeWidth={1.2}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        paintOrder="stroke"
      />
    </>
  );
}

/** A ring around the start center with a pointer the way the run leaves it. */
function StartGlyph({ color, pointer }: { color: string; pointer: boolean }) {
  return (
    <>
      <circle
        r={12}
        fill="none"
        stroke="var(--surface)"
        strokeWidth={5}
        vectorEffect="non-scaling-stroke"
      />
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
          stroke="var(--surface)"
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
function FinishGlyph({ color }: { color: string }) {
  return (
    <>
      <Haloed d="M0,0 L0,-25" color={color} width={1.8} />
      <rect
        x={-15}
        y={-25}
        width={15}
        height={10}
        fill="var(--surface)"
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

interface HubMarkersProps {
  common: Common;
  k: number;
  drawn: OkPlan[];
  colorOf: (id: number) => string;
}

function HubMarkers({ common: C, k, drawn, colorOf }: HubMarkersProps) {
  const settings = useAppStore((s) => s.settings);
  const day = useAppStore((s) => s.days[s.settings.day]);
  const focusPlan = useAppStore((s) => (s.focus != null ? s.plans[s.focus] : undefined));
  const showTip = useTooltip((s) => s.show);
  const hideTip = useTooltip((s) => s.hide);

  const req = useMemo(() => new Set(reqHubs(C, settings, day)), [C, settings, day]);
  const vmap = useMemo(() => {
    const m = new Map<number, Visit & { n: number }>();
    focusPlan?.x?.visits.forEach((visit, order) => m.set(visit.hub, { ...visit, n: order }));
    return m;
  }, [focusPlan]);
  const fcol = focusPlan ? colorOf(focusPlan.id) : "var(--ink)";
  const r = 6.5 * k;
  const fs = 10.5 * k;

  const tip = (i: number) => {
    const h = C.hubs[i];
    const sp = day?.span[i];
    return (
      <>
        <b>{hubTitle(h)}</b> ({h.state}){h.official ? "" : " · unlisted"}
        {req.has(i) ? "" : " · not included"}
        <br />
        <span style={{ opacity: 0.75 }}>
          {sp
            ? `${day.label} service ${fmtS(sp[0])}–${fmtS(sp[1])}, ${sp[2]} departures`
            : "No service this day"}
        </span>
        {drawn.map((p) => {
          const v = p.x.visits.find((visit) => visit.hub === i);
          const col = colorOf(p.id);
          return (
            <div key={p.id}>
              <span style={{ color: col === "var(--ink)" ? "inherit" : col }}>●</span>{" "}
              {v
                ? `${fmt(v.time)} · ${v.kind === "pass" ? "ride through" : v.kind === "start" ? "start" : "stop"}`
                : "not visited"}
            </div>
          );
        })}
      </>
    );
  };

  return (
    <g>
      {C.hubs.map((h, i) => {
        const [x, y] = px(h.lat, h.lon);
        const v = vmap.get(i);
        const inc = req.has(i);
        const filled = v && v.kind !== "pass";
        return (
          <g key={i} onPointerEnter={(e) => showTip(tip(i), e)} onPointerLeave={hideTip}>
            {v ? (
              <>
                <circle
                  cx={x}
                  cy={y}
                  r={r * 1.25}
                  fill={filled ? fcol : "var(--surface)"}
                  stroke={fcol}
                  strokeWidth={2 * k}
                />
                <text
                  x={x}
                  y={y + fs * 0.36}
                  fontSize={fs * 0.86}
                  textAnchor="middle"
                  fontFamily="var(--mono)"
                  fontWeight={600}
                  fill={filled ? "var(--surface)" : "var(--ink)"}
                >
                  {v.n + 1}
                </text>
              </>
            ) : (
              <circle
                cx={x}
                cy={y}
                r={r * 0.8}
                fill="var(--surface)"
                stroke={inc ? "var(--ink)" : "var(--muted)"}
                strokeWidth={1.6 * k}
                strokeDasharray={inc ? undefined : `${2 * k} ${2 * k}`}
              />
            )}
            <text
              x={x + r * 1.5}
              y={y - r * 0.9}
              fontSize={fs}
              fontFamily="var(--font)"
              fontWeight={700}
              fill={inc ? "var(--ink)" : "var(--muted)"}
              stroke="var(--surface)"
              strokeWidth={3 * k}
              paintOrder="stroke"
            >
              {shortName(h.name)}
            </text>
            <circle cx={x} cy={y} r={r * 2.4} fill="transparent" />
          </g>
        );
      })}
    </g>
  );
}

function legendItem(key: string | number, color: string, label: string) {
  return (
    <span
      key={key}
      className="inline-flex items-center gap-1.5 text-ink-2"
      style={{ "--c": color } as CSSProperties}
    >
      <i className="inline-block h-[3px] w-[18px] rounded-xs bg-(color:--c)" />
      {label}
    </span>
  );
}

/** A direction glyph for the legend, drawn at screen scale around (0, 0). */
function glyphItem(key: string, viewBox: string, glyph: ReactNode, label: string) {
  return (
    <span key={key} className="inline-flex items-center gap-1.5 text-ink-2">
      <svg viewBox={viewBox} className="h-3.5 w-auto overflow-visible" aria-hidden="true">
        {glyph}
      </svg>
      {label}
    </span>
  );
}

function MapLegend({ common, arrows }: { common: Common; arrows: boolean }) {
  const plans = useAppStore((s) => s.plans);
  const compare = useAppStore((s) => s.compare);
  const slots = useAppStore((s) => s.slots);
  const focus = useAppStore((s) => s.focus);
  const focused = focus != null && !compare.includes(focus) ? plans[focus] : undefined;
  return (
    <div className="absolute bottom-2.5 left-2.5 flex max-w-[calc(100%-20px)] flex-wrap gap-x-3 gap-y-1.5 rounded-md border border-line bg-surface/88 px-[9px] pt-1.5 pb-1 text-xs">
      {compare.map(
        (id) => plans[id] && legendItem(id, slotColor(slots[id]), planName(common, plans[id])),
      )}
      {focused && legendItem("focus", "var(--ink)", `${planName(common, focused)} (selected)`)}
      {arrows && (
        <>
          {glyphItem("start", "-14 -14 41 28", <StartGlyph color="var(--ink)" pointer />, "Start")}
          {glyphItem("turn", "-14 -10 17 20", <TurnGlyph color="var(--ink)" />, "Doubles back")}
          {glyphItem("finish", "-17 -27 19 29", <FinishGlyph color="var(--ink)" />, "Finish")}
        </>
      )}
      {legendItem("rail", "var(--rail)", "MetroLink")}
      {legendItem("bus", "var(--net)", "MetroBus")}
    </div>
  );
}
