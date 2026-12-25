// A field for one day that needs no button after it (the user, 2026-12-24): a day picked in the calendar holds at once. A day typed
// with the keys passes through other days on the way (the year 2 before the year 2027), so it holds when Enter is pressed or the field
// is left. Escape, or leaving it with no new day in it, puts back the day it had.
import { useEffect, useRef, useState, type ComponentProps, type ReactElement } from "react";

interface Props extends Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "onBlur" | "onKeyDown"> {
  /** The day it holds now; empty for none. */
  day: string;
  onDay: (day: string) => void;
  /** The field was left with no new day. `byKey`: with Escape, so the keyboard has nowhere to be yet. */
  onLeave?: (byKey: boolean) => void;
  /** Shows the calendar as the field appears, where a button has just asked for it. */
  opens?: boolean;
}

export function DayField({ day, onDay, onLeave, opens = false, ...rest }: Props): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(day);
  const typing = useRef(false);
  useEffect(() => setShown(day), [day]);
  useEffect(() => {
    if (!opens) return;
    input.current?.focus();
    try {
      input.current?.showPicker();
    } catch {
      // The browser shows the calendar only right after a press. The field is there without it.
    }
  }, [opens]);
  const settle = (value: string): boolean => {
    typing.current = false;
    if (value === "" || value === day) return false;
    onDay(value);
    return true;
  };
  return (
    <input
      {...rest}
      ref={input}
      type="date"
      value={shown}
      onChange={(e) => {
        setShown(e.target.value);
        if (!typing.current) settle(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          settle(shown);
        } else if (e.key === "Escape") {
          setShown(day);
          typing.current = false;
          onLeave?.(true);
        } else if (e.key !== "Tab") typing.current = true;
      }}
      onBlur={(e) => {
        // The window lost the focus, not the field.
        if (e.currentTarget === e.currentTarget.ownerDocument.activeElement) return;
        if (settle(shown)) return;
        setShown(day);
        onLeave?.(false);
      }}
    />
  );
}
