// Takes the screenshots of the dummy study folders for the visual overhaul (milestone 4, step 2): every page and state, in light and dark.
//
//   npm run shots:design                       builds the app, then photographs every folder in both themes
//   npm run shots:design -- full blank         only the named folders
//   npm run shots:design -- --theme dark       only one theme (light or dark)
//   npm run shots:design -- --look workbench  shoots one of the app's two themes (workbench or reading-room), or both with --look both: PNGs go to
//                                              <parent>/shots/<look>/<theme>/ and each look has its own index.md, reports and unreached.md
//   npm run shots:design -- --no-build         does not build the app first (use after a build)
//   npm run shots:design -- --no-seed          does not build the folder again before each run (a run changes its folder, so only for a quick look)
//   npm run shots:design -- --packed           drives the packed app in dist/win-unpacked (made by `npm run dist`) instead of out/, builds
//                                              nothing, and puts its PNGs under <parent>/shots-packed/
//
// Each (folder, theme) run is: the folder is built again from nothing (scripts/seed-design.ts), then scripts/capture-screens.ts starts the
// built app (out/) on it and plays the folder's tour, scripts/design-tour/<folder>.json. The runs go one after another, never at once.
// The app's window is started in screenshot mode (src/main/shots-mode.ts, set by capture-screens.ts): off screen, unfocused and deaf to the
// mouse, so a run can go on while the user works and neither disturbs the other.
// PNGs go to <parent>/shots/<theme>/ (with --look: <parent>/shots/<look>/<theme>/), the reports to the shots folder's reports/, and its index.md lists every PNG with a line on
// what it shows. The parent is `%USERPROFILE%\Otto Design Dummy` (OTTO_DESIGN_DIR changes it); every run sets OTTO_STUDY_DIR, OTTO_BACKUP_DIR
// and OTTO_USER_DATA_DIR to folders under it and OTTO_NO_CALLS to the folder's mode, so the real study folder is never opened, and no
// model call can be made except in a folder whose calls are "on" (design-folders.ts says which, and why it starts no model work).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DESIGN_FOLDERS, type DesignFolder } from "./design-folders.ts";
import { designParent, designPaths } from "./seed-design.ts";
import { writeTextStyles } from "./text-styles.ts";

interface TourStep {
  name: string;
  about?: string;
}
interface Report {
  written: string[];
  problems: { step: string; problem: string }[];
}

/** The debugging port of the run's window. It is not 9333, which the real app's screenshot runs use. */
const CDP_PORT = process.env["OTTO_DESIGN_CDP_PORT"] ?? "9355";
/** A tour is stopped after this long, with whatever it had shot kept (the longest tour took 6 minutes in the first full run, 2026-12-02). */
const TOUR_TIMEOUT_MS = 40 * 60_000;

const args = process.argv.slice(2);
const flagValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const themes = ((): ("light" | "dark")[] => {
  const t = flagValue("--theme");
  if (t === undefined || t === "both") return ["light", "dark"];
  if (t === "light" || t === "dark") return [t];
  throw new Error(`--theme is light, dark or both, not ${t}.`);
})();
const looks = ((): ("workbench" | "reading-room")[] | undefined => {
  const l = flagValue("--look");
  if (l === undefined) return undefined;
  if (l === "both") return ["workbench", "reading-room"];
  if (l === "workbench" || l === "reading-room") return [l];
  throw new Error(`--look is workbench, reading-room or both, not ${l}.`);
})();
const named = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--theme" && args[i - 1] !== "--look");
const parent = designParent();
const repo = join(import.meta.dirname, "..");
const tourOf = (f: DesignFolder): string => join(import.meta.dirname, "design-tour", `${f.name}.json`);
const folders = (named.length === 0 ? DESIGN_FOLDERS : DESIGN_FOLDERS.filter((f) => named.includes(f.name))).filter((f) => {
  const has = existsSync(tourOf(f));
  if (!has) console.warn(`No tour for ${f.name} (${tourOf(f)}), so it is skipped.`);
  return has;
});

