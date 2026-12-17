import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";

// Sizes the user has dragged panels to, by id, in pixels. Kept apart from the app store's
// settings: it is per-device layout, not part of the plan.
const STORAGE_KEY = "tcr-layout";

function readAll(): Record<string, number> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function store(id: string, size: number | null) {
  try {
    const all = readAll();
    if (size === null) delete all[id];
    else all[id] = Math.round(size);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: the size still applies until the page reloads.
  }
}

function readSize(id: string): number | null {
  const v = readAll()[id];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export interface ResizableOptions {
  /** Storage id. */
  id: string;
  /** "x" drags a vertical edge (width), "y" a horizontal edge (height). */
  axis: "x" | "y";
  min: number;
  /** Upper bound, read at drag time so it can follow the window size. */
  max: () => number;
  /** The element being sized: its current size starts a drag from the auto size. */
  target: RefObject<HTMLElement | null>;
  /** Keyboard step in pixels; shift multiplies it by 4. */
  step?: number;
}

export interface Resizable {
  /** The size the user chose, clamped, or null for the default (auto) size. */
  size: number | null;
  /** Spread onto the handle element. */
  handleProps: {
    role: "separator";
    tabIndex: 0;
    "aria-orientation": "vertical" | "horizontal";
    "aria-valuemin": number;
    "aria-valuemax": number;
    "aria-valuenow": number | undefined;
    onPointerDown: (e: PointerEvent<HTMLElement>) => void;
    onPointerMove: (e: PointerEvent<HTMLElement>) => void;
    onPointerUp: (e: PointerEvent<HTMLElement>) => void;
    onPointerCancel: (e: PointerEvent<HTMLElement>) => void;
    onDoubleClick: () => void;
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  };
  dragging: boolean;
}

/**
 * A size the user can drag (or arrow-key) a handle to change, saved per device. Double-click
 * the handle to go back to the default size.
 */
export function useResizable({
  id,
  axis,
  min,
  max,
  target,
  step = 16,
}: ResizableOptions): Resizable {
  const [stored, setStored] = useState(() => readSize(id));
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointer: number; from: number; start: number } | null>(null);
  const latest = useRef(stored);

  const size = stored === null ? null : clamp(stored, min, max());

  const measure = useCallback(() => {
    const r = target.current?.getBoundingClientRect();
    return r ? (axis === "x" ? r.width : r.height) : min;
  }, [axis, min, target]);

  const set = useCallback(
    (v: number | null, persist: boolean) => {
      const next = v === null ? null : clamp(v, min, max());
      latest.current = next;
      setStored(next);
      if (persist) store(id, next);
    },
    [id, min, max],
  );

  const end = (e: PointerEvent<HTMLElement>) => {
    if (drag.current?.pointer !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    store(id, latest.current);
  };

  return {
    size,
    dragging,
    handleProps: {
      role: "separator",
      tabIndex: 0,
      // A handle that changes width is a vertical bar, and the other way around.
      "aria-orientation": axis === "x" ? "vertical" : "horizontal",
      "aria-valuemin": min,
      "aria-valuemax": Math.round(max()),
      "aria-valuenow": size === null ? undefined : Math.round(size),
      onPointerDown(e) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {
          pointer: e.pointerId,
          from: axis === "x" ? e.clientX : e.clientY,
          start: size ?? measure(),
        };
        setDragging(true);
      },
      onPointerMove(e) {
        const d = drag.current;
        if (d?.pointer !== e.pointerId) return;
        set(d.start + (axis === "x" ? e.clientX : e.clientY) - d.from, false);
      },
      onPointerUp: end,
      onPointerCancel: end,
      onDoubleClick() {
        set(null, true);
      },
      onKeyDown(e) {
        const grow = axis === "x" ? "ArrowRight" : "ArrowDown";
        const shrink = axis === "x" ? "ArrowLeft" : "ArrowUp";
        if (e.key !== grow && e.key !== shrink) return;
        e.preventDefault();
        const delta = (e.shiftKey ? step * 4 : step) * (e.key === grow ? 1 : -1);
        set((size ?? measure()) + delta, true);
      },
    },
  };
}
