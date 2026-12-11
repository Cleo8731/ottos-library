// A stand-in for the running app: opens the study database and keeps writing to it until
// it is stopped, so a test can take backups while the database is open and busy.
// Each transaction adds an "a" event and a "b" event together, so in a consistent copy
// the two counts are always equal. Prints "ready" after the first transaction.
import { openDbFile } from "../../src/core/db.ts";

const path = process.argv[2];
if (path === undefined) throw new Error("usage: writer.ts <study.db>");
const db = openDbFile(path);
const add = db.prepare("INSERT INTO events (at, study_day, kind, data) VALUES (?, ?, ?, '{}')");
const deadline = Date.now() + 30_000;
for (let i = 0; Date.now() < deadline; i++) {
  db.exec("BEGIN");
  add.run(new Date().toISOString(), "2026-11-24", "a");
  add.run(new Date().toISOString(), "2026-11-24", "b");
  db.exec("COMMIT");
  if (i === 0) console.log("ready");
  // A short busy wait: the writes come in fast bursts, as during a study session.
  for (const end = Date.now() + 2; Date.now() < end; );
}
db.close();
