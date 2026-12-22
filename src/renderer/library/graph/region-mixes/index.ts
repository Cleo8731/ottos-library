// Every way the graph can be shaded (region-mix.ts), the one in use first. The others were made beside it when the user chose, and are
// kept so they can be tried, or offered as a choice, later (the user, 2026-12-21).
import { shadeCrossfade } from "../region-crossfade.ts";
import type { RegionMix } from "../region-mix.ts";
import { mixes as bridge } from "./bridge.ts";
import { mixes as land } from "./land.ts";
import { mixes as lens } from "./lens.ts";
import { mixes as textures } from "./textures.ts";

export const CROSSFADE: RegionMix = {
  name: "crossfade",
  idea: "The colour runs across a group of shared notes: each side has the colour of the course it faces.",
  shade: shadeCrossfade,
};

export const MIXES: readonly RegionMix[] = [CROSSFADE, ...bridge, ...textures, ...land, ...lens];
