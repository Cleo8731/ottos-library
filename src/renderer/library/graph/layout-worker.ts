// Only the settling pass runs here. The canvas steps its own simulation once per frame for a drag or a change of settings.
import { layOut } from "./layout.ts";
import type { LayoutRequest } from "./view-layout.ts";

self.onmessage = ({ data }: MessageEvent<LayoutRequest>) => {
  const { drawn, places, forces, regions } = data;
  layOut(drawn.dots, drawn.lines, places, { forces, regions });
  self.postMessage(drawn.dots);
};
