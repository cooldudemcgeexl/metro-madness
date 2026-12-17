// The order of the cards in the right column and which are collapsed, saved per browser.
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** The right column's cards, in their default order. */
export const CARD_IDS = ["map", "timeline", "compare", "runsheet", "method"] as const;
export type CardId = (typeof CARD_IDS)[number];

/** Cards open on a first visit; the rest start collapsed. */
const OPEN_BY_DEFAULT: readonly CardId[] = ["map", "timeline"];

interface CardLayout {
  order: CardId[];
  collapsed: Record<CardId, boolean>;
  toggle: (id: CardId) => void;
  /** Moves a card so it sits at `index` in the order (counted after taking it out). */
  move: (id: CardId, index: number) => void;
}

const defaultCollapsed = () =>
  Object.fromEntries(CARD_IDS.map((id) => [id, !OPEN_BY_DEFAULT.includes(id)])) as Record<
    CardId,
    boolean
  >;

const isCard = (v: unknown): v is CardId => CARD_IDS.includes(v as CardId);

/** A saved order with unknown cards dropped and new ones added at their default place. */
function sanitizeOrder(saved: unknown): CardId[] {
  const kept = Array.isArray(saved) ? [...new Set(saved.filter(isCard))] : [];
  for (const id of CARD_IDS) {
    if (kept.includes(id)) continue;
    // after the card it follows by default, or first
    const before = CARD_IDS.slice(0, CARD_IDS.indexOf(id)).findLast((b) => kept.includes(b));
    kept.splice(before ? kept.indexOf(before) + 1 : 0, 0, id);
  }
  return kept;
}

export const useCardLayout = create<CardLayout>()(
  persist(
    (set) => ({
      order: [...CARD_IDS],
      collapsed: defaultCollapsed(),
      toggle: (id) => set((s) => ({ collapsed: { ...s.collapsed, [id]: !s.collapsed[id] } })),
      move: (id, index) =>
        set((s) => {
          const order = s.order.filter((c) => c !== id);
          order.splice(Math.max(0, Math.min(index, order.length)), 0, id);
          return { order };
        }),
    }),
    {
      name: "tcr-cards",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ order: s.order, collapsed: s.collapsed }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Pick<CardLayout, "order" | "collapsed">>;
        const collapsed = defaultCollapsed();
        for (const id of CARD_IDS) {
          const v = p.collapsed?.[id];
          if (typeof v === "boolean") collapsed[id] = v;
        }
        return { ...current, order: sanitizeOrder(p.order), collapsed };
      },
    },
  ),
);
