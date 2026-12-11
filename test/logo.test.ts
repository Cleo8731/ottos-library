import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The icon file starts with the ICO header (reserved 0, type 1) and holds the sizes Windows asks for, up to 256 px.
test("the app icon is an ICO file with small and large sizes", () => {
  const ico = readFileSync("build/icon.ico");
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const count = ico.readUInt16LE(4);
  const sizes = Array.from({ length: count }, (_, i) => ico[6 + i * 16] || 256);
  for (const size of [16, 32, 48, 256]) assert.ok(sizes.includes(size), `icon.ico has no ${size} px image`);
});

test("the window names the icon when run from the project", () => {
  const main = readFileSync("src/main/index.ts", "utf8");
  assert.match(main, /icon: join\(app\.getAppPath\(\), "build", "icon\.ico"\)/);
});
