import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { findGit, gitCandidates, gitProgram, resolveGit } from "../src/core/git-program.ts";

// The one place that says which git program the app runs: the PATH first, then Git for Windows' usual folders.

const env = { ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" };
const programFilesGit = join("C:\\Program Files", "Git", "cmd", "git.exe");
const perUserGit = join("C:\\Users\\u\\AppData\\Local", "Programs", "Git", "cmd", "git.exe");

test("the candidates are the PATH's git, then the two install folders", () => {
  assert.deepEqual(gitCandidates(env), ["git", programFilesGit, perUserGit]);
  assert.deepEqual(gitCandidates({}), ["git"]);
});

test("git on the PATH is used first, and no folder is looked at", async () => {
  const probed: string[] = [];
  const found = await findGit({ env, exists: () => true, probe: async (p) => (probed.push(p), true) });
  assert.deepEqual(found, { found: true, program: "git" });
  assert.deepEqual(probed, ["git"]);
});

test("with no git on the PATH the program files folder is tried, then the per-user folder", async () => {
  const there = new Set([programFilesGit, perUserGit]);
  const works = (set: Set<string>) => async (p: string) => set.has(p);
  assert.deepEqual(await findGit({ env, exists: (p) => there.has(p), probe: works(new Set([programFilesGit, perUserGit])) }), { found: true, program: programFilesGit });
  assert.deepEqual(await findGit({ env, exists: (p) => there.has(p), probe: works(new Set([perUserGit])) }), { found: true, program: perUserGit });
});

test("a folder with no file in it is not run, and a file that does not work is passed over", async () => {
  const probed: string[] = [];
  const result = await findGit({ env, exists: (p) => p === perUserGit, probe: async (p) => (probed.push(p), p === perUserGit) });
  assert.deepEqual(result, { found: true, program: perUserGit });
  assert.deepEqual(probed, ["git", perUserGit]);
  const broken = await findGit({ env, exists: () => true, probe: async () => false });
  assert.deepEqual(broken, { found: false });
});

test("with no git anywhere it is missing", async () => {
  assert.deepEqual(await findGit({ env, exists: () => false, probe: async () => false }), { found: false });
});

test("resolveGit makes every git caller use what was found, and leaves the program alone when nothing is", async () => {
  assert.equal(gitProgram(), "git");
  assert.deepEqual(await resolveGit({ env, exists: () => false, probe: async () => false }), { found: false });
  assert.equal(gitProgram(), "git");
  await resolveGit({ env, exists: (p) => p === programFilesGit, probe: async (p) => p === programFilesGit });
  assert.equal(gitProgram(), programFilesGit);
  await resolveGit({ env, exists: () => false, probe: async (p) => p === "git" });
  assert.equal(gitProgram(), "git");
});
