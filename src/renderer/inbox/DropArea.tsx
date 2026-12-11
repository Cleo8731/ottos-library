// The place to give files to one course: the app's one box for dropping or choosing files (FileDrop.tsx), with the formats a
// course's files may have behind its "?". What became of the files is shown by the page the box stands on. The forms that make
// a course and a course's Materials both use it.
import type { ReactElement } from "react";
import { FILE_TYPES, PICKER_EXTENSIONS, ZIP_EXTENSION } from "../../shared/inbox.ts";
import { FileDrop } from "../FileDrop.tsx";
import { addFiles } from "./useInbox.ts";

interface Props {
  /** The code of the course the files are for, for example "ab". */
  subject: string;
  /** True while a file is being dragged anywhere over the window, so the box can show it is ready. */
  dragging?: boolean;
}

/** The formats the app reads: one ending for each kind of file (".html" stands for ".htm" too) and a zip, in the order of the alphabet. */
const FORMATS = [...new Set(Object.values(FILE_TYPES))].map((kind) => `.${kind}`).concat(ZIP_EXTENSION).sort().join(", ");

/** What the "?" says. The app sets no largest size for a course's file, so it names none. */
const TIP = `Supported formats: ${FORMATS}. A zip or a folder works too: the app takes every file in it that it can read, and lists the ones it left out.`;

export function DropArea({ subject, dragging = false }: Props): ReactElement {
  return <FileDrop tip={TIP} accept={PICKER_EXTENSIONS.join(",")} dragging={dragging} onFiles={(files) => addFiles(subject, files)} />;
}
