// The bar that stays at the bottom of a long page (the quiz's actions, the review screen's Continue). Its look is
// `.bottom-bar` in styles.css. The bar is the step's main row (an `.action-row`): the forward button at the right,
// whatever steps aside to its left.
//
// A Practice item's main buttons come from several components but sit in one place, the right end of the item's bar at
// the bottom, so the item provides that element (BarSlot) and each component puts its buttons into it with InBottomBar. Where
// no page provides one, InBottomBar draws its own bar where it stands.
import { createContext, useContext, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The element that holds a page's bar, once the page has drawn it; null until then, and where there is no page to hold one. */
const BarSlot = createContext<HTMLElement | null>(null);
export const BarSlotProvider = BarSlot.Provider;

/** The bar's element as the page provides it, so a part of the page can pass it on or give its own instead (a popped-out side). */
export function useBarSlot(): HTMLElement | null {
  return useContext(BarSlot);
}

/** Puts the buttons of a step's main row into the page's bar. */
export function InBottomBar({ children }: { children: ReactNode }): ReactElement {
  const slot = useContext(BarSlot);
  if (slot === null) return <div className="bottom-bar action-row">{children}</div>;
  return createPortal(children, slot);
}
