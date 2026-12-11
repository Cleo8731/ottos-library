// Screenshots and photos the user adds to an item (PD-34): saved under the study folder's `sources/practice/` exactly as they were taken
// (backups copy `sources/`, and keep an unchanged file once), and scaled down only for the copy a model reads. The other files a written
// item's work may hold (work-files.ts) are kept in the same folder the same way.
import { MAX_IMAGE_BYTES } from "../../shared/practice-item.ts";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { ImageFile } from "../calls/call-types.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { ImageRef, PictureType } from "./work.ts";

export { MAX_IMAGE_BYTES };

/** The longest side a model is sent: Claude takes up to 1568 pixels on a side without scaling it itself, and Codex takes more. */
export const MODEL_SIDE = 1568;
/** The quality of a JPEG made for a model. */
const JPEG_QUALITY = 90;


/** The extension a saved picture is kept under. */
export const PICTURE_EXTENSION: Record<PictureType, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

/** What kind of picture these bytes are, from their first bytes (a file's name and the clipboard's type can both be wrong); null when none. */
export function imageTypeOf(bytes: Uint8Array): PictureType | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  return null;
}

/** The folder under the study folder that holds an item's pictures. */
const itemFolder = (itemId: number): string => `sources/practice/item-${itemId}`;

export type SavedImage = { ok: true; ref: Omit<ImageRef, "id"> } | { ok: false; reason: string };

/** Saves a picture as it was taken. `number` makes the file's name unique among the item's pictures. */
export function saveImage(studyDir: string, itemId: number, number: number, name: string, bytes: Uint8Array, clock: Clock = systemClock): SavedImage {
  if (bytes.length === 0) return { ok: false, reason: "That picture is empty." };
  if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, reason: `That picture is ${(bytes.length / 1_000_000).toFixed(1)} MB. The biggest the app takes is ${MAX_IMAGE_BYTES / 1_000_000} MB.` };
  const type = imageTypeOf(bytes);
  if (type === null) return { ok: false, reason: "That is not a picture the app can read. It takes PNG, JPEG, WebP and GIF." };
  return keepItemFile(studyDir, itemId, number, name, bytes, type, PICTURE_EXTENSION[type], clock);
}

/** Writes a file already checked into the item's folder, as it was given, and returns its record. */
export function keepItemFile(studyDir: string, itemId: number, number: number, name: string, bytes: Uint8Array, mediaType: ImageRef["mediaType"], extension: string, clock: Clock = systemClock): SavedImage {
  const file = `${itemFolder(itemId)}/${number}.${extension}`;
  mkdirSync(join(studyDir, itemFolder(itemId)), { recursive: true });
  writeFileSync(join(studyDir, file), bytes);
  return { ok: true, ref: { name: name.trim() === "" ? `Picture ${number}` : name.trim().slice(0, 120), file, mediaType, at: timestamp(clock()) } };
}

/**
 * Keeps the picture of the page that holds a bank problem's figure (PD-14), as a JPEG made by `renderPages`. It sits beside the user's
 * pictures under `sources/practice/`, so backups copy it. Returns its path under the study folder.
 */
export function saveBankFigure(studyDir: string, bankId: number, bytes: Uint8Array): string {
  const file = `sources/practice/bank/${bankId}.jpg`;
  mkdirSync(join(studyDir, "sources", "practice", "bank"), { recursive: true });
  writeFileSync(join(studyDir, file), bytes);
  return file;
}

/** The path of a saved picture, kept inside the study folder's `sources/practice/`; null for any other path. */
function safePath(studyDir: string, file: string): string | null {
  const root = resolve(studyDir, "sources", "practice");
  const path = resolve(studyDir, file);
  return path.startsWith(root + sep) ? path : null;
}

/** A saved picture's bytes; null when the file is gone or the path is not one of ours. */
export function readImage(studyDir: string, file: string): Buffer | null {
  const path = safePath(studyDir, file);
  return path === null || !existsSync(path) ? null : readFileSync(path);
}

/** Removes a picture the user took off an item before it was handed in. */
export function deleteImage(studyDir: string, file: string): void {
  const path = safePath(studyDir, file);
  if (path !== null) rmSync(path, { force: true });
}

/**
 * The copy of a saved picture a model reads (PD-34): as it is when it already fits and is a PNG or a JPEG (the two types both providers
 * take), otherwise scaled down to `MODEL_SIDE` on its longer side and saved as a JPEG. A picture that cannot be read is left out, with its name.
 */
export async function imageForModel(bytes: Uint8Array): Promise<ImageFile | null> {
  const type = imageTypeOf(bytes);
  if (type === null) return null;
  try {
    const picture = await loadImage(Buffer.from(bytes));
    const longer = Math.max(picture.width, picture.height);
    if (longer <= MODEL_SIDE && (type === "image/png" || type === "image/jpeg")) return { data: bytes, mediaType: type };
    const scale = Math.min(1, MODEL_SIDE / longer);
    const canvas = createCanvas(Math.max(1, Math.round(picture.width * scale)), Math.max(1, Math.round(picture.height * scale)));
    const context = canvas.getContext("2d");
    // A picture with a see-through background would come out black as a JPEG.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return { data: new Uint8Array(canvas.toBuffer("image/jpeg", JPEG_QUALITY)), mediaType: "image/jpeg" };
  } catch {
    return null;
  }
}
