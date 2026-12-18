// What an item's workspace holds but has not saved yet (the last words typed, the final answer, the handwritten pages as pictures), saved
// before something reads the saved work: a hint and Give up read the saved record, so the words typed a moment ago and the pages on the pad
// must be in it first. The workspace on screen offers its save here, by the item; the hint and Give up ask for it.
import { useEffect, useRef } from "react";

/** A workspace's save: resolves once everything is saved, with why it could not be, or null. */
type Save = () => Promise<string | null>;

const savers = new Map<number, Save>();

/** Offers the workspace's save for its item while it is on screen; the latest `save` is the one used. */
export function useSaveBeforeRead(itemId: number, save: Save): void {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    const offered = (): Promise<string | null> => latest.current();
    savers.set(itemId, offered);
    return () => {
      if (savers.get(itemId) === offered) savers.delete(itemId);
    };
  }, [itemId]);
}

/** Saves what the item's workspace holds now, and says why it could not, or null; nothing happens when no workspace is on screen. */
export async function saveBeforeRead(itemId: number): Promise<string | null> {
  return (await savers.get(itemId)?.()) ?? null;
}
