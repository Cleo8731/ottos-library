// The migrations in the SQLite the app runs on. Electron brings its own, which can be newer than the one Node runs these tests with, and the two
// can store the same statement's result differently. So the check runs in Electron's own program, started as plain Node.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const electron = createRequire(import.meta.url)("electron") as string;
const core = (file: string): string => JSON.stringify(pathToFileURL(join(import.meta.dirname, "..", "src", "core", file)).href);

/** Brings a record from `from` to today's form in the app's own SQLite, with one waiting Practice plan in it, and gives that plan as it is then. */
function upgradedPlan(from: number, bank: string): { bank: unknown } {
  const dir = mkdtempSync(join(tmpdir(), "otto-migrations-"));
  try {
    const script = join(dir, "upgrade.mjs");
    writeFileSync(script, `
      import { openDbFile } from ${core("db.ts")};
      import { MIGRATIONS } from ${core("migrations.ts")};
      const file = ${JSON.stringify(join(dir, "study.db"))};
      const before = openDbFile(file, MIGRATIONS.filter((m) => m.version <= ${from}));
      before.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('cd', 'Codes', 'taught', 0, '2026-12-01T00:00:00Z')").run();
      before.prepare("INSERT INTO practice_plans (subject_code, status, plan, started_at) VALUES ('cd', 'ready', ?, '2026-12-01T00:00:00Z')").run(${JSON.stringify(`{"paragraph":"p","bank":${bank}}`)});
      before.close();
      const after = openDbFile(file);
      process.stdout.write("PLAN " + after.prepare("SELECT plan FROM practice_plans").get().plan);
      after.close();
    `);
    const out = execFileSync(electron, [script], { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    return JSON.parse(out.slice(out.indexOf("PLAN ") + 5)) as { bank: unknown };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a waiting Practice plan keeps its problems as a list through every version step, in the app's own SQLite", () => {
  const plan = upgradedPlan(70, `[{"key":"a","skills":["x","y"]}]`);
  assert.deepEqual(plan.bank, [{ key: "a", needs: ["x", "y"], practises: ["x", "y"], otherWays: [], beyond: null }]);
});

test("a plan whose problems were left as a text gets its list back", () => {
  const plan = upgradedPlan(77, JSON.stringify(`[{"key":"a","needs":["x"],"practises":["x"],"otherWays":[],"beyond":null}]`));
  assert.deepEqual(plan.bank, [{ key: "a", needs: ["x"], practises: ["x"], otherWays: [], beyond: null }]);
});
