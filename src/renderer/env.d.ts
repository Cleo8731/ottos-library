/// <reference types="vite/client" />
// The bridge the preload script puts on the window.
import type { OttoApi } from "../shared/api.ts";

declare global {
  interface Window {
    otto: OttoApi;
  }
}
