// The Install Docker Desktop button: Windows' installer (winget) with a fake program, and Docker looked for again when it ends.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { DockerState } from "../src/core/containers/docker.ts";
import { DOCKER_INSTALL_TIMEOUT_MS, DockerInstaller, WINGET_DOCKER_ARGS, installDocker } from "../src/core/docker-install.ts";
import { fakeStarter, settle } from "./helpers/fake-process.ts";

const missing = async (): Promise<DockerState> => ({ kind: "missing" });
const stopped = async (): Promise<DockerState> => ({ kind: "stopped", program: "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe" });
const running = async (): Promise<DockerState> => ({ kind: "running", program: "docker", serverVersion: "29.8.0" });

test("winget is asked for Docker Desktop, silently, with both agreements accepted and no questions", () => {
  assert.deepEqual([...WINGET_DOCKER_ARGS], ["install", "--id", "Docker.DockerDesktop", "-e", "--source", "winget", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"]);
  assert.equal(DOCKER_INSTALL_TIMEOUT_MS, 30 * 60_000);
});

test("when winget ends well and Docker is found, the install worked", async () => {
  const { start, started } = fakeStarter((p) => setTimeout(() => p.end({ code: 0 }), 1));
  assert.deepEqual(await installDocker({ start, find: stopped }), { ok: true, restartNeeded: false });
  assert.equal(started[0]?.command, "winget");
  assert.deepEqual(started[0]?.args, WINGET_DOCKER_ARGS);
  assert.equal(started[0]?.options.stdin, "closed");
});

test("Docker found afterwards counts whatever winget's exit code was", async () => {
  const { start } = fakeStarter((p) => setTimeout(() => p.end({ code: 0x8a15002b }), 1));
  assert.deepEqual(await installDocker({ start, find: running }), { ok: true, restartNeeded: false });
});

test("exit code 3010, or output that says to restart, means a restart is needed", async () => {
  const code = fakeStarter((p) => setTimeout(() => p.end({ code: 3010 }), 1));
  assert.deepEqual(await installDocker({ start: code.start, find: stopped }), { ok: true, restartNeeded: true });
  const text = fakeStarter((p) =>
    setTimeout(() => {
      p.print("Successfully installed\r\nRestart your PC to finish installation.\r\n");
      p.end({ code: 0 });
    }, 1),
  );
  assert.deepEqual(await installDocker({ start: text.start, find: stopped }), { ok: true, restartNeeded: true });
  // 3010 with Docker not yet findable is the restart, not a failure to read out.
  const waiting = fakeStarter((p) => setTimeout(() => p.end({ code: 3010 }), 1));
  const result = await installDocker({ start: waiting.start, find: missing });
  assert.ok(!result.ok && result.why === "not_found_after" && /restart/.test(result.message));
});

test("when winget fails and Docker is not found, the screen gets its last line that says something", async () => {
  const { start } = fakeStarter((p) =>
    setTimeout(() => {
      p.print("Found Docker Desktop [Docker.DockerDesktop] Version 4.101.0\r\n  █████▒▒▒▒▒  45%\r\nInstaller failed with exit code: 1603\r\n");
      p.end({ code: 1603 });
    }, 1),
  );
  const result = await installDocker({ start, find: missing });
  assert.deepEqual(result, { ok: false, why: "failed", message: 'Windows\' installer stopped before Docker Desktop was in. It said: "Installer failed with exit code: 1603".' });
  const quiet = fakeStarter((p) => setTimeout(() => p.end({ code: 1 }), 1));
  const none = await installDocker({ start: quiet.start, find: missing });
  assert.deepEqual(none, { ok: false, why: "failed", message: "Windows' installer stopped before Docker Desktop was in. It gave no reason." });
});

test("when winget cannot be started the screen says so and points to the download", async () => {
  const { start } = fakeStarter((p) => setTimeout(() => p.end({ code: null, startError: "not_found" }), 1));
  const result = await installDocker({ start, find: missing });
  assert.deepEqual(result, {
    ok: false,
    why: "winget_missing",
    message: "Windows' installer (winget) could not be started on this computer, so the app cannot install Docker Desktop for you. Use Download Docker Desktop instead.",
  });
});

test("when winget runs past the guard it is stopped and the screen says so; Docker found anyway still counts", async () => {
  const { start, started } = fakeStarter();
  const result = await installDocker({ start, find: missing, timeoutMs: 20 });
  assert.equal(started[0]?.stopped, true);
  assert.ok(!result.ok && result.why === "timed_out");
  // The minutes in the words come from the guard; the real guard is 30 minutes.
  assert.ok(!result.ok && result.message.startsWith("The install took more than "));
  assert.ok(!result.ok && result.message.endsWith(" minutes, so the app stopped it. If Docker Desktop finished installing anyway, it shows here in a moment. Otherwise use Download Docker Desktop instead."));
  const second = fakeStarter();
  assert.equal((await installDocker({ start: second.start, find: stopped, timeoutMs: 20 })).ok, true);
});

test("winget ended well but Docker is still not found: the screen says so", async () => {
  const { start } = fakeStarter((p) => setTimeout(() => p.end({ code: 0 }), 1));
  const result = await installDocker({ start, find: missing });
  assert.ok(!result.ok && result.why === "not_found_after");
  assert.equal(result.ok ? "" : result.message, "The installer finished, but the app still cannot find Docker Desktop. If Windows asked you to restart, restart and open the app again. Otherwise use Download Docker Desktop instead.");
});

test("a second press while an install runs starts nothing and says it is busy; a press after it ends installs again", async () => {
  const { start, started } = fakeStarter();
  const installer = new DockerInstaller({ start, find: stopped });
  const first = installer.install();
  await settle();
  assert.deepEqual(await installer.install(), { ok: false, why: "busy", message: "Docker Desktop is already being installed." });
  assert.equal(started.length, 1);
  started[0]?.end({ code: 0 });
  assert.deepEqual(await first, { ok: true, restartNeeded: false });
  const again = installer.install();
  await settle();
  started[1]?.end({ code: 0 });
  assert.equal((await again).ok, true);
  assert.equal(started.length, 2);
});
