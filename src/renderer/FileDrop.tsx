// The one box where the user gives files, by dropping them or by choosing them (docs/design-rules.md, section 0.4, "A place to
// drop files"). It stands alone: its dashed outline is its only edge, and it is never set inside another box or joined to one.
// In its middle are an icon and one line, "Drag & drop your files or Browse", where Browse opens the file picker. The "?" after
// the line holds what the user may want to look up: the formats that are read, and the largest size where there is one. What
// became of the files is shown by the page the box stands on. A course's files (inbox/DropArea.tsx) and the files and pictures
// of a Practice answer (practice/Photos.tsx) are both given through it.
import { useRef, useState, type DragEvent, type ReactElement } from "react";
import { CloudUpload } from "lucide-react";
import { FloatTip } from "./HoverNote.tsx";
import { DropEdge } from "./inbox/DropEdge.tsx";

interface Props {
  /** What is given, as the line names it: "files" or "pictures". */
  what?: string;
  /** What the "?" says: the formats that are read, and the largest size where there is one. */
  tip: string;
  /** The file picker's own filter, as an input's `accept`; left out, the picker shows every file. */
  accept?: string | undefined;
  /** True while a file is dragged anywhere over the window, so the box can show it is ready. */
  dragging?: boolean;
  onFiles: (files: FileList | readonly File[]) => void;
}

/** Whether a drag over the page carries files (and not, say, a piece of selected text). */
const carriesFiles = (event: DragEvent): boolean => event.dataTransfer.types.includes("Files");

export function FileDrop({ what = "files", tip, accept, dragging = false, onFiles }: Props): ReactElement {
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  function onDrop(event: DragEvent): void {
    // The page around the box may take drops too; a drop on the box is taken once.
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    onFiles(event.dataTransfer.files);
  }

  return (
    <div
      className={`file-drop${over || dragging ? " ready" : ""}`}
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={onDrop}
    >
      <DropEdge />
      <CloudUpload className="file-drop-icon" size={28} strokeWidth={1.5} aria-hidden="true" />
      <p className="file-drop-words">
        {over ? (
          "Let go to add them"
        ) : (
          <>
            Drag &amp; drop your {what} or{" "}
            <button type="button" className="link-button" onClick={() => picker.current?.click()}>
              Browse
            </button>
          </>
        )}
        {/* The words float over the window: the box stands in the middle of a page, where words tied to it could reach past a pane's edge. */}
        <FloatTip label={`About: the ${what} you can give`} tip={tip} />
      </p>
      <input
        ref={picker}
        className="visually-hidden"
        type="file"
        multiple
        accept={accept}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          onFiles(e.currentTarget.files ?? []);
          // The same file chosen twice in a row should still count.
          e.currentTarget.value = "";
        }}
      />
    </div>
  );
}
