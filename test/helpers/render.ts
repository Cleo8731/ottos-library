// Loads the window's React components in Node and renders them to HTML, so a test can check
// what the user would see for a given state. Vite compiles the TSX the way the app's build
// does; nothing runs in a browser, so clicks are tested through the components' props
// (a question takes its response as a prop) rather than by clicking.
import { resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

const root = resolve(import.meta.dirname, "../..");

/** A button that starts a model's work holds its resting label in a face wrapper (WorkButton.tsx); a test reads the label as the user does, so a wrapper with only words in it is taken away. */
const unwrapFace = (markup: string): string => markup.replace(/<span class="work-face">([^<]*)<\/span>/g, "$1");

export interface Renderer {
  /** Loads a module of the window's code by its path from the project root, such as "src/renderer/learn/blocks.tsx". */
  load<T = Record<string, unknown>>(path: string): Promise<T>;
  html(element: ReactElement): string;
  close(): Promise<void>;
}

export async function startRenderer(): Promise<Renderer> {
  const server: ViteDevServer = await createServer({
    root,
    configFile: false,
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  return {
    load: (path) => server.ssrLoadModule(`/${path}`) as Promise<never>,
    html: (element) => unwrapFace(renderToStaticMarkup(element)),
    close: () => server.close(),
  };
}
