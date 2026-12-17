import { useRef, useState, type ComponentType, type KeyboardEvent, type PointerEvent } from "react";
import { useCardLayout, type CardId } from "../store/useCardLayout.ts";
import { CardContext, type CardControls } from "./cardContext.ts";
import { ComparePanel } from "./ComparePanel.tsx";
import { MapPanel } from "./MapPanel.tsx";
import { MethodPanel } from "./MethodPanel.tsx";
import { RunSheet } from "./RunSheet.tsx";
import { TimelinePanel } from "./TimelinePanel.tsx";

const CARDS: Record<CardId, { name: string; Card: ComponentType }> = {
  map: { name: "Map", Card: MapPanel },
  timeline: { name: "Timeline", Card: TimelinePanel },
  compare: { name: "Side by side", Card: ComparePanel },
  runsheet: { name: "Run sheet", Card: RunSheet },
  method: { name: "How the numbers are made", Card: MethodPanel },
};

/** Where a dropped card would land: before the card at this index (or at the end). */
type DropAt = number | null;

// How close to the window's top or bottom edge a drag scrolls the page, and how fast.
const EDGE = 48;
const EDGE_STEP = 14;

/**
 * The right column: cards in the user's order, each collapsible, moved by dragging its grip or
 * with the arrow keys on it. Dragging uses pointer events rather than the browser's drag and
 * drop, so it works the same with a mouse, a finger or a pen in every browser.
 */
export function CardColumn({ className }: { className?: string }) {
  const order = useCardLayout((s) => s.order);
  const collapsed = useCardLayout((s) => s.collapsed);
  const toggle = useCardLayout((s) => s.toggle);
  const move = useCardLayout((s) => s.move);
  const [dragging, setDragging] = useState<CardId | null>(null);
  const [dropAt, setDropAt] = useState<DropAt>(null);
  const [announce, setAnnounce] = useState("");
  const slots = useRef(new Map<CardId, HTMLDivElement>());
  const pointer = useRef<number | null>(null);

  const moveTo = (id: CardId, index: number) => {
    move(id, index);
    const at = Math.max(0, Math.min(index, order.length - 1));
    setAnnounce(`${CARDS[id].name} moved to position ${at + 1} of ${order.length}.`);
  };

  const endDrag = () => {
    pointer.current = null;
    setDragging(null);
    setDropAt(null);
  };

  /** The slot a pointer at this height would drop into: before the first card it is above the middle of. */
  const slotAt = (clientY: number): number => {
    const i = order.findIndex((id) => {
      const r = slots.current.get(id)?.getBoundingClientRect();
      return r ? clientY < r.top + r.height / 2 : false;
    });
    return i < 0 ? order.length : i;
  };

  const from = dragging ? order.indexOf(dragging) : -1;
  // Dropping a card just above or below itself changes nothing: show no line there.
  const showLine = (at: number) => dragging && dropAt === at && at !== from && at !== from + 1;

  const controls = (id: CardId, i: number): CardControls => ({
    collapsed: collapsed[id],
    toggle: () => toggle(id),
    gripProps: {
      "data-card-grip": id,
      "aria-label": `Move ${CARDS[id].name} (${i + 1} of ${order.length}). Drag, or use the up and down arrow keys.`,
      title: "Drag to move",
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        pointer.current = e.pointerId;
        setDragging(id);
        setDropAt(i);
      },
      onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
        if (pointer.current !== e.pointerId) return;
        if (e.clientY < EDGE) window.scrollBy(0, -EDGE_STEP);
        else if (e.clientY > window.innerHeight - EDGE) window.scrollBy(0, EDGE_STEP);
        const at = slotAt(e.clientY);
        if (at !== dropAt) setDropAt(at);
      },
      onPointerUp: (e: PointerEvent<HTMLButtonElement>) => {
        if (pointer.current !== e.pointerId) return;
        const at = slotAt(e.clientY);
        if (at !== from && at !== from + 1) moveTo(id, at > from ? at - 1 : at);
        endDrag();
      },
      onPointerCancel: endDrag,
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
        const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
        if (!step || i + step < 0 || i + step >= order.length) return;
        e.preventDefault();
        moveTo(id, i + step);
        // Moving the card re-inserts it, which drops focus: put it back on the grip.
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`[data-card-grip="${id}"]`)?.focus(),
        );
      },
    },
  });

  return (
    <div className={`${className ?? ""} ${dragging ? "cursor-grabbing select-none" : ""}`}>
      {order.map((id, i) => {
        const { Card } = CARDS[id];
        return (
          <div
            key={id}
            ref={(el) => {
              if (el) slots.current.set(id, el);
              else slots.current.delete(id);
            }}
            className={`relative min-w-0 transition-opacity ${dragging === id ? "opacity-50" : ""}`}
          >
            {showLine(i) && <DropLine edge="top" />}
            {i === order.length - 1 && showLine(i + 1) && <DropLine edge="bottom" />}
            <CardContext.Provider value={controls(id, i)}>
              <Card />
            </CardContext.Provider>
          </div>
        );
      })}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
    </div>
  );
}

/** Where the dragged card will land: a line in the middle of the gap between cards. */
function DropLine({ edge }: { edge: "top" | "bottom" }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 z-20 h-[3px] rounded-full bg-accent ${
        edge === "top" ? "-top-[10.5px]" : "-bottom-[10.5px]"
      }`}
    />
  );
}
