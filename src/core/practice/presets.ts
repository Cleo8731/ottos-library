// The short menu of ways to practise a skill, on the yes page (PD-15) and beside a proposed recipe: "In the app, typed",
// "In the app, code", "On an outside site", "On paper". The planner's own recipe is "planned"; a recipe the user picks from the
// menu is one of these. Only the ways the subject allows are offered.
import type { Allowed, Recipe, RecipePreset } from "../../shared/practice.ts";

export const PLANNED = "planned";
export const CUSTOM = "custom";

interface Source {
  url: string;
  checksAnswers: boolean | null;
}

export interface PresetRecipe extends RecipePreset {
  recipe: Recipe;
}

const CHOSEN = "You chose this way of practising.";

/** The ways the subject allows, each as a recipe. `sources` are the sources the plan keeps (ticked). */
export function presetRecipes(allowed: Allowed, sources: readonly Source[]): PresetRecipe[] {
  const presets: PresetRecipe[] = [
    { id: "app_text", label: "In the app: type the answer, judged against key points", recipe: { workspaces: ["text_box"], checks: ["judge"], codeLanguage: null, microphone: false, sources: [], reason: CHOSEN } },
  ];
  const language = allowed.languages[0];
  if (allowed.codeBox && language !== undefined) {
    presets.push({ id: "app_code", label: "In the app: write code, checked by tests", recipe: { workspaces: ["code_box"], checks: ["tests"], codeLanguage: language, microphone: false, sources: [], reason: CHOSEN } });
  }
  if (allowed.outsideSites && sources.length > 0) {
    const checking = sources.filter((s) => s.checksAnswers === true);
    const chosen = checking.length > 0 ? checking : sources;
    presets.push({
      id: "outside",
      label: "On an outside site",
      recipe: { workspaces: ["outside_site"], checks: checking.length > 0 ? ["outside_verdict", "judge"] : ["judge"], codeLanguage: null, microphone: false, sources: chosen.map((s) => s.url), reason: CHOSEN },
    });
  }
  if (allowed.paper) {
    presets.push({ id: "paper", label: "On paper, with a photo", recipe: { workspaces: ["paper"], checks: ["judge"], codeLanguage: null, microphone: false, sources: [], reason: CHOSEN } });
  }
  return presets;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/** Which preset a recipe is, by its workspaces and checks; "custom" when it is none of them. */
export function presetOf(recipe: Recipe, presets: readonly PresetRecipe[]): string {
  return presets.find((p) => sameSet(p.recipe.workspaces, recipe.workspaces) && sameSet(p.recipe.checks, recipe.checks))?.id ?? CUSTOM;
}
