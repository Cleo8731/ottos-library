// Writes src/core/figures/debian-files.ts: for each Debian package of TeX files that a figure may ask for and the drawing
// tools do not hold, the names of the files TeX can ask for in it. Read from Debian's own public lists of each package's
// files (packages.debian.org), for the Debian release the drawing tools are built on.
//
//   node scripts/figure-index.ts
//
// Run it again when the drawing tools move to another Debian release (FIGURE_TOOLS.base, src/core/figures/tools.ts).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIGURE_TOOLS, MORE_DEBIAN_PACKAGES } from "../src/core/figures/tools.ts";

const release = FIGURE_TOOLS.base.replace(/^debian:/, "").replace(/-slim$/, "");

/** A file TeX finds by its name: anything under a tree's `tex` folder, and a font's metrics. */
const TEX_FILE = /^\/usr\/share\/(?:texlive\/texmf-dist|texmf)\/(?:tex\/.+|fonts\/tfm\/.+\.tfm)$/;

async function filesOf(name: string): Promise<string[]> {
  const response = await fetch(`https://packages.debian.org/${release}/all/${name}/filelist`);
  if (!response.ok) throw new Error(`${name}: Debian answered ${response.status}`);
  const page = await response.text();
  const names = new Set<string>();
  for (const line of page.split(/\r?\n/)) {
    const path = line.trim();
    if (TEX_FILE.test(path)) names.add(path.slice(path.lastIndexOf("/") + 1));
  }
  if (names.size === 0) throw new Error(`${name}: no TeX file was found in Debian's list`);
  return [...names].sort();
}

const lines: string[] = [];
const seen = new Set<string>();
for (const name of MORE_DEBIAN_PACKAGES) {
  // A file's name that an earlier package of the list holds is left to that package: TeX would find that one first.
  const files = (await filesOf(name)).filter((f) => !seen.has(f) && !/\s/.test(f));
  for (const f of files) seen.add(f);
  lines.push(`  ${JSON.stringify(name)}: ${JSON.stringify(files.join(" "))},`);
  console.log(`${name}: ${files.length} files`);
}

const text = [
  "// Written by scripts/figure-index.ts; do not edit by hand. For each Debian package a figure may bring to the drawing tools",
  "// (more-tools.ts), the names of the files TeX can ask for in it, with a space between them: the files under its `tex`",
  `// folders and its fonts' metrics. From Debian's lists of each package's files, release "${release}".`,
  `export const DEBIAN_FILES_RELEASE = ${JSON.stringify(release)};`,
  "",
  "export const DEBIAN_FILES: Readonly<Record<string, string>> = {",
  ...lines,
  "};",
  "",
].join("\n");
writeFileSync(join(import.meta.dirname, "..", "src", "core", "figures", "debian-files.ts"), text);
console.log(`${seen.size} files in ${MORE_DEBIAN_PACKAGES.length} packages, ${(text.length / 1024).toFixed(0)} KB`);
