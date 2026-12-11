// A pairing question in Review's quiz (RD-25): the left items in one column, the right items in another, and a line for
// each pair the user has made. A pair is made by pressing one item and then an item of the other column, or by dragging
// from one to the other. An item has one partner at most, so a new line takes the place of any line either end had.
// With the keyboard: Tab or the arrow keys move between the items (Left and Right cross to the other column), and Space
// presses one. Enter presses one too while the answer is not complete or a press waits for its partner; after that it is
// Submit, as everywhere in the quiz.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import type { QuizOption } from "../../shared/review-session.ts";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";

type Side = "left" | "right";

/** One item of the board: its column and its id. */
interface End {
  side: Side;
  id: string;
}

/** `pairs` (left id to right id) after `left` is joined to `right`: both lose the partner they had. */
export function pairsAfterJoin(pairs: Readonly<Record<string, string>>, left: string, right: string): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [l, r] of Object.entries(pairs)) if (l !== left && r !== right) next[l] = r;
  next[left] = right;
  return next;
}

/** The pointer must move this many pixels before a press becomes a drag, so a shaky click is still a click. */
const DRAG_START_PX = 4;

interface Point {
  x: number;
  y: number;
}

const keyOf = (end: End): string => `${end.side}:${end.id}`;

/** The curve from a left item's edge to a right item's edge: it leaves and arrives level, so lines that cross stay easy to follow. */
function curve(from: Point, to: Point): string {
  const bend = (to.x - from.x) / 2;
  return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
}

interface Props {
  left: readonly QuizOption[];
  right: readonly QuizOption[];
  /** Left id to right id, for the pairs made so far. */
  pairs: Readonly<Record<string, string>>;
  disabled: boolean;
  onPairs: (pairs: Record<string, string>) => void;
}

