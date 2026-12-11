// Builds the dummy study folders for the visual overhaul (milestone 4, step 1): invented data only, no model call, and never the
// user's real study folder. Every folder in scripts/design-folders.ts gets a study folder, a backups folder and an Electron data
// folder under one parent, `%USERPROFILE%\Otto Design Dummy` unless OTTO_DESIGN_DIR names another.
//
//   npm run seed:design                    wipes the dummy folders and builds them all again
//   npm run seed:design -- full blank      builds only the named folders
//
// What it wipes: the parent's `studies`, `backups` and `userdata` folders, and nothing else (the parent's `shots` folder keeps the
// screenshots). It refuses to run if the parent is, holds or sits inside the real study folder or its backups, and it refuses a
// parent that is not empty and has no marker file of its own, so a wrong OTTO_DESIGN_DIR can never wipe a real folder.
//
// Each folder is filled by running the project's seed scripts against it (each in its own process, with OTTO_STUDY_DIR set, so a
// seed can never write anywhere else) and, for the states no seed makes, the "own" steps at the end of this file.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

import { writeSampleFiles } from "./design-sample-files.ts";
import { DESIGN_FOLDERS, type DesignFolder } from "./design-folders.ts";
import { studyDirPath } from "../src/core/study-folder.ts";
import { backupDirPath } from "../src/core/backup/backup-folder.ts";

const MARKER = ".otto-design-dummy";
const STEP_FLAG = "--own-step";

/** The parent of every dummy folder. */
export function designParent(): string {
  const chosen = process.env["OTTO_DESIGN_DIR"];
  return resolve(chosen !== undefined && chosen.trim() !== "" ? chosen : join(homedir(), "Otto Design Dummy"));
}

/** The three folders a dummy folder uses, under the parent. */
export function designPaths(parent: string, name: string): { study: string; backups: string; userData: string } {
  return { study: join(parent, "studies", name), backups: join(parent, "backups", name), userData: join(parent, "userdata", name) };
}

/** True when `inner` is `outer` or lies inside it. */
const inside = (outer: string, inner: string): boolean => {
  const r = relative(outer.toLowerCase(), inner.toLowerCase());
  return r === "" || (!r.startsWith("..") && !r.startsWith(sep) && !/^[a-z]:/i.test(r));
};

/** Stops a run whose parent could touch the real study folder or its backups, or a folder that is not a dummy parent. */
function checkParent(parent: string): void {
  const real = [studyDirPath({}), backupDirPath({})];
  for (const r of real) {
    if (inside(parent, resolve(r)) || inside(resolve(r), parent)) throw new Error(`${parent} is, holds or sits inside ${r}. It must be a folder of its own.`);
  }
  if (existsSync(parent) && !existsSync(join(parent, MARKER)) && readdirSync(parent).length > 0) {
    throw new Error(`${parent} is not empty and was not made by this script (no ${MARKER} file in it). Pick another OTTO_DESIGN_DIR.`);
  }
}

/** The environment a step runs in: the folder's own paths, calls off, and nothing from the user's own setup that could reach a real folder. */
function stepEnv(parent: string, folder: DesignFolder): NodeJS.ProcessEnv {
  const p = designPaths(parent, folder.name);
  return {
    ...process.env,
    OTTO_STUDY_DIR: p.study,
    OTTO_BACKUP_DIR: p.backups,
    OTTO_USER_DATA_DIR: p.userData,
    OTTO_NO_CALLS: "1",
    // The note numbers Practice's seed starts at, so its notes never replace the sample notes cd-01 to cd-09 and sd-01 to sd-07.
    SEED_PRACTICE_NOTE_BASE: "10",
  };
}

function buildFolder(parent: string, folder: DesignFolder): void {
  const p = designPaths(parent, folder.name);
  mkdirSync(p.study, { recursive: true });
  mkdirSync(p.backups, { recursive: true });
  // A folder that shows the failed-backup notice gets a failed backup record dated far ahead, so it stays the newest record after the
  // start-up backup of the run, and an older good one for the "last good backup" line.
  if (folder.backupBroken === true) {
    for (const [name, at, ok] of [["2026-12-01T09-00-00Z", "2026-12-01T09:00:00Z", true], ["2099-01-01T00-00-00Z-FAILED", "2099-01-01T00:00:00Z", false]] as const) {
      mkdirSync(join(p.backups, name), { recursive: true });
      const record = { name, at, reason: "daily", ok, error: ok ? null : "The copy of the database could not be checked (a sample failure for the screenshots).", durationMs: 800, sizeBytes: 1_000_000, databaseCheck: ok ? "ok" : null, notes: { kind: "none", head: null }, sourceFiles: null };
      writeFileSync(join(p.backups, name, "backup.json"), JSON.stringify(record, null, 2));
    }
  }
  mkdirSync(p.userData, { recursive: true });
  const env = stepEnv(parent, folder);
  for (const step of folder.steps) {
    const own = step.run.startsWith("own:");
    const args = own ? [join(import.meta.dirname, "seed-design.ts"), STEP_FLAG, step.run.slice(4)] : [join(import.meta.dirname, step.run), ...(step.args ?? [])];
    // A seed's own output is kept short: the last line says what it did.
    const ran = spawnSync(process.execPath, args, { env, encoding: "utf8", timeout: 300_000 });
    if (ran.status !== 0) throw new Error(`${folder.name}: the step ${step.run} ${(step.args ?? []).join(" ")} failed:\n${ran.stdout}\n${ran.stderr}`);
  }
  console.log(`${folder.name}: ${folder.steps.length} steps, ${p.study}`);
}

async function main(): Promise<void> {
  const parent = designParent();
  checkParent(parent);
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const unknown = wanted.filter((w) => !DESIGN_FOLDERS.some((f) => f.name === w));
  if (unknown.length > 0) throw new Error(`No dummy folder is called ${unknown.join(", ")}. The folders are: ${DESIGN_FOLDERS.map((f) => f.name).join(", ")}.`);
  const chosen = wanted.length === 0 ? DESIGN_FOLDERS : DESIGN_FOLDERS.filter((f) => wanted.includes(f.name));
  mkdirSync(parent, { recursive: true });
  writeFileSync(join(parent, MARKER), "Made by scripts/seed-design.ts. Its studies, backups and userdata folders are wiped and made again at each run.\n");
  for (const sub of ["studies", "backups", "userdata"]) {
    for (const f of chosen) rmSync(join(parent, sub, f.name), { recursive: true, force: true });
  }
  await writeSampleFiles(parent);
  for (const folder of chosen) buildFolder(parent, folder);
}

// ---- The own steps: the states no seed script makes ---------------------------------------------------------------------------

async function ownStep(name: string): Promise<void> {
  const { ownSteps } = await import("./seed-design-steps.ts");
  const step = ownSteps[name];
  if (step === undefined) throw new Error(`No own step is called ${name}.`);
  await step();
}

if (import.meta.main) {
  const i = process.argv.indexOf(STEP_FLAG);
  if (i >= 0) await ownStep(process.argv[i + 1] as string);
  else await main();
}
