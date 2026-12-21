// The first banners of Home's "Needs you": what the user has to do before the providers their jobs are set to can work. Claude's
// sign-in card shows only when a job is set to a Claude model, and ChatGPT's or Gemini's tool is asked for when a job is set to one of
// that provider's models (the user, 2026-12-12). The asks are the ones Settings > LLM and the welcome page show
// (providers/Providers.tsx).
import type { ReactElement } from "react";
import { pointAt } from "../banner-target.ts";
import { openView } from "../nav.ts";
import { useModelSettings } from "../model-settings.ts";
import { ProviderAsksView, providersInUse, useToolsInUse } from "../providers/Providers.tsx";
import { useSignIn } from "../signin/SignInControls.tsx";

export function HomeProviderAsks(): ReactElement | null {
  const state = useModelSettings();
  const signIn = useSignIn();
  const { tools, again } = useToolsInUse(state);
  if (state === null) return null;
  return (
    <ProviderAsksView signIn={signIn} tools={tools} inUse={providersInUse(state)} onLookAgain={again} modelsWhere="Settings > LLM"
      onOpenModels={(tool) => {
        pointAt("settings", "models", tool);
        openView("settings", "target");
      }} />
  );
}
