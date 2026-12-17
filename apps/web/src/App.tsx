import { useEffect, useRef, type CSSProperties } from "react";
import { ComparePanel } from "./components/ComparePanel.tsx";
import { MapPanel } from "./components/MapPanel.tsx";
import { MethodPanel } from "./components/MethodPanel.tsx";
import { ResultsPanel } from "./components/ResultsPanel.tsx";
import { RunSheet } from "./components/RunSheet.tsx";
import { SettingsPanel } from "./components/SettingsPanel.tsx";
import { TimelinePanel } from "./components/TimelinePanel.tsx";
import { Tooltip } from "./components/Tooltip.tsx";
import { cx } from "./components/ui.tsx";
import { useResizable } from "./hooks/useResizable.ts";
import { mmdd } from "./lib/format.ts";
import { useAppStore } from "./store/useAppStore.ts";

const column = "flex min-w-0 flex-col gap-[18px]";

const RAIL_DEFAULT = 370;
const RAIL_MIN = 300;
// Leave the map column at least this wide.
const railMax = () => Math.min(820, window.innerWidth - 520);

// Layout: a dispatcher's desk. Controls + candidate runs on the left rail; map, timeline,
// comparison and the run sheet stacked on the right.
export function App() {
  useEffect(() => {
    void useAppStore.getState().init();
  }, []);
  const railRef = useRef<HTMLDivElement>(null);
  const rail = useResizable({
    id: "rail",
    axis: "x",
    min: RAIL_MIN,
    max: railMax,
    target: railRef,
  });

  return (
    <>
      <div className="mb-6">
        <header className="mb-4.5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2 rounded-b-lg bg-blue-600/80 p-5">
          <div>
            <h1 className="text-2xl">Metro Madness!</h1>
            <p>
              The <span title="not really">ultimate*</span> trip planner!
            </p>
          </div>
          <FeedInfo />
        </header>

        <div
          className="grid grid-cols-1 items-start gap-4.5 px-5 min-[1081px]:grid-cols-[var(--rail-w)_18px_minmax(0,1fr)] min-[1081px]:gap-x-0"
          style={{ "--rail-w": `${rail.size ?? RAIL_DEFAULT}px` } as CSSProperties}
        >
          <div className={column} ref={railRef}>
            <SettingsPanel />
            <ResultsPanel />
          </div>
          {/* The gutter between the columns doubles as the handle that sets the left one's width. */}
          <div
            {...rail.handleProps}
            aria-label="Resize the settings column"
            title="Drag to resize · double-click to reset"
            className={cx(
              "group/gutter hidden cursor-col-resize touch-none justify-center self-stretch outline-none min-[1081px]:flex",
              rail.dragging && "select-none",
            )}
          >
            <span
              className={cx(
                "w-0.5 rounded-full transition-colors group-hover/gutter:bg-accent group-focus-visible/gutter:bg-accent",
                rail.dragging ? "bg-accent" : "bg-transparent",
              )}
            />
          </div>
          <div className={column}>
            <MapPanel />
            <TimelinePanel />
            <ComparePanel />
            <RunSheet />
            <MethodPanel />
          </div>
        </div>
      </div>
      <footer className="mb-5 text-center text-sm text-muted italic">
        This is in no way associated with Metro St. Louis, Bi State Development Agency, or anyone
        official in particular.
      </footer>
      <Tooltip />
    </>
  );
}

function FeedInfo() {
  const C = useAppStore((s) => s.common);
  const loadError = useAppStore((s) => s.loadError);
  let body;
  if (loadError) body = <>Could not load schedule data.</>;
  else if (!C) body = <>Loading schedule…</>;
  else
    body = (
      <>
        Metro GTFS · service {mmdd(C.feed.start)}–{mmdd(C.feed.end)}/{C.feed.end.slice(0, 4)}
      </>
    );
  return (
    <div className="text-right font-mono text-xs" title={loadError ?? undefined}>
      {body}
    </div>
  );
}
