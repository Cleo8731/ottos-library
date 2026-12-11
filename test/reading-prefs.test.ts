import { test } from "node:test";
import assert from "node:assert/strict";
import { parseShowByline } from "../src/renderer/reading-prefs.ts";
import { loadShowByline, saveShowByline, subscribeShowByline } from "../src/renderer/reading-store.ts";

test("the byline choice is off unless the stored value is exactly 1", () => {
  for (const stored of [null, undefined, "", "0", "true", "on", "yes", " 1"]) assert.equal(parseShowByline(stored), false, String(stored));
  assert.equal(parseShowByline("1"), true);
});

test("the byline choice starts off, is saved and loaded back, and tells a listener when it changes", () => {
  const items = new Map<string, string>();
  const stub = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) };
  const host = globalThis as unknown as { window?: unknown };
  const before = host.window;
  host.window = { localStorage: stub };
  let calls = 0;
  const stop = subscribeShowByline(() => void (calls += 1));
  try {
    assert.equal(loadShowByline(), false, "nothing stored: off");
    saveShowByline(true);
    assert.equal(items.get("otto.reading.byline"), "1");
    assert.equal(loadShowByline(), true);
    saveShowByline(false);
    assert.equal(loadShowByline(), false);
    assert.equal(calls, 2, "each save tells the listener once");
    stop();
    saveShowByline(true);
    assert.equal(calls, 2, "a stopped listener hears nothing");
    items.set("otto.reading.byline", "garbage");
    assert.equal(loadShowByline(), false, "an unreadable stored value is off");
  } finally {
    stop();
    saveShowByline(false);
    host.window = before;
  }
});

test("without usable storage the byline choice lasts for the window", () => {
  const host = globalThis as unknown as { window?: unknown };
  const before = host.window;
  host.window = {
    localStorage: {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    },
  };
  try {
    saveShowByline(true);
    assert.equal(loadShowByline(), true);
  } finally {
    saveShowByline(false);
    host.window = before;
  }
});
