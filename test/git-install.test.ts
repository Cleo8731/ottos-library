import { test } from "node:test";
import assert from "node:assert/strict";
import { GIT_INSTALL_TIMEOUT_MS, WINGET_GIT_ARGS, installGit } from "../src/core/git-install.ts";
import type { FindGitResult } from "../src/core/git-program.ts";
import { lastOutputLine } from "../src/core/process.ts";
import { fakeStarter } from "./helpers/fake-process.ts";

// The Install Git button: Windows' installer (winget) with a fake program, and git looked for again when it ends.

const missing = async (): Promise<FindGitResult> => ({ found: false });
const there = async (): Promise<FindGitResult> => ({ found: true, program: "C:\\Program Files\\Git\\cmd\\git.exe" });

test("winget is asked for Git for Windows, silently, with both agreements accepted and no questions", () => {
  assert.deepEqual([...WINGET_GIT_ARGS], ["install", "--id", "Git.Git", "-e", "--source", "winget", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"]);
  assert.equal(GIT_INSTALL_TIMEOUT_MS, 15 * 60_000);
});

test("when winget ends well and git is found, the install worked and the program found is named", async () => {
  const { start, started } = fakeStarter((p) => setTimeout(() => p.end({ code: 0 }), 1));
  const result = await installGit({ start, find: there });
  assert.deepEqual(result, { ok: true, program: "C:\\Program Files\\Git\\cmd\\git.exe" });
  assert.equal(started[0]?.command, "winget");
  assert.deepEqual(started[0]?.args, WINGET_GIT_ARGS);
  assert.equal(started[0]?.options.stdin, "closed");
});

test("when winget fails, the screen gets its last line that says something (not a spinner or a progress bar)", async () => {
  const { start } = fakeStarter((p) =>
    setTimeout(() => {
      p.print("Found Git [Git.Git] Version 2.56.1\r\n");
      p.print("  - \r  \\ \r  █████▒▒▒▒▒  45%\r\n");
      p.print("Installer failed with exit code: 1603\r\n   \r\n  -\r\n");
      p.end({ code: 1603 });
    }, 1),
  );
  const result = await installGit({ start, find: missing });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.why, "failed");
  assert.match(result.message, /Installer failed with exit code: 1603/);
  assert.match(result.message, /stopped before Git was in/);
});

test("a failed run that has no message says so", async () => {
  const { start } = fakeStarter((p) => setTimeout(() => p.end({ code: 1 }), 1));
  const result = await installGit({ start, find: missing });
  assert.ok(!result.ok && result.why === "failed" && /gave no reason/.test(result.message));
});

test("when winget cannot be started the screen says Windows' installer is missing", async () => {
  const { start } = fakeStarter((p) => setTimeout(() => p.end({ code: null, startError: "not_found" }), 1));
  const result = await installGit({ start, find: missing });
  assert.ok(!result.ok && result.why === "winget_missing");
  assert.match(result.ok ? "" : result.message, /winget/);
});

test("when winget runs past the guard it is stopped, the screen says so, and git is still looked for", async () => {
  const { start, started } = fakeStarter();
  const result = await installGit({ start, find: missing, timeoutMs: 20 });
  assert.equal(started[0]?.stopped, true);
  assert.ok(!result.ok && result.why === "timed_out");
  assert.match(result.ok ? "" : result.message, /If Git finished installing anyway, the app goes on by itself/);
  // If git turned up in the meantime, that counts.
  const second = fakeStarter();
  assert.equal((await installGit({ start: second.start, find: there, timeoutMs: 20 })).ok, true);
});

test("git found afterwards counts whatever winget's exit code was (it fails when Git was already there)", async () => {
  const { start } = fakeStarter((p) => setTimeout(() => p.end({ code: 0x8a15002b }), 1));
  assert.equal((await installGit({ start, find: there })).ok, true);
});

test("winget ended well but git is still not found: the screen says so", async () => {
  const { start } = fakeStarter((p) => setTimeout(() => p.end({ code: 0 }), 1));
  const result = await installGit({ start, find: missing });
  assert.ok(!result.ok && result.why === "not_found_after");
});

test("the last line of output skips blank lines, spinner frames, progress bars and colour codes", () => {
  assert.equal(lastOutputLine("a line\r\n\x1b[2K  -  \r  \\  \r\n"), "a line");
  assert.equal(lastOutputLine("first\nsecond \x1b[31mred\x1b[0m\n"), "second red");
  assert.equal(lastOutputLine("  ███▒▒  30%\n"), null);
  assert.equal(lastOutputLine(""), null);
});
