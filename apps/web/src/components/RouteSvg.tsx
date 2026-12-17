// A run drawn as a standalone SVG for design tools: the route, its stations, its walks and its
// direction markers, each in a layer of its own, over a hidden layer of the transit network. Coordinates are plain pixels (no view box scaling), so
// stroke widths and glyph sizes come out as drawn.
import type { Common } from "../data/types.ts";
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
import { joinLegs, pathD, px, type XY } from "../lib/geo.ts";
import { shortName, type OkPlan } from "../lib/plan.ts";
import { ArrowGlyph, FinishGlyph, place, StartGlyph, TurnGlyph, WalkGlyph } from "./mapGlyphs.tsx";

export interface RouteSvgColors {
  route: string;
  /** Halos and hollow markers: the color the picture is meant to sit on. */
  paper: string;
  ink: string;
  /** The background network: bus routes and MetroLink. */
  bus: string;
  rail: string;
}

export interface RouteSvgProps {
  common: Common;
  plan: OkPlan;
  title: string;
  colors: RouteSvgColors;
}

// The longer side of the route's bounding box, in pixels.
const SIZE = 1400;
// Room round the route for markers, flags and labels (which run off to the right).
const PAD = 70;
const PAD_RIGHT = 170;
// Station markers, as on the map: radius, and label size.
const MARKER_R = 8;
const LABEL_SIZE = 11;
// Walks are drawn as round dots about this many pixels apart.
const WALK_DOTS = 9;
const FONT = "Overpass, system-ui, -apple-system, 'Segoe UI', sans-serif";
const MONO = "'Overpass Mono', ui-monospace, Menlo, monospace";

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Layers are marked with data-layer="Name"; exportRouteSvg turns that into Inkscape layer
 * attributes. Ids name the groups for Illustrator, Figma and others.
 */
