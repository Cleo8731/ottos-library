import { test } from "node:test";
import assert from "node:assert/strict";
import { SHOTS_ENV, shotsMode, shotsSwitches, shotsWindow } from "../src/main/shots-mode.ts";

// Screenshot mode (OTTO_SHOTS=1) changes how the window starts; the normal app must start exactly as before.

test("without OTTO_SHOTS=1 nothing changes: no switch, no window option", () => {
  for (const env of [{}, { [SHOTS_ENV]: "" }, { [SHOTS_ENV]: "0" }, { [SHOTS_ENV]: "true" }, { OTTO_CDP_PORT: "9355" }]) {
    assert.equal(shotsMode(env), false);
    assert.deepEqual(shotsSwitches(env, "SomeFeature"), []);
    assert.equal(shotsWindow(env), undefined);
  }
});

test("with OTTO_SHOTS=1 the occlusion check and background slowing are switched off", () => {
  const env = { [SHOTS_ENV]: "1" };
  assert.equal(shotsMode(env), true);
  const switches = shotsSwitches(env);
  const names = switches.map((s) => s.name);
  assert.ok(names.includes("disable-backgrounding-occluded-windows"));
  assert.ok(names.includes("disable-renderer-backgrounding"));
  assert.equal(switches.find((s) => s.name === "disable-features")?.value, "CalculateNativeWinOcclusion");
});

test("disable-features keeps what it already held, once", () => {
  const env = { [SHOTS_ENV]: "1" };
  assert.equal(shotsSwitches(env, "A,B").find((s) => s.name === "disable-features")?.value, "A,B,CalculateNativeWinOcclusion");
  assert.equal(shotsSwitches(env, "CalculateNativeWinOcclusion,A").find((s) => s.name === "disable-features")?.value, "CalculateNativeWinOcclusion,A");
});

test("with OTTO_SHOTS=1 the window is off screen, unfocusable, off the taskbar and keeps drawing in the background", () => {
  const win = shotsWindow({ [SHOTS_ENV]: "1" });
  assert.ok(win !== undefined);
  assert.equal(win.options.focusable, false);
  assert.equal(win.options.skipTaskbar, true);
  assert.ok((win.options.x ?? 0) < -10_000 && (win.options.y ?? 0) < -10_000);
  assert.equal(win.webPreferences.backgroundThrottling, false);
  assert.equal(win.quiet, true);
});
