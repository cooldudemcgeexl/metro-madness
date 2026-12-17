import { createContext, type ButtonHTMLAttributes } from "react";

/** What a Panel needs to act as a movable, collapsible card. Absent for fixed panels. */
export interface CardControls {
  collapsed: boolean;
  toggle: () => void;
  /** Spread onto the card's grip button: drag it (pointer events), or use the arrow keys, to move the card. */
  gripProps: ButtonHTMLAttributes<HTMLButtonElement> & { "data-card-grip": string };
}

export const CardContext = createContext<CardControls | null>(null);