// --look both runs this script once for each look (the second time without building again), so each look has a shots folder of its own.
if (looks !== undefined && looks.length > 1) {
  let first = true;
  let status = 0;
  for (const look of looks) {
    const rest = args.flatMap((a, i) => (a === "--look" || args[i - 1] === "--look" || (!first && a === "--no-build") ? [] : [a]));
    const ran = spawnSync(process.execPath, [import.meta.filename, ...rest, "--look", look, ...(first ? [] : ["--no-build"])], { cwd: join(import.meta.dirname, ".."), stdio: "inherit" });
    status ||= ran.status ?? 1;
    first = false;
  }
  process.exit(status);
}
const look = looks?.[0];

/** --packed: the packed app electron-builder made, which `npm run dist` builds; this script builds nothing then. */
const packed = args.includes("--packed");
const packedExe = join(import.meta.dirname, "..", "dist", "win-unpacked", "Otto's Library.exe");
if (packed && !existsSync(packedExe)) throw new Error(`No packed app at ${packedExe}: run npm run dist first.`);

if (!packed && !args.includes("--no-build")) {
  const built = spawnSync("npm", ["run", "build"], { cwd: repo, shell: true, stdio: "inherit" });
  if (built.status !== 0) throw new Error("npm run build failed.");
}

const shotsRoot = join(parent, packed ? "shots-packed" : "shots");
const shots = look === undefined ? shotsRoot : join(shotsRoot, look);
// A run of every folder starts from an empty shots folder, so no PNG of an earlier tour stays among the new ones.
if (named.length === 0) {
  for (const theme of themes) rmSync(join(shots, theme), { recursive: true, force: true });
  rmSync(join(shots, "reports"), { recursive: true, force: true });
}
mkdirSync(join(shots, "reports"), { recursive: true });
// Two env files for the microphone: one with no key (the "no key" state) and one with a made-up key (the idle button). The made-up key is
// never sent anywhere unless the tour presses the microphone, which it does not do in a folder that uses it.
writeFileSync(join(parent, "no-key.env"), "# no Deepgram key here\n");
writeFileSync(join(parent, "fake-key.env"), "DEEPGRAM_API_KEY=not-a-real-key-for-screenshots\n");

const failures: string[] = [];
for (const folder of folders) {
  for (const theme of themes) {
    if (!args.includes("--no-seed")) {
      const seeded = spawnSync(process.execPath, [join(import.meta.dirname, "seed-design.ts"), folder.name], { cwd: repo, encoding: "utf8" });
      if (seeded.status !== 0) {
        failures.push(`${folder.name} (${theme}): the folder could not be built: ${seeded.stderr}`);
        continue;
      }
    }
    const paths = designPaths(parent, folder.name);
    const out = join(shots, theme);
    const reportFile = join(shots, "reports", `${folder.name}-${theme}.json`);
    rmSync(reportFile, { force: true });
    console.log(`\n== ${folder.name} (${theme}, calls ${folder.calls})`);
    // The tour file is copied with its placeholders filled in: {{FILES}} is the folder of sample files that seed-design.ts wrote.
    mkdirSync(join(parent, "tours-run"), { recursive: true });
    const runTour = join(parent, "tours-run", `${folder.name}.json`);
    writeFileSync(runTour, readFileSync(tourOf(folder), "utf8").replaceAll("{{FILES}}", join(parent, "files").replaceAll("\\", "/")));
    const ran = spawnSync(process.execPath, [join(import.meta.dirname, "capture-screens.ts"), out, runTour, "--helpers", join(import.meta.dirname, "design-tour", "helpers.js"), "--report", reportFile, ...(theme === "dark" ? ["--dark"] : []), ...(look === undefined ? [] : ["--look", look])], {
      cwd: repo,
      encoding: "utf8",
      timeout: TOUR_TIMEOUT_MS,
      env: {
        ...process.env,
        OTTO_STUDY_DIR: paths.study,
        OTTO_BACKUP_DIR: paths.backups,
        OTTO_USER_DATA_DIR: paths.userData,
        OTTO_NO_CALLS: folder.calls === "on" ? "" : folder.calls,
        OTTO_CALLS_ON: folder.calls === "on" ? "1" : "",
        ...(packed ? { OTTO_APP_EXE: packedExe } : {}),
        OTTO_CDP_PORT: CDP_PORT,
        OTTO_ENV_FILE: join(parent, folder.micKey === true ? "fake-key.env" : "no-key.env"),
        ...folder.env,
      },
    });
    if (ran.stderr.trim() !== "") console.error(ran.stderr.trim());
    if (ran.status !== 0 && !existsSync(reportFile)) failures.push(`${folder.name} (${theme}): the tour stopped without a report (status ${String(ran.status)}).`);
  }
}