export function RouteSvg({ common, plan, title, colors }: RouteSvgProps) {
  const { route: color, paper, ink, bus, rail } = colors;
  const world = planLegs(common, plan);
  const hubs = hubPoints(common);
  const visits = plan.x.visits;

  // Fit the route and its stations into SIZE pixels, y down as on the map.
  const all = [...world.route, ...visits.map((v) => hubs[v.hub])];
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0) || 1;
  const s = SIZE / span;
  const toPx = ([x, y]: XY): XY => [r1((x - x0) * s + PAD), r1((y - y0) * s + PAD)];
  const width = Math.ceil((Math.max(...xs) - x0) * s + PAD + PAD_RIGHT);
  const height = Math.ceil((Math.max(...ys) - y0) * s + PAD * 2);

  const legs = world.legs.map((leg) => ({ ...leg, pts: leg.pts.map(toPx) }));
  // The network lines that cross the picture, whole (they run on past its edges).
  const inView = ([x, y]: XY) => x >= 0 && x <= width && y >= 0 && y <= height;
  const network = common.network
    .map((line) => ({
      rail: common.routes[line.routeIndex][2] === 2,
      pts: line.points.map((p) => toPx(px(...p))),
    }))
    .filter((line) => line.pts.some(inView));
  const route = joinLegs(legs.map((leg) => leg.pts));
  // Only the run's own stations are drawn, so only they need keeping clear of.
  const stops = visits.map((v) => toPx(hubs[v.hub]));
  const arrows = legArrows(legs, 1);
  const turns = placeTurns(route, stops, 1);
  const heading = startHeading(route, 1);
  const start = stops[0];
  const finish = stops[stops.length - 1];
  const walkers = placeWalks(legs, stops, 1, glyphKeepouts(start, finish, turns, 1));

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
    >
      <title>{title}</title>

      {/* Hidden to start with: turn it on in your editor to see the route against the network. */}
      <g id="network" data-layer="Transit network" style={{ display: "none" }}>
        {(["bus", "rail"] as const).map((kind) => (
          <g
            key={kind}
            id={`network-${kind}`}
            data-layer={kind === "rail" ? "MetroLink" : "MetroBus"}
          >
            {network
              .filter((line) => line.rail === (kind === "rail"))
              .map((line, i) => (
                <path
                  key={i}
                  d={pathD(line.pts)}
                  fill="none"
                  stroke={kind === "rail" ? rail : bus}
                  strokeWidth={kind === "rail" ? 2.4 : 1}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}
          </g>
        ))}
      </g>

      <g id="route" data-layer="Route">
        {/* Walks, including changes between stops at a station, as dots under the rides. */}
        <g id="route-walks" data-layer="Walks">
          {legs
            .filter((leg) => leg.walk)
            .map((leg, i) => (
              <path
                key={i}
                d={pathD(leg.pts)}
                fill="none"
                stroke={color}
                strokeWidth={4.5}
                strokeDasharray={walkDots(leg, 1, WALK_DOTS)}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
        </g>
        <g id="route-rides" data-layer="Rides">
          {legs
            .filter((leg) => !leg.walk)
            .map((leg, i) => (
              <path
                key={i}
                d={pathD(leg.pts)}
                fill="none"
                stroke={color}
                strokeWidth={4.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
        </g>
      </g>

      <g id="stations" data-layer="Stations">
        <g id="station-markers" data-layer="Station markers">
          {visits.map((v, i) => {
            const [x, y] = stops[i];
            const filled = v.kind !== "pass";
            return (
              <g key={i} id={`station-${common.hubs[v.hub].id}`}>
                <circle
                  cx={x}
                  cy={y}
                  r={MARKER_R}
                  fill={filled ? color : paper}
                  stroke={color}
                  strokeWidth={2}
                />
                <text
                  x={x}
                  y={r1(y + LABEL_SIZE * 0.32)}
                  fontSize={9}
                  textAnchor="middle"
                  fontFamily={MONO}
                  fontWeight={600}
                  fill={filled ? paper : ink}
                >
                  {i + 1}
                </text>
              </g>
            );
          })}
        </g>
        <g id="station-labels" data-layer="Station labels">
          {visits.map((v, i) => {
            const [x, y] = stops[i];
            return (
              <text
                key={i}
                x={r1(x + MARKER_R * 1.25)}
                y={r1(y - MARKER_R * 0.75)}
                fontSize={LABEL_SIZE}
                fontFamily={FONT}
                fontWeight={700}
                fill={ink}
                stroke={paper}
                strokeWidth={3}
                strokeLinejoin="round"
                paintOrder="stroke"
              >
                {shortName(common.hubs[v.hub].name)}
              </text>
            );
          })}
        </g>
      </g>

      <g id="walkers" data-layer="Walk markers">
        {walkers.map((w, i) => (
          <g key={i} transform={place(r1(w.x), r1(w.y))}>
            <WalkGlyph color={color} halo={paper} left={w.left} />
          </g>
        ))}
      </g>

      <g id="direction" data-layer="Direction markers">
        <g id="direction-arrows" data-layer="Arrows">
          {arrows.map((m, i) => (
            <g key={i} transform={place(r1(m.x), r1(m.y), 1, r1(m.angle))}>
              <ArrowGlyph color={color} halo={paper} />
            </g>
          ))}
        </g>
        <g id="turnarounds" data-layer="Turnarounds">
          {turns.map((t, i) => (
            <g key={i} transform={place(r1(t.x), r1(t.y), 1, r1(t.angle))}>
              <TurnGlyph color={color} halo={paper} />
            </g>
          ))}
        </g>
        {start && (
          <g id="start" data-layer="Start" transform={place(...start, 1, r1(heading ?? 0))}>
            <StartGlyph color={color} halo={paper} pointer={heading !== null} />
          </g>
        )}
        {finish && (
          <g id="finish" data-layer="Finish" transform={place(...finish)}>
            <FinishGlyph color={color} halo={paper} />
          </g>
        )}
      </g>
    </svg>
  );
}
