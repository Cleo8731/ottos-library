// The pictures and files a user adds to an item (PD-34): screenshots of a site's result when reporting back, and the work of a written item
// done elsewhere (PD-27): photos of paper or a whiteboard, and files the model can read, such as a spreadsheet of the working (the user,
// 2026-12-08; the main process checks each one, work-files.ts). They are pasted from the clipboard, picked from files (one or more at a
// time) or dropped on the box, saved as taken, shown as small tiles (a picture as itself, another file as its kind's icon) and taken off
// one at a time. No limit is set on how many.
import { File as FileIcon, FileSpreadsheet, FileText, Goal, Presentation, type LucideIcon } from "lucide-react";
import { AnswerPicture } from "./AnswerPicture.tsx";
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactElement } from "react";
import { MAX_IMAGE_BYTES, type ImageView } from "../../shared/practice-item.ts";
import { FileDrop } from "../FileDrop.tsx";

/** The icon a file that is not a picture shows in place of a thumbnail. */
const FILE_ICON: Record<NonNullable<ImageView["kind"]>, LucideIcon> = { pdf: FileText, sheet: FileSpreadsheet, slides: Presentation, text: FileText };

/** A tile of one picture or file; with no `onRemove` (the work is being checked) it has no Remove. */
export function Thumb({ itemId, image, onRemove, onUseAsFinal, final = false }: { itemId: number; image: ImageView; onRemove?: (() => void) | undefined; onUseAsFinal?: (() => void) | undefined; final?: boolean }): ReactElement {
  const Icon = image.kind === undefined ? FileIcon : FILE_ICON[image.kind];
  // The extension names the kind under the icon ("XLSX"), since the user knows their files by it.
  const extension = /\.([a-z0-9]{1,5})$/i.exec(image.name)?.[1]?.toUpperCase() ?? "";
  return (
    <li className="item-thumb">
      {image.kind === undefined ? (
        <AnswerPicture itemId={itemId} imageId={image.id} alt={image.name} className="item-thumb-picture" />
      ) : (
        <span className="item-thumb-file" aria-hidden="true">
          <Icon size={28} strokeWidth={1.5} />
          {extension !== "" && <span className="item-thumb-ext">{extension}</span>}
        </span>
      )}
      <span className="item-thumb-name" title={image.name}>
        {image.name}
      </span>
      {/* Its own line, so a long name cut short never hides it. */}
      {final && (
        <span className="tag row-state" data-tone="final">
          Final answer
        </span>
      )}
      {onUseAsFinal !== undefined && !final && (
        <button type="button" className="quiet small item-take-final" aria-label={`Use as final answer: ${image.name}`} onClick={onUseAsFinal}>
          <Goal size={14} aria-hidden="true" />
          Use as final answer
        </button>
      )}
      {onRemove !== undefined && (
        <button type="button" className="quiet small" aria-label={`Remove ${image.name}`} onClick={onRemove}>
          Remove
        </button>
      )}
    </li>
  );
}

export interface PhotoHandlers {
  images: ImageView[];
  problem: string | null;
  /** Adds the files, one by one, in the order given. */
  addFiles: (files: Iterable<File>) => void;
  remove: (imageId: number) => Promise<void>;
  /** Waits until every file being added or taken off is saved, so a submission hands in all of them. */
  settled: () => Promise<void>;
  /** A picture (or, where files are taken, any file) on the clipboard is added; text on it goes into the box as usual. */
  onPaste: (e: ClipboardEvent) => void;
  onDrop: (e: DragEvent) => void;
}

/** The photos, screenshots and files the user added, without the pictures made from handwritten pages (those have `page`) or a drawn final answer. */
const addedOnly = (images: ImageView[]): ImageView[] => images.filter((im) => im.page === undefined && im.answer !== true);

/** A picture, by the type the browser gives it; a file with no type is let through for the main process to judge by its bytes. */
const isPictureFile = (f: File): boolean => f.type === "" || f.type.startsWith("image/");

/**
 * The state and actions of an item's pictures and files: what is saved, what went wrong, and the ways to add and remove one. With `anyFile`,
 * every file is sent on and the main process says which it cannot read; without it, only pictures are taken. The pictures of handwritten
 * pages are left out: the pad shows those pages itself.
 */
