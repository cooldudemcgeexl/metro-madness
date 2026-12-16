import { useEffect, useId, useRef, useState } from "react";
import type { Hub } from "../data/types.ts";
import { shortName } from "../lib/plan.ts";
import { checkbox, checkRow, cx, focusRing, note } from "./ui.tsx";

export interface HubOption {
  i: number;
  h: Hub;
}

/** How many names the closed control lists before summarizing the rest as "+N more". */
const NAMES_SHOWN = 2;

/**
 * A dropdown of checkboxes for picking any number of hubs. Nothing picked means "anywhere": the
 * planner chooses.
 */
export function HubMultiSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  /** The hubs that can be picked, in display order. */
  options: HubOption[];
  /** Ids of the picked hubs. Ids not among `options` are ignored. */
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();

  // Close on a click outside or Escape.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      root.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const picked = new Set(value);
  const chosen = options.filter(({ h }) => picked.has(h.id));
  const summary =
    chosen.length === 0
      ? "Anywhere (planner chooses)"
      : chosen.length === 1
        ? `${chosen[0].h.name} (${chosen[0].h.state})`
        : chosen
            .slice(0, NAMES_SHOWN)
            .map(({ h }) => shortName(h.name))
            .join(", ") +
          (chosen.length > NAMES_SHOWN ? ` +${chosen.length - NAMES_SHOWN} more` : "");

  const query = filter.trim().toLowerCase();
  const shown = query
    ? options.filter(({ h }) => `${h.name} ${h.state}`.toLowerCase().includes(query))
    : options;

  const toggle = (id: string) => {
    const next = new Set(chosen.map(({ h }) => h.id));
    if (!next.delete(id)) next.add(id);
    // Keep ids in display order so the summary reads predictably.
    onChange(options.filter(({ h }) => next.has(h.id)).map(({ h }) => h.id));
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`${label}: ${summary}`}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          "flex w-full min-w-0 items-center justify-between gap-2 rounded-md border border-line bg-surface-2 px-2 pt-[7px] pb-[5px] text-left text-sm text-ink",
          focusRing,
        )}
      >
        <span className="truncate">{summary}</span>
        {chosen.length > 1 && (
          <span className="shrink-0 rounded-full bg-ink px-1.5 text-[11px] font-bold text-surface">
            {chosen.length}
          </span>
        )}
        <span aria-hidden="true" className="ml-auto shrink-0 text-muted">
          ▾
        </span>
      </button>

      {open && (
        <div
          id={listId}
          className="absolute inset-x-0 top-full z-20 mt-1 flex flex-col rounded-[7px] border border-line bg-surface shadow-lg"
        >
          <div className="flex items-center gap-2 border-b border-line p-2">
            <input
              type="search"
              placeholder="Filter…"
              aria-label={`Filter ${label.toLowerCase()} options`}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- the list was just opened on purpose
              autoFocus
              className={cx(
                "min-w-0 flex-1 rounded-md border border-line bg-surface-2 px-2 pt-[5px] pb-[3px] text-[13px] text-ink",
                focusRing,
              )}
            />
            <button
              type="button"
              disabled={chosen.length === 0}
              onClick={() => onChange([])}
              className={cx(
                "shrink-0 rounded-md px-1.5 py-0.5 text-xs font-semibold text-accent disabled:text-muted",
                focusRing,
              )}
            >
              Clear
            </button>
          </div>
          <fieldset className="max-h-64 min-w-0 overflow-y-auto p-2">
            <legend className="sr-only">{label}</legend>
            {shown.length === 0 && <p className={note}>No matches.</p>}
            <div className="grid gap-y-[5px]">
              {shown.map(({ h }) => (
                <label key={h.id} className={checkRow}>
                  <input
                    type="checkbox"
                    className={checkbox}
                    checked={picked.has(h.id)}
                    onChange={() => toggle(h.id)}
                  />
                  <span>
                    {h.name} <span className={note}>({h.state})</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <p className={cx(note, "border-t border-line px-2 py-1.5")}>
            {chosen.length === 0
              ? "None picked: the planner may use any center."
              : chosen.length === 1
                ? "Pick more to let the planner choose the best of them."
                : `The planner picks the best of these ${chosen.length}.`}
          </p>
        </div>
      )}
    </div>
  );
}
