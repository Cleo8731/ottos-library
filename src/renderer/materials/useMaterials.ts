// A course's materials as the window shows them, kept fresh while the main process takes files in, sorts them and reads them
// for problems, and while the course's plan moves on (a confirmed plan starts the reading for problems).
import { readForWork } from "../lasting.ts";
import { useEffect, useState } from "react";
import type { MaterialsView } from "../../shared/materials.ts";

/** The materials of one course; null until they are read. */
export function useMaterials(subject: string): MaterialsView | null {
  const [view, setView] = useState<MaterialsView | null>(null);
  useEffect(() => {
    let current = true;
    const load = (): void => void readForWork(window.otto.getMaterials(subject)).then((next) => current && setView(next));
    load();
    const stops = [window.otto.onMaterialsChanged(load), window.otto.onCoursesChanged(load)];
    return () => {
      current = false;
      stops.forEach((stop) => stop());
    };
  }, [subject]);
  return view;
}
