// Where the study data lives: outside the code repository, in one folder per user.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The environment variable that moves the study folder (the tests point it at a temp folder). */
export const STUDY_DIR_ENV = "OTTO_STUDY_DIR";

/** The study folder's name in the user's home folder, named after the app (the user, 2026-12-05). */
export const STUDY_FOLDER_NAME = "Otto's Library";

/** The study folder's path: the environment's choice, else STUDY_FOLDER_NAME in the user's home folder. */
export function studyDirPath(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const chosen = env[STUDY_DIR_ENV];
  return chosen !== undefined && chosen.trim() !== "" ? chosen : join(homedir(), STUDY_FOLDER_NAME);
}

/** The study folder's path, created if it does not exist yet. */
export function ensureStudyDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const dir = studyDirPath(env);
  mkdirSync(dir, { recursive: true });
  return dir;
}
