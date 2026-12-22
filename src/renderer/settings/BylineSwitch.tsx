// Settings > LLM: the switch for the small line under a text that names the model that wrote it. The choice is kept in
// this window's local storage (reading-store.ts), and waits for Apply (applying.tsx). It sits under the models' tray, since it is
// about which model wrote what.
import { useSyncExternalStore } from "react";
import { useDraft } from "../applying.tsx";
import { loadShowByline, saveShowByline, subscribeShowByline } from "../reading-store.ts";
import { SettingSwitch } from "./SettingSwitch.tsx";

export function BylineSwitch() {
  const saved = useSyncExternalStore(subscribeShowByline, loadShowByline, loadShowByline);
  const [showByline, setShowByline] = useDraft("llm/byline", saved, { name: "Show which model wrote each text", save: async (on) => saveShowByline(on) });
  return (
    <SettingSwitch name="Show which model wrote each text" on={showByline} onChange={setShowByline} place="above-start"
      tip={'A small grey line under the title of a lesson or note, such as "Written by Opus 5.5 · 2 Dec 2026".'} />
  );
}
