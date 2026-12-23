// Settings > Study record, as the user sees it in each state. Clicks are tested through the view's props, like the other screens.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { globSync, readFileSync } from "node:fs";
import { backupReason, backupTime, formatFileSize, groupBackups, importConfirmText, type BackupLine } from "../src/shared/study-record.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let View: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  View = (await r.load<{ StudyRecordView: typeof View }>("src/renderer/settings/StudyRecordSection.tsx")).StudyRecordView;
});
after(async () => {
  await r.close();
});

const none = (): void => undefined;
function screen(props: Record<string, unknown> = {}): string {
  return r.html(createElement(View, { folder: "C:\Users\someone\Otto's Library", exporting: { kind: "idle" }, importing: { kind: "idle" }, onExport: none, onShowExport: none, onChooseImport: none, onReplace: none, onCancelImport: none, resetting: { kind: "idle" }, onOpenReset: none, onCloseReset: none, onReset: none, backups: [], backupsProblem: null, restoring: { kind: "idle" }, onAskRestore: none, onCancelRestore: none, onRestore: none, ...props }));
}

test("file sizes are in plain words", () => {
  assert.equal(formatFileSize(300), "1 KB");
  assert.equal(formatFileSize(812 * 1024), "812 KB");
  assert.equal(formatFileSize(5.3 * 1024 * 1024), "5.3 MB");
  assert.equal(formatFileSize(1.2 * 1024 * 1024 * 1024), "1.2 GB");
});

test("the tab shows the study folder, the two buttons, and what the zip holds and leaves out", () => {
  const html = screen();
  assert.ok(html.includes("Otto&#x27;s Library"));
  assert.match(html, /Save as zip…/);
  assert.match(html, /Choose a zip…/);
  assert.match(html, /It does not hold your keys, the look you chose or the backups\./);
  assert.ok(!html.includes("Replace</button>"), "no confirm step until a file is chosen");
});

