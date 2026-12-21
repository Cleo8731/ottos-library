// Exercise the same handlers and timers as the bridges, with one window to receive their messages.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "electron") return { url: "test:electron", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url !== "test:electron") return next(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: `
        export const sent = [];
        export const handlers = new Map();
        export const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) };
        export const BrowserWindow = { getAllWindows: () => [
          { isDestroyed: () => true },
          { isDestroyed: () => false, webContents: { send: (channel) => sent.push(channel) } }
        ] };
      `,
    };
  },
});
const { sent, handlers } = await import("electron") as unknown as { sent: string[]; handlers: Map<string, () => unknown> };
const { notifier, handlePress, fromPress } = await import("../src/main/press-bridge.ts");
hooks.deregister();

test("a press includes pending changes on its channels once, while other bursts keep their wait", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const files = notifier("files");
  const courses = notifier("courses");
  const fromAnotherBridge = notifier("courses");
  const review = notifier("review", 100);
  files();
  courses();
  review();
  t.mock.timers.tick(50);
  review();
  handlePress("read", () => {
    files();
    courses();
    fromAnotherBridge();
    files();
    return { ok: true };
  });
  assert.deepEqual(handlers.get("read")?.(), { ok: true });
  assert.deepEqual(sent.splice(0), ["files", "courses"]);
  t.mock.timers.tick(50);
  assert.deepEqual(sent.splice(0), ["review"]);
  t.mock.timers.tick(100);
  assert.deepEqual(sent, [], "the old timers send nothing");
});

test("a job's later changes and other work during an await keep their wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const changed = notifier("practice");
  const job = fromPress(async () => {
    changed();
    await Promise.resolve();
    changed();
  });
  assert.deepEqual(sent.splice(0), ["practice"]);
  changed();
  await job;
  t.mock.timers.tick(149);
  assert.deepEqual(sent, []);
  t.mock.timers.tick(1);
  assert.deepEqual(sent.splice(0), ["practice"]);
});
