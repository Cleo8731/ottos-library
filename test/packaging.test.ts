import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { unpackedPath } from "../src/core/calls/sign-in.ts";

test("a program inside the installed app's archive is found beside it, in app.asar.unpacked", () => {
  const inside = join("C:", "Programs", "Otto's Library", "resources", "app.asar", "node_modules", "x", "claude.exe");
  assert.equal(unpackedPath(inside), join("C:", "Programs", "Otto's Library", "resources", "app.asar.unpacked", "node_modules", "x", "claude.exe"));
  const project = join("C:", "Apps", "Otto's Library v2", "node_modules", "x", "claude.exe");
  assert.equal(unpackedPath(project), project);
  assert.ok(!unpackedPath(inside).includes(`app.asar.unpacked${sep}app.asar`));
});

test("the installer keeps Claude Code outside the archive and the settings folder stays the same", () => {
  const config = readFileSync("electron-builder.yml", "utf8");
  assert.match(config, /asarUnpack:\s*\n\s*- node_modules\/@anthropic-ai\/claude-agent-sdk-\*\/\*\*/);
  assert.match(config, /icon: build\/icon\.ico/);
  const main = readFileSync("src/main/index.ts", "utf8");
  assert.match(main, /app\.setPath\("userData", join\(app\.getPath\("appData"\), "ottos-library"\)\)/);
});
