// The order of Home's parts and of the side bar's places. App.tsx has no screen test, so the first test reads its Home block
// and checks the order of its parts; the grid and the side bar are checked from the constants and a render of the grid.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement, type ComponentType } from "react";
import { HOME_BOXES } from "../src/renderer/home/home-boxes.ts";
import { SIDEBAR_FOOT, SIDEBAR_MODES, SIDEBAR_UPPER } from "../src/renderer/views.ts";
import { VIEWS } from "../src/shared/api.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let HomeGrid: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  HomeGrid = (await r.load<{ HomeGrid: typeof HomeGrid }>("src/renderer/home/HomeGrid.tsx")).HomeGrid;
});
after(async () => {
  await r.close();
});

test("Home lists Needs you (the goal banners, then the course banners) first, then the four boxes, then the other parts", () => {
  const source = readFileSync("src/renderer/App.tsx", "utf8");
  const parts = [...source.matchAll(/\{view === "home" && (?:\(\s*)?<(\w+)/g)].map((m) => m[1]);
  assert.deepEqual(parts, ["HomeAttention", "HomeGrid", "ProgressLines", "BackupNotice"]);
  const attention = readFileSync("src/renderer/home/HomeAttention.tsx", "utf8");
  assert.ok(attention.indexOf("<GoalDateCards") < attention.indexOf("<CourseBanners"), "inside Needs you: the goal banners, then the course banners");
});

test("the grid's boxes are Review and Practice on the top row, Lessons and Explore under them", () => {
  assert.deepEqual([...HOME_BOXES], ["review", "practice", "learn", "explore"]);
  const none = (): void => undefined;
  const html = r.html(createElement(HomeGrid, { onOpenReview: none, onKeepGoing: none, onOpenGoals: none, onOpenPractice: none, onOpenConversation: none, onStartLesson: none }));
  const headings = [...html.matchAll(/<h2 class="home-box-title">([^<]*)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(headings, ["Review", "Practice", "Lessons", "Explore"]);
});

test("the Explore box says only that Explore is not built, and has no button", () => {
  const none = (): void => undefined;
  const html = r.html(createElement(HomeGrid, { onOpenReview: none, onKeepGoing: none, onOpenGoals: none, onOpenPractice: none, onOpenConversation: none, onStartLesson: none }));
  const explore = html.slice(html.indexOf('aria-label="Explore"'));
  assert.match(explore, /Explore is not built yet\./);
  assert.ok(!/<button/.test(explore), "no button in the Explore box");
});

test("the side bar puts Home and the Library first, then Learn, Review, Practice and Explore, then Goals, Lifetime stats, Theme and Settings, and loses no place", () => {
  assert.deepEqual([...SIDEBAR_UPPER], ["home", "library"]);
  assert.deepEqual([...SIDEBAR_MODES], ["learn", "review", "practice", "explore"]);
  assert.deepEqual([...SIDEBAR_FOOT], ["goals", "lifetime", "theme", "settings"]);
  // Every place has exactly one button, in one of the three groups.
  assert.deepEqual([...SIDEBAR_UPPER, ...SIDEBAR_MODES, ...SIDEBAR_FOOT].sort(), [...VIEWS].sort());
});