export function MatchBoard({ left, right, pairs, disabled, onPairs }: Props): ReactElement {
  const board = useRef<HTMLDivElement>(null);
  // The item pressed first, which waits for its partner.
  const [picked, setPicked] = useState<End | null>(null);
  // A drag under way: where it began, where the pointer is (in the board's own pixels), and the item under the pointer that could end it.
  const [pull, setPull] = useState<{ from: End; at: Point; over: string | null } | null>(null);
  // The item under the mouse or holding the focus: its line is drawn stronger.
  const [hot, setHot] = useState<string | null>(null);
  // Where each item's line begins or ends: the middle of its inner edge, in the board's own pixels.
  const [spots, setSpots] = useState<Readonly<Record<string, Point>>>({});

  useLayoutEffect(() => {
    const el = board.current;
    if (el === null) return;
    const measure = (): void => {
      const box = el.getBoundingClientRect();
      const next: Record<string, Point> = {};
      for (const item of el.querySelectorAll<HTMLElement>("[data-match-id]")) {
        const r = item.getBoundingClientRect();
        const side = item.dataset["matchSide"] as Side;
        next[`${side}:${item.dataset["matchId"] ?? ""}`] = { x: Math.round((side === "left" ? r.right : r.left) - box.left), y: Math.round(r.top + r.height / 2 - box.top) };
      }
      setSpots((now) => {
        const keys = Object.keys(next);
        const same = keys.length === Object.keys(now).length && keys.every((k) => now[k]?.x === next[k]?.x && now[k]?.y === next[k]?.y);
        return same ? now : next;
      });
    };
    measure();
    // The items change size when the window does, and when the maths in them has been drawn.
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    for (const item of el.querySelectorAll("[data-match-id]")) watcher.observe(item);
    return () => watcher.disconnect();
  }, [left, right]);

  const join = (a: End, b: End): void => {
    if (a.side === b.side) return;
    const [l, r] = a.side === "left" ? [a, b] : [b, a];
    onPairs(pairsAfterJoin(pairs, l.id, r.id));
  };

  // What a drag needs at its end, kept current for the listeners on the window.
  const latest = useRef({ join });
  latest.current = { join };
  // True from the end of a drag until the click the browser sends after it, which must not count as a press.
  const afterDrag = useRef(false);
  // Takes the window's listeners off: set while a button is held down on an item.
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  /** The item of this board under a point of the window, or null. */
  const itemAt = (x: number, y: number): End | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-match-id]");
    if (el === null || el === undefined || !(board.current?.contains(el) ?? false)) return null;
    return { side: el.dataset["matchSide"] as Side, id: el.dataset["matchId"] ?? "" };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>, from: End): void => {
    if (disabled || e.button !== 0) return;
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    const onMove = (m: PointerEvent): void => {
      if (!dragging && Math.hypot(m.clientX - start.x, m.clientY - start.y) < DRAG_START_PX) return;
      dragging = true;
      const box = board.current?.getBoundingClientRect();
      if (box === undefined) return;
      const under = itemAt(m.clientX, m.clientY);
      setPull({ from, at: { x: m.clientX - box.left, y: m.clientY - box.top }, over: under !== null && under.side !== from.side ? keyOf(under) : null });
    };
    const onUp = (u: PointerEvent): void => {
      stop();
      if (!dragging) return;
      afterDrag.current = true;
      window.setTimeout(() => (afterDrag.current = false), 0);
      const to = u.type === "pointerup" ? itemAt(u.clientX, u.clientY) : null;
      if (to !== null && to.side !== from.side) {
        latest.current.join(from, to);
        setPicked(null);
      }
      setPull(null);
    };
    const stop = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      stopDrag.current = null;
    };
    stopDrag.current?.();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    stopDrag.current = stop;
  };

  const press = (end: End): void => {
    if (disabled) return;
    if (picked === null) setPicked(end);
    else if (picked.side === end.side) setPicked(picked.id === end.id ? null : end);
    else {
      join(picked, end);
      setPicked(null);
    }
  };

  const complete = left.every((l) => pairs[l.id] !== undefined);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, end: End, row: number): void => {
    if (disabled || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === " " || (e.key === "Enter" && (picked !== null || !complete))) {
      e.preventDefault();
      press(end);
    } else if (e.key === "Escape" && picked !== null) {
      e.preventDefault();
      setPicked(null);
    } else if ((e.key === "ArrowRight" && end.side === "left") || (e.key === "ArrowLeft" && end.side === "right")) {
      // Across to the item on the same row of the other column.
      const other = (end.side === "left" ? right : left)[row];
      if (other === undefined) return;
      e.preventDefault();
      board.current?.querySelector<HTMLElement>(`[data-match-side="${end.side === "left" ? "right" : "left"}"][data-match-id="${other.id}"]`)?.focus();
    }
  };

  const partnerOfRight = (id: string): string | undefined => Object.keys(pairs).find((l) => pairs[l] === id);
  const textOf = (items: readonly QuizOption[], id: string | undefined): string => items.find((i) => i.id === id)?.text ?? "";

  const column = (side: Side, items: readonly QuizOption[]): ReactElement => (
    <div className="match-side" role="group" aria-label={side === "left" ? "Items on the left" : "Items on the right"} data-arrow-nav="vertical">
      {items.map((item, row) => {
        const end: End = { side, id: item.id };
        const key = keyOf(end);
        const partner = side === "left" ? textOf(right, pairs[item.id]) : textOf(left, partnerOfRight(item.id));
        const isPicked = picked !== null && keyOf(picked) === key;
        const pulledFrom = pull !== null && keyOf(pull.from) === key;
        const classes = ["match-item", side, ...(partner === "" ? [] : ["joined"]), ...(isPicked || pulledFrom ? ["picked"] : []), ...(pull?.over === key ? ["target"] : [])];
        return (
          <div
            key={item.id}
            className={classes.join(" ")}
            style={{ gridRow: row + 1 }}
            role="button"
            aria-pressed={isPicked}
            aria-disabled={disabled}
            tabIndex={disabled ? -1 : 0}
            data-arrow-item
            data-match-side={side}
            data-match-id={item.id}
            onClick={() => {
              if (afterDrag.current) afterDrag.current = false;
              else press(end);
            }}
            onPointerDown={(e) => onPointerDown(e, end)}
            onKeyDown={(e) => onKeyDown(e, end, row)}
            onPointerEnter={() => setHot(key)}
            onPointerLeave={() => setHot((now) => (now === key ? null : now))}
            onFocus={() => setHot(key)}
            onBlur={() => setHot((now) => (now === key ? null : now))}
          >
            <span className="match-text">
              <LessonMarkdown text={item.text} inline />
            </span>
            {partner !== "" && <span className="visually-hidden">, joined to: {partner}</span>}
          </div>
        );
      })}
    </div>
  );

  const waiting = picked ?? pull?.from ?? null;
  const pullFrom = pull === null ? undefined : spots[keyOf(pull.from)];
  return (
    <div className={["match-board", ...(disabled ? ["locked"] : []), ...(waiting === null ? [] : [`waiting-${waiting.side}`]), ...(pull === null ? [] : ["pulling"])].join(" ")} ref={board}>
      {column("left", left)}
      {column("right", right)}
      {/* The lines and the dot at each item's inner edge. Drawn over the board, and never in the way of the mouse. */}
      <svg className="match-lines" aria-hidden="true">
        {Object.entries(pairs).map(([l, r]) => {
          const from = spots[`left:${l}`];
          const to = spots[`right:${r}`];
          if (from === undefined || to === undefined) return null;
          return <path key={`${l}-${r}`} className={`match-line ${hot === `left:${l}` || hot === `right:${r}` ? "hot" : ""}`} d={curve(from, to)} pathLength={1} />;
        })}
        {pull !== null && pullFrom !== undefined && <path className="match-line pull" d={pull.from.side === "left" ? curve(pullFrom, pull.at) : curve(pull.at, pullFrom)} />}
        {[...left.map((l) => ({ side: "left", id: l.id, joined: pairs[l.id] !== undefined })), ...right.map((r) => ({ side: "right", id: r.id, joined: partnerOfRight(r.id) !== undefined }))].map(({ side, id, joined }) => {
          const key = `${side}:${id}`;
          const at = spots[key];
          if (at === undefined) return null;
          const live = joined || (waiting !== null && keyOf(waiting) === key) || pull?.over === key;
          return <circle key={key} className={`match-dot ${side} ${live ? "joined" : ""}`} cx={at.x} cy={at.y} r={4.5} />;
        })}
      </svg>
    </div>
  );
}
