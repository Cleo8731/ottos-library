import { test } from "node:test";
import assert from "node:assert/strict";
import { ErrorLog } from "../src/core/error-log.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

interface Row {
  at: string;
  kind: string;
  data: string;
}
const errorRows = (study: TempStudy) => (study.db.prepare("SELECT at, kind, data FROM events WHERE kind LIKE 'app_error%' ORDER BY id").all() as unknown as Row[]).map((r) => ({ at: r.at, kind: r.kind, data: JSON.parse(r.data) as Record<string, unknown> }));

test("an error is saved with where it happened, its message and its stack", () => {
  const study = tempStudy();
  try {
    const log = new ErrorLog(() => new Date("2026-12-13T10:00:00Z"));
    log.open(study.db);
    log.report("handler otto:get-note", new Error("no such note"));
    log.report("backup", "the daily backup check failed: the disk is full");

    const [first, second] = errorRows(study);
    assert.equal(first?.kind, "app_error");
    assert.equal(first?.at, "2026-12-13T10:00:00.000Z");
    assert.equal(first?.data["place"], "handler otto:get-note");
    assert.equal(first?.data["message"], "no such note");
    assert.match(String(first?.data["detail"]), /error-log\.test/, "the stack says where it was thrown");
    assert.deepEqual(second?.data, { place: "backup", message: "the daily backup check failed: the disk is full", detail: null });
  } finally {
    study.dispose();
  }
});

test("the same error is saved once, and its later times are counted when the app closes", () => {
  const study = tempStudy();
  try {
    const log = new ErrorLog();
    log.open(study.db);
    for (let i = 0; i < 500; i++) log.report("page", new Error("cannot read the list"));
    log.report("page", new Error("another one"));
    assert.equal(errorRows(study).length, 2);

    log.close();
    const last = errorRows(study).at(-1);
    assert.equal(last?.kind, "app_error_repeats");
    assert.deepEqual(last?.data["repeats"], [{ place: "page", message: "cannot read the list", times: 500 }]);
  } finally {
    study.dispose();
  }
});

test("an error that comes before the study record is open is saved once it is, with its own time", () => {
  const study = tempStudy();
  try {
    let now = new Date("2026-12-13T09:00:00Z");
    const log = new ErrorLog(() => now);
    log.report("main", new Error("the update could not be read"));
    now = new Date("2026-12-13T09:05:00Z");
    log.open(study.db);

    const [row] = errorRows(study);
    assert.equal(row?.at, "2026-12-13T09:00:00.000Z");
    assert.equal(row?.data["message"], "the update could not be read");
  } finally {
    study.dispose();
  }
});