test("after a save it says it is done with the file's name and size, and offers Show in Explorer", () => {
  const html = screen({ exporting: { kind: "done", fileName: "Otto's Library study record 2026-12-05.zip", sizeBytes: 5.3 * 1024 * 1024 } });
  assert.match(html, /Saved Otto&#x27;s Library study record 2026-12-05\.zip \(5\.3 MB\)/);
  assert.match(html, /Show in Explorer/);
  assert.match(screen({ exporting: { kind: "failed", reason: "The study record was not exported: the disk is full." } }), /settings-problem[^>]*>The study record was not exported: the disk is full\./);
  assert.match(screen({ exporting: { kind: "working" } }), /Saving…/);
});

test("a chosen zip asks in the tab: what will happen, with Replace and Cancel", () => {
  const offer = { fileName: "record.zip", exportedAt: "2026-12-05T10:00:00Z", appVersion: "0.1.0" };
  const html = screen({ importing: { kind: "confirm", offer } });
  assert.match(html, /role="alertdialog"/);
  assert.match(html, /replaces the study record on this computer with the one in record\.zip \(exported /);
  assert.match(html, /A backup of the current record is made first, so you can go back to it\./);
  assert.match(html, />Replace<\/button>/);
  assert.match(html, />Cancel<\/button>/);
  assert.match(html, /class="quiet" autofocus="">Cancel<\/button><button type="button" class="danger">Replace/);
  // A zip with no manifest has no date to give.
  assert.equal(importConfirmText({ fileName: "x.zip", exportedAt: null, appVersion: null }), "This replaces the study record on this computer with the one in x.zip. A backup of the current record is made first, so you can go back to it.");
});

test("a refused zip says why and that nothing changed; a replace in progress and a restart say so", () => {
  const refused = screen({ importing: { kind: "refused", fileName: "bad.zip", reason: "This zip is not a study record. Nothing was changed." } });
  assert.match(refused, /bad\.zip: This zip is not a study record\. Nothing was changed\./);
  assert.ok(!refused.includes("alertdialog"));
  assert.match(screen({ importing: { kind: "replacing" } }), /Backing up the current record, then replacing it/);
  assert.match(screen({ importing: { kind: "restarting" } }), /app is restarting/);
  const restart = screen({ importing: { kind: "failed", restarting: true, reason: "Restarting with the original record." } });
  assert.match(restart, /disabled="">Choose a zip…/);
  assert.match(restart, /disabled="">Reset the study record…/);
  assert.match(screen({ importing: { kind: "failed", reason: "The backup failed, so nothing was replaced.", restarting: false } }), /nothing was replaced/);
});

test("Reset the study record is a button that opens a window; the window warns, says what stays, and its Reset is off until the phrase is typed", () => {
  const idle = screen();
  assert.match(idle, /Reset the study record…/);
  assert.ok(!idle.includes("This deletes your whole study record"), "no window until the button is pressed");
  const asking = screen({ resetting: { kind: "asking" } });
  assert.match(asking, /This deletes your whole study record/);
  assert.match(asking, /A backup of the record is taken first/);
  assert.match(asking, /Deepgram key and the look/);
  assert.match(asking, /Type <strong>Otto&#x27;s Library<\/strong> to confirm/);
  assert.match(asking, /<button type="button" class="danger" disabled="">Reset the study record<\/button>/);
});

test("while a reset runs, export and import are off and the window says what is happening", () => {
  const busy = screen({ resetting: { kind: "resetting" } });
  assert.match(busy, /<button type="button" class="primary" disabled="">Save as zip…/);
  assert.match(busy, /Backing up the record, then deleting it/);
  assert.match(busy, /Resetting…/);
  assert.match(busy, /class="settings-window-close"[^>]*disabled=""/);
  assert.match(screen({ resetting: { kind: "restarting" } }), /The app is restarting…/);
  assert.match(screen({ resetting: { kind: "failed", reason: "The folder is in use.", restarting: false } }), /The folder is in use\./);
});

// ---- The backups ----

const line = (at: Date, reason: string, error: string | null = null): BackupLine => ({ name: at.toISOString(), at: at.toISOString(), reason, ok: error === null, error });

test("the backups stand in groups by how long ago they were made, the newest first, and none is left out", () => {
  const now = new Date(2026, 11, 22, 14, 0);
  const list = [line(new Date(2026, 11, 22, 0, 5), "start"), line(new Date(2026, 11, 21, 23, 55), "daily"), line(new Date(2026, 11, 20, 9, 0), "daily"), line(new Date(2026, 10, 22, 9, 0), "daily"), line(new Date(2026, 10, 21, 9, 0), "daily"), line(new Date(2025, 2, 1, 9, 0), "daily")];
  assert.deepEqual(groupBackups(list, now).map((g) => [g.label, g.backups.length]), [["Today", 1], ["Yesterday", 1], ["Last 30 days", 2], ["Older", 2]]);
  assert.deepEqual(groupBackups(list, now).flatMap((g) => g.backups), list);
  assert.deepEqual(groupBackups([], now), []);
  // A row says its day unless the group does, and its year when it is another one.
  assert.ok(!backupTime(list[0]!.at, now).includes("22"));
  assert.ok(!backupTime(list[1]!.at, now).includes("21"));
  assert.match(backupTime(list[2]!.at, now), /20/);
  assert.ok(!backupTime(list[2]!.at, now).includes("2026"));
  assert.match(backupTime(list[5]!.at, now), /2025/);
});

test("every reason the app gives a backup has its words", () => {
  const given = globSync("src/{main,core}/**/*.ts").flatMap((file) => [...readFileSync(file, "utf8").matchAll(/(?:backupNow|backupAfter|\.backup|backupFirst)\((?:"([^"]+)"|`([^`]+)`)\)|reason: "(before-[^"]+)"|BEFORE_RESTORE = "([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? ""));
  assert.ok(given.length >= 10, given.join(", "));
  for (const reason of given) assert.notEqual(backupReason(reason), reason, reason);
  assert.equal(backupReason("lesson 12 finished"), "After a lesson");
  assert.equal(backupReason("some new reason"), "some new reason");
});

test("each good backup has Restore; one that failed says so and has none; only the newest group starts expanded", () => {
  const now = new Date();
  const ago = (days: number): Date => new Date(now.getTime() - days * 24 * 3600_000);
  const html = screen({ backups: [line(now, "before-update"), line(now, "start", "the disk was full"), line(ago(5), "daily", "the copy was damaged"), line(ago(6), "before-reset")] });
  assert.match(html, /Before an update/);
  assert.equal(html.match(/>Restore<\/button>/g)?.length, 1);
  assert.match(html, /title="This copy did not pass its checks, so it cannot be restored\. the disk was full"[^>]*>Failed</);
  assert.ok(!html.includes("Before a reset"), "the older group is collapsed");
  assert.match(html, /Last 30 days<\/span><span class="plan-count">\(2\)<\/span><span class="tag row-state" data-tone="bad">Failed/);
  assert.match(screen(), /No backup yet\./);
  assert.ok(!screen({ backups: null }).includes("No backup yet"), "nothing is said before the list is read");
  assert.match(screen({ backups: null, backupsProblem: "The backups folder could not be read." }), /settings-problem">The backups folder could not be read/);
});

test("Restore asks as Replace does, and while it asks or runs no other work on the record can begin", () => {
  const backup = line(new Date(), "daily");
  const other = line(new Date(), "start");
  const at = (state: Record<string, unknown>): string => screen({ backups: [backup, { ...other, name: "other" }], restoring: { name: backup.name, ...state } });
  const asking = at({ kind: "asking" });
  assert.match(asking, /role="alertdialog"/);
  assert.match(asking, /This puts the study record back to [^<]+\. What you studied since then is no longer in it\. A backup of the current record is made first, so you can go back to it from this list\./);
  assert.match(asking, /class="quiet" autofocus="">Cancel<\/button><button type="button" class="danger">Restore/);
  for (const html of [asking, at({ kind: "restoring" }), at({ kind: "failed", reason: "x", restarting: true })]) {
    assert.match(html, /disabled="">Save as zip…/);
    assert.match(html, /disabled="">Choose a zip…/);
    assert.match(html, /disabled="">Reset the study record…/);
  }
  assert.match(at({ kind: "restoring" }), /Do not close the app\./);
  assert.match(at({ kind: "restarting" }), /The app is restarting on it…/);
  const failed = at({ kind: "failed", reason: "The backup's notes are missing; nothing was changed.", restarting: false });
  assert.match(failed, /notes are missing/);
  assert.match(failed, /class="primary">Save as zip…/);
  assert.ok(!/<button[^>]*id="restore-[^>]*disabled/.test(failed), "another try can begin");
  // While other work runs, no restore can begin.
  assert.equal(screen({ backups: [backup], exporting: { kind: "working" } }).match(/<button[^>]*id="restore-[^>]*disabled=""/g)?.length, 1);
});
