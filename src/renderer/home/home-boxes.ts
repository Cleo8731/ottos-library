// Which boxes Home's grid holds and in what order: left to right, top to bottom, so the first two are the top row.
// Change the order here and nowhere else.
import type { Mode } from "../../shared/api.ts";

export type HomeBoxMode = Exclude<Mode, "library">;

export const HOME_BOXES: readonly HomeBoxMode[] = ["review", "practice", "learn", "explore"];
