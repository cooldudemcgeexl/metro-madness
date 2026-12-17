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
import { downloadRouteSvg } from "../lib/exportSvg.ts";
import {
  glyphKeepouts,
  hubPoints,
  legArrows,
  placeTurns,
  placeWalks,
  planLegs,
  startHeading,
  walkDots,
} from "../lib/direction.ts";
import { fitView, pathD, px, type ViewBox } from "../lib/geo.ts";
import type { Visit } from "@metro-madness/router";
import { hubTitle, planName, reqHubs, shortName, type OkPlan } from "../lib/plan.ts";
import { slotColor, useAppStore, usePlanColor } from "../store/useAppStore.ts";
import { useTooltip } from "../store/useTooltip.ts";
import { ArrowGlyph, FinishGlyph, place, StartGlyph, TurnGlyph, WalkGlyph } from "./mapGlyphs.tsx";
import { Panel } from "./Panel.tsx";
import { cx, focusRing, note } from "./ui.tsx";

const zoomButton = cx(
  "size-8 rounded-md border border-line bg-surface font-bold text-ink",
  focusRing,
);

const MIN_W = 8;

const ARROWS_KEY = "tcr-map-arrows";

// Small pill buttons in the map's header.
const chip = cx(
  "inline-flex items-center gap-[5px] rounded-full border border-line bg-surface px-2 pt-[3px] pb-px text-[11px] font-bold tracking-[.04em] text-ink-2 uppercase disabled:opacity-55 aria-pressed:border-accent aria-pressed:text-ink",
  focusRing,
);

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
            className={chip}
            onClick={toggleArrows}
          >
            <svg viewBox="-5 -5 10 10" className="size-2.5" aria-hidden="true">
              <path d="M-3,-4 L3,0 L-3,4" fill="none" stroke="currentColor" strokeWidth={2} />
            </svg>
            Direction
          </button>
          <ExportSvgButton />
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

/**
 * Saves the selected run (or the first one compared) as an SVG, with its route, stations and
 * direction markers in separate layers.
 */
function ExportSvgButton() {
  const common = useAppStore((s) => s.common);
  const focus = useAppStore((s) => s.focus);
  const shown = useShownPlans();
  const colorOf = usePlanColor();
  const [busy, setBusy] = useState(false);
  const plan = shown.find((p) => p.id === focus) ?? shown[0];
  const onClick = () => {
    if (!common || !plan) return;
    setBusy(true);
    downloadRouteSvg(common, plan, colorOf(plan.id))
      .catch((error: unknown) => console.error("SVG export failed", error))
      .finally(() => setBusy(false));
  };
  return (
    <button
      type="button"
      className={chip}
      disabled={!common || !plan || busy}
      title={
        plan && common
          ? `Save ${planName(common, plan)} as an SVG, with the route, stations and direction markers in separate layers`
          : "Pick a run to export"
      }
      onClick={onClick}
    >
      <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden="true">
        <path
          d="M5,1 L5,6.5 M2.5,4.5 L5,7 L7.5,4.5 M1.5,9 L8.5,9"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Export SVG
    </button>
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
            k={k}
            arrows={arrows}
          />
        ))}
      </g>
      <HubMarkers common={common} k={k} drawn={drawn} colorOf={colorOf} />
      {/* Walkers, turnarounds, start and finish go over the centers' markers, so nothing hides them. */}
      <g pointerEvents="none">
        {drawn.map((p) => (
          <PlanMarkers
            key={p.id}
            common={common}
            plan={p}
            color={colorOf(p.id)}
            focused={p.id === focus}
            k={k}
            arrows={arrows}
          />
        ))}
      </g>
    </>
  );
});

/** A plan's legs as map points (waits dropped) with their path data, and the whole run. */
function usePlanLegs(common: Common, plan: OkPlan) {
  return useMemo(() => {
    const { legs, route } = planLegs(common, plan);
    return { legs: legs.map((leg) => ({ ...leg, d: pathD(leg.pts) })), route };
  }, [common, plan]);
}

/** A walker by each walk and, with direction markers on, where the run starts, finishes and doubles back. */
function PlanMarkers({
  common,
  plan,
  color,
  focused,
  k,
  arrows,
}: {
  common: Common;
  plan: OkPlan;
  color: string;
  focused: boolean;
  k: number;
  arrows: boolean;
}) {
  const { legs, route } = usePlanLegs(common, plan);
  const hubXY = useMemo(() => hubPoints(common), [common]);
  const visits = plan.x.visits;
  const marks = useMemo(() => {
    const turns = arrows ? placeTurns(route, hubXY, k) : [];
    const heading = arrows ? startHeading(route, k) : null;
    const start = visits.length ? hubXY[visits[0].hub] : undefined;
    const finish = visits.length ? hubXY[visits[visits.length - 1].hub] : undefined;
    const keepouts = arrows ? glyphKeepouts(start, finish, turns, k) : [];
    return { turns, heading, start, finish, walks: placeWalks(legs, hubXY, k, keepouts) };
  }, [legs, route, hubXY, k, arrows, visits]);
  const { turns, heading, start, finish, walks } = marks;
  return (
    <g opacity={focused ? 1 : 0.75}>
      {walks.map((w, i) => (
        <g key={`w${i}`} transform={place(w.x, w.y, k)}>
          <WalkGlyph color={color} left={w.left} />
        </g>
      ))}
      {turns.map((t, i) => (
        <g key={i} transform={place(t.x, t.y, k, t.angle)}>
          <TurnGlyph color={color} />
        </g>
      ))}
      {arrows && start && (
        <g transform={place(...start, k, heading ?? 0)}>
          <StartGlyph color={color} pointer={heading !== null} />
        </g>
      )}
      {arrows && finish && (
        <g transform={place(...finish, k)}>
          <FinishGlyph color={color} />
        </g>
      )}
    </g>
  );
}

// Walks are drawn as round dots about this many pixels apart.
const WALK_DOTS = 8;

function PlanPath({
  common,
  plan,
  color,
  focused,
  k,
  arrows: showArrows,
}: {
  common: Common;
  plan: OkPlan;
  color: string;
  focused: boolean;
  /** World units per screen pixel. */
  k: number;
  arrows: boolean;
}) {
  const { legs: paths } = usePlanLegs(common, plan);
  const arrows = useMemo(() => (showArrows ? legArrows(paths, k) : null), [paths, k, showArrows]);
  return (
    <g>
      {paths.map((s, i) => (
        <path
          key={i}
          d={s.d}
          fill="none"
          stroke={color}
          strokeWidth={focused ? 4.5 : 3}
          strokeDasharray={s.walk ? walkDots(s, k, WALK_DOTS) : undefined}
          strokeOpacity={focused ? 0.95 : 0.6}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}
      {arrows && (
        <g opacity={focused ? 1 : 0.75}>
          {arrows.map((m, i) => (
            <g key={i} transform={place(m.x, m.y, k, m.angle)}>
              <ArrowGlyph color={color} />
            </g>
          ))}
        </g>
      )}
    </g>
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
      {glyphItem("walk", "-8 -8 16 16", <WalkGlyph color="var(--ink)" />, "Walk")}
      {legendItem("rail", "var(--rail)", "MetroLink")}
      {legendItem("bus", "var(--net)", "MetroBus")}
    </div>
  );
}