export function usePhotos(itemId: number, initial: ImageView[], defaultName: string, anyFile = false): PhotoHandlers {
  const [images, setImages] = useState<ImageView[]>(() => addedOnly(initial));
  const [problem, setProblem] = useState<string | null>(null);
  const takes = (f: File): boolean => anyFile || isPictureFile(f);
  // Every add and remove joins one chain: each save numbers the file from the ones already kept, and Submit waits for the chain's end.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const enqueue = (step: () => Promise<void>): Promise<void> => {
    const next = queue.current.then(step, step);
    queue.current = next.catch(() => undefined);
    return next;
  };

  async function add(name: string, file: File): Promise<void> {
    const result = await window.otto.addPracticeImage(itemId, name, new Uint8Array(await file.arrayBuffer()));
    if (result.ok) setImages(addedOnly(result.images));
    else setProblem(result.reason);
  }

  // A new batch clears the last batch's message; a file that fails in this batch keeps its message after the files that follow it.
  function addFiles(files: Iterable<File>): void {
    const given = [...files];
    const list = given.filter(takes);
    if (given.length === 0) return;
    setProblem(list.length === given.length ? null : "Only pictures can be added as screenshots.");
    for (const f of list) void enqueue(() => add(f.name === "" ? defaultName : f.name, f));
  }

  return {
    images,
    problem,
    addFiles,
    remove: (imageId) =>
      enqueue(async () => {
        const result = await window.otto.removePracticeImage(itemId, imageId);
        if (result.ok) setImages(addedOnly(result.images));
        else setProblem(result.reason);
      }),
    settled: () => queue.current,
    onPaste: (e) => {
      const files = [...e.clipboardData.files];
      if (files.length === 0) return;
      e.preventDefault();
      addFiles(files);
    },
    onDrop: (e) => {
      if (e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      addFiles(e.dataTransfer.files);
    },
  };
}

interface ListProps {
  itemId: number;
  photos: PhotoHandlers;
  visible?: boolean;
  /** The name over the list; left out where a tab's name already says it. */
  pick?: string;
  /** What may be added and how: the box's "?" says it, with the largest size. */
  hint: string;
  /** Any readable file is taken, not pictures only. */
  files?: boolean;
  /** The work is being checked: nothing is added or taken off until it is done. */
  disabled?: boolean;
  /** For a final answer that is a drawing: puts a picture into Final answer, and which picture is there now. */
  onUseAsFinal?: ((image: ImageView) => void) | undefined;
  finalId?: number | null;
}

/** The largest file the box takes, as its "?" says it. */
const BIGGEST = `The biggest the app takes is ${MAX_IMAGE_BYTES / 1_000_000} MB.`;

/** The box that takes an item's pictures and files (FileDrop.tsx), and their tiles under it. */
export function PhotoList({ itemId, photos, visible = true, pick, hint, files = false, disabled = false, onUseAsFinal, finalId = null }: ListProps): ReactElement {
  const error = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (visible && photos.problem !== null) error.current?.scrollIntoView({ block: "nearest" });
  }, [photos.problem, visible]);

  return (
    <div className="item-photos">
      {pick !== undefined && <span className="field-label">{pick}</span>}
      {disabled && photos.images.length === 0 && <p className="muted">{files ? "No files added." : "No pictures added."}</p>}
      {!disabled && <FileDrop
        what={files ? "files" : "pictures"}
        tip={`${hint} ${BIGGEST}`}
        // With files, the picker shows every file and the main process says which it cannot read, with what to save it as.
        accept={files ? undefined : "image/png,image/jpeg,image/webp,image/gif"}
        onFiles={(given) => photos.addFiles(given)}
      />}
      {photos.problem !== null && (
        <p ref={error} className="practice-problem" role="alert">
          {photos.problem}
        </p>
      )}
      {photos.images.length > 0 && (
        <ul className="item-thumbs">
          {photos.images.map((im) => (
            <Thumb
              key={im.id}
              itemId={itemId}
              image={im}
              onRemove={disabled ? undefined : () => void photos.remove(im.id)}
              // Only a picture can be a drawn answer; a PDF or a workbook cannot.
              onUseAsFinal={disabled || onUseAsFinal === undefined || im.kind !== undefined ? undefined : () => onUseAsFinal(im)}
              final={finalId === im.id}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
