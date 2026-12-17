// A box that scrolls by itself and keeps where it was scrolled to (scroll-place.ts): a list of the Library's courses side, of Learn's
// views, a page's panel. It is the element named by `as`, with the props given; `place` names what it shows, so a box that shows
// another thing (another course's list) goes to that thing's own place.
import { createElement, useRef, type HTMLAttributes, type ReactNode } from "react";
import { useScrollPlace } from "./scroll-place.ts";

interface Props extends HTMLAttributes<HTMLElement> {
  /** What the box shows; null while it is not drawn yet. */
  place: string | null;
  /** Whether the place outlives the visit (a list the user comes back to by any way), or is the visit's alone (a page). */
  keep?: boolean;
  /** The element the box is. */
  as?: "div" | "nav" | "section" | "main";
  children?: ReactNode;
  /** Other data the box carries, such as `data-design-rules`. */
  [data: `data-${string}`]: string | undefined;
}

export function KeptScroll({ place, keep = false, as = "div", children, ...props }: Props) {
  const box = useRef<HTMLElement>(null);
  useScrollPlace(box, place, { keep: keep && place !== null ? `scroll/${place}` : undefined });
  return createElement(as, { ...props, ref: box }, children);
}
