import { test } from "node:test";
import assert from "node:assert/strict";
import { releaseNotesText, UpdateService, type BackupResult, type UpdateInfo, type Updater } from "../src/core/updates/update-service.ts";
import type { UpdateView } from "../src/shared/updates.ts";

// Updates of the installed app: when the Update button shows, what the start does, and that nothing installs without a good backup.

interface Rig {
  service: UpdateService;
  views: UpdateView[];
  installs: number;
  downloads: number;
  saved: boolean[];
  /** Lets the pending download finish (or fail). */
  finishDownload: (error?: Error) => void;
}

function rig(opts: { found?: UpdateInfo | null; checkFails?: boolean; checkHangs?: boolean; auto?: boolean; backup?: BackupResult; noUpdater?: boolean } = {}): Rig {
  const r: Rig = { service: undefined as unknown as UpdateService, views: [], installs: 0, downloads: 0, saved: [], finishDownload: () => undefined };
  const updater: Updater = {
    check: () =>
      opts.checkHangs
        ? new Promise(() => undefined)
        : opts.checkFails
          ? Promise.reject(new Error("net::ERR_INTERNET_DISCONNECTED"))
          : Promise.resolve(opts.found === undefined ? { version: "0.1.9", notes: "• A fix" } : opts.found),
    download: (onProgress) =>
      new Promise<void>((resolve, reject) => {
        r.downloads++;
        onProgress(42.4);
        r.finishDownload = (error) => (error === undefined ? resolve() : reject(error));
      }),
    install: () => void r.installs++,
  };
  r.service = new UpdateService({
    current: "0.1.8",
    updater: opts.noUpdater ? null : updater,
    auto: opts.auto ?? true,
    saveAuto: (on) => void r.saved.push(on),
    backup: async () => opts.backup ?? { ok: true },
    onChange: (v) => void r.views.push(v),
    clock: () => new Date("2026-12-07T15:00:00Z"),
  });
  return r;
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("run from the project there is no updater: nothing is looked for, and the start opens the app", async () => {
  const r = rig({ noUpdater: true });
  assert.equal(r.service.view().supported, false);
  assert.equal(await r.service.check(), null);
  assert.equal(await r.service.start(10_000, () => assert.fail("no update screen")), "open");
  assert.equal(r.service.view().offered, false);
});

test("a look only looks: a version found in a session shows the Update button at once, and Update now downloads and installs it in one step", async () => {
  const r = rig();
  await r.service.check();
  await tick();
  assert.equal(r.downloads, 0, "nothing downloads until the user asks");
  assert.equal(r.service.view().phase, "available");
  assert.equal(r.service.view().offered, true);
  assert.equal(r.service.view().version, "0.1.9");
  assert.equal(r.installs, 0, "never installed in the middle of a session by itself");
  const pending = r.service.installNow();
  await tick();
  assert.equal(r.service.view().phase, "downloading");
  assert.equal(r.service.view().offered, true, "the download the user asked for is shown");
  r.finishDownload();
  assert.equal((await pending).phase, "installing");
  assert.equal(r.installs, 1);
});

test("with automatic updates off, the Update button shows as soon as a version is found, and nothing downloads until asked", async () => {
  const r = rig({ auto: false });
  await r.service.check();
  await tick();
  assert.equal(r.downloads, 0);
  assert.equal(r.service.view().phase, "available");
  assert.equal(r.service.view().offered, true);
  // Update now: downloads (shown, with its percent), then backs up and installs.
  const pending = r.service.installNow();
  await tick();
  assert.equal(r.service.view().phase, "downloading");
  assert.equal(r.service.view().percent, 42);
  assert.equal(r.service.view().offered, true);
  r.finishDownload();
  const v = await pending;
  assert.equal(v.phase, "installing");
  assert.equal(r.installs, 1);
});

test("a failed backup installs nothing and says why; a failed download goes back to available", async () => {
  const r = rig({ auto: false, backup: { ok: false, reason: "the copied database failed its check" } });
  await r.service.check();
  const first = r.service.installNow();
  await tick();
  r.finishDownload(new Error("socket hang up"));
  let v = await first;
  assert.equal(v.phase, "available");
  assert.match(v.problem ?? "", /could not be downloaded: socket hang up/);
  assert.equal(r.installs, 0);
  const second = r.service.installNow();
  await tick();
  r.finishDownload();
  v = await second;
  assert.equal(v.phase, "ready");
  assert.match(v.problem ?? "", /backup before the update failed, so nothing was installed/);
  assert.equal(r.installs, 0);
});

test("at the start a version found opens the update screen and installs it; nothing found opens the app", async () => {
  const r = rig();
  let shown = 0;
  const start = r.service.start(10_000, () => void shown++);
  await tick();
  assert.equal(shown, 1);
  assert.equal(r.service.view().atStart, true);
  // The download at the start is the user's to see.
  assert.equal(r.service.view().offered, true);
  r.finishDownload();
  assert.equal(await start, "install");
  assert.equal(r.installs, 1);

  const none = rig({ found: null });
  assert.equal(await none.service.start(10_000, () => assert.fail("no update screen")), "open");
  assert.equal(none.service.view().phase, "idle");
  assert.equal(none.service.view().checkedAt, "2026-12-07T15:00:00.000Z");
});

test("at the start: automatic updates off, a failed look, or no answer in time all open the app", async () => {
  const off = rig({ auto: false });
  assert.equal(await off.service.start(10_000, () => assert.fail()), "open");
  // The look still runs, in the background, so the Update button can show.
  await tick();
  assert.equal(off.service.view().offered, true);
  const failing = rig({ checkFails: true });
  assert.equal(await failing.service.start(10_000, () => assert.fail()), "open");
  assert.match(failing.service.view().problem ?? "", /could not look for an update/);
  assert.equal(await rig({ checkHangs: true }).service.start(20, () => assert.fail()), "open");
});

test("Open without updating at the start opens the app; the download goes on and the Update button shows when it is ready", async () => {
  const r = rig();
  const start = r.service.start(10_000, () => undefined);
  await tick();
  r.service.skipAtStart();
  assert.equal(await start, "open");
  assert.equal(r.service.view().atStart, false);
  assert.equal(r.service.view().offered, false, "the background download is unseen");
  r.finishDownload();
  await tick();
  await tick();
  assert.equal(r.service.view().phase, "ready");
  assert.equal(r.service.view().offered, true);
  assert.equal(r.installs, 0);
});

test("an app left open while two releases come out offers the later one; a look with nothing newer keeps the one offered", async () => {
  // The rig reads `found` at each look, so changing it here is a new release coming out.
  const releases: { found: UpdateInfo | null } = { found: { version: "0.1.9", notes: null } };
  const r = rig(releases);
  // The start's download, left to finish after Open without updating: 0.1.9 is ready.
  const start = r.service.start(10_000, () => undefined);
  await tick();
  r.service.skipAtStart();
  await start;
  r.finishDownload();
  await tick();
  await tick();
  assert.equal(r.service.view().phase, "ready");
  assert.equal(r.service.view().version, "0.1.9");

  // The same version again: still ready, and no second download.
  await r.service.check();
  await tick();
  assert.equal(r.service.view().phase, "ready");
  assert.equal(r.downloads, 1);

  // 0.2.0 comes out: it replaces 0.1.9 and is offered at once, with nothing downloaded until Update now.
  releases.found = { version: "0.2.0", notes: "• Newer" };
  await r.service.check();
  await tick();
  assert.equal(r.service.view().version, "0.2.0");
  assert.equal(r.service.view().phase, "available");
  assert.equal(r.service.view().offered, true);
  assert.equal(r.service.view().notes, "• Newer");
  assert.equal(r.downloads, 1);
  assert.ok(!r.views.some((v) => v.phase === "checking" && v.version !== null), "a second look never hides the Update button behind Checking");
  assert.equal(r.installs, 0);
});

test("with automatic updates off, a later release replaces the one offered, still without downloading", async () => {
  const releases: { found: UpdateInfo | null; auto: boolean } = { found: { version: "0.1.9", notes: null }, auto: false };
  const r = rig(releases);
  await r.service.check();
  releases.found = { version: "0.2.0", notes: null };
  await r.service.check();
  await tick();
  assert.equal(r.service.view().version, "0.2.0");
  assert.equal(r.service.view().phase, "available");
  assert.equal(r.service.view().offered, true);
  assert.equal(r.downloads, 0);
});

test("turning automatic updates on or off is saved, and downloads nothing", async () => {
  const r = rig({ auto: false });
  await r.service.check();
  r.service.setAuto(true);
  await tick();
  r.service.setAuto(false);
  assert.deepEqual(r.saved, [true, false]);
  assert.equal(r.downloads, 0);
  assert.equal(r.service.view().auto, false);
  assert.equal(r.service.view().phase, "available");
});

test("release notes from GitHub's HTML become plain lines", () => {
  assert.equal(releaseNotesText("<h2>Fixes</h2><ul>\n<li>Review comes <b>before</b> the exam</li>\n<li>A &amp; B &lt;3</li>\n</ul><p>More<br>soon</p>"), "Fixes\n\n• Review comes before the exam\n• A & B <3\n\nMore\nsoon");
  assert.equal(releaseNotesText([{ version: "0.1.9", note: "<p>One</p>" }, { version: "0.1.8", note: null }]), "One");
  assert.equal(releaseNotesText(null), null);
  assert.equal(releaseNotesText("<p></p>"), null);
});