// ---- The index and the list of what was not reached -------------------------------------------------------------------------

const LOOK_NAMES = { workbench: "Glass Workbench", "reading-room": "Reading Room" } as const;
const lines: string[] = ["# Screenshots of the dummy app", "", ...(look === undefined ? [] : [`Look: **${LOOK_NAMES[look]}** (\`--look ${look}\`). The two themes are light for now; dark versions will be made later from the adjusted light ones.`, ""]), `Made by \`npm run shots:design\`. Every PNG is in the folder of its theme (${themes.join(" and ")}) under this folder. A name ending in \`-scroll-2\`, \`-scroll-3\` and so on is the lower part of the page above it.`, ""];
if (!themes.includes("dark")) lines.push("Dark theme: skipped by choice (the user chose two new looks, mock-ups D and B2, and dark versions will be made from the adjusted light ones). `npm run shots:design -- --theme dark` still takes them.", "");
const problems: string[] = [];
for (const folder of DESIGN_FOLDERS) {
  const tourFile = tourOf(folder);
  if (!existsSync(tourFile)) continue;
  const tour = JSON.parse(readFileSync(tourFile, "utf8")) as TourStep[];
  lines.push(`## ${folder.name}`, "", `Study folder: ${folder.about}. Model calls: ${folder.calls === "1" ? "fail at once" : "wait for ever (loading states)"}.`, "");
  for (const theme of themes) {
    const reportFile = join(shots, "reports", `${folder.name}-${theme}.json`);
    if (!existsSync(reportFile)) continue;
    const report = JSON.parse(readFileSync(reportFile, "utf8")) as Report;
    for (const p of report.problems) problems.push(`- ${folder.name} (${theme}), step ${p.step}: ${p.problem}`);
    if (theme !== themes[0]) continue;
    for (const file of report.written) {
      const name = file.replace(/^.*[\\/]/, "").replace(/\.png$/, "");
      const base = name.replace(/-scroll-\d+$/, "");
      const step = tour.find((t) => t.name === base);
      const part = name === base ? "" : ` (lower part of the page, shot ${name.slice(base.length + 8)})`;
      lines.push(`- \`${name}.png\`: ${step?.about ?? "(no description)"}${part}`);
    }
  }
  lines.push("");
}
writeFileSync(join(shots, "index.md"), `${lines.join("\n")}\n`);
const unreachedHand = join(import.meta.dirname, "design-tour", "unreached.md");
const handNotes = existsSync(unreachedHand) ? readFileSync(unreachedHand, "utf8") : "";
writeFileSync(
  join(shots, "unreached.md"),
  [
    "# What the screenshots do not show",
    "",
    "## Steps that failed in this run",
    "",
    ...(problems.length === 0 && failures.length === 0 ? ["None."] : [...problems, ...failures.map((f) => `- ${f}`)]),
    "",
    handNotes,
  ].join("\n"),
);
console.log(`\nIndex: ${join(shots, "index.md")}\nNot reached: ${join(shots, "unreached.md")}`);
// The fonts, sizes and weights the photographed screens draw, merged from every report in the folder.
console.log(`Text styles: ${writeTextStyles(shots, look === undefined ? undefined : LOOK_NAMES[look], look)} in ${join(shots, "text-styles.md")}`);
if (problems.length > 0 || failures.length > 0) console.log(`${problems.length} step problem(s), ${failures.length} failed run(s).`);
