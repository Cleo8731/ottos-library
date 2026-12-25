// A table of a course's files with a column of tick boxes for each thing a file is used for (the user, 2026-12-24, in place of a menu in
// each row that held the boxes). A box holds as it is pressed, and a drag paints many at once, down a column or along a row
// (tick-paint.ts). A file with no box ticked is not used. What a use does is said once, behind the "?" at the head of its column.
//
// The names' column stands still while the rest scrolls sideways under it, where the page is too narrow for every column.
//
// A box shows the new use at once, before the app has kept it. When the app refuses a change the box goes back, and the reason stands
// under the file's name.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ComponentProps, type ReactElement } from "react";
import { MATERIAL_USES, USE_WORDS, withUse, type MaterialFile, type MaterialUse, type UsesChange } from "../../shared/materials.ts";
import { ColumnName } from "../TableParts.tsx";
import { useTickPaint, type Painted } from "../tick-paint.ts";
import { TickBox } from "../TickBox.tsx";
import { WorkError } from "../WorkButton.tsx";

interface Uses {
  /** The uses that have a column, in order. */
  columns: readonly MaterialUse[];
  /** What a file is used for, as the table shows it now. */
  of: (file: MaterialFile) => readonly MaterialUse[];
  set: (file: MaterialFile, use: MaterialUse, on: boolean) => void;
  /** Why the last change of this file was refused. */
  refused: (id: string) => string | null;
}
const UsesContext = createContext<Uses>({ columns: [], of: (file) => file.uses, set: () => undefined, refused: () => null });

/** What the painted boxes of a row make of its file's uses. The box nearest to where the drag began goes last, so it wins over one that cannot stand beside it. */
export const paintedUses = (uses: readonly MaterialUse[], columns: readonly string[], ticked: boolean): readonly MaterialUse[] =>
  [...columns].reverse().reduce<readonly MaterialUse[]>((now, use) => withUse(now, use as MaterialUse, ticked), uses);

const sameUses = (a: readonly MaterialUse[], b: readonly MaterialUse[]): boolean => a.length === b.length && a.every((u) => b.includes(u));

interface Props extends ComponentProps<"table"> {
  subject: string;
  files: readonly MaterialFile[];
  /** The uses that get a column; left out, every use. */
  columns?: readonly MaterialUse[];
}

export function UsesTable({ subject, files, columns = MATERIAL_USES, className, ...table }: Props): ReactElement {
  const ref = useRef<HTMLTableElement>(null);
  // A change shown before the app's own word on the file comes. `was` is that word as it stood: once it is another, the change is in it.
  const [held, setHeld] = useState<ReadonlyMap<string, { uses: readonly MaterialUse[]; was: readonly MaterialUse[] }>>(new Map());
  const [refusal, setRefusal] = useState<{ ids: readonly string[]; reason: string } | null>(null);
  const now = useCallback((file: MaterialFile): readonly MaterialUse[] => {
    const change = held.get(file.id);
    return change !== undefined && change.was === file.uses ? change.uses : file.uses;
  }, [held]);
  const save = useCallback((next: readonly { file: MaterialFile; uses: readonly MaterialUse[] }[]): void => {
    const changes: UsesChange[] = next.filter((n) => n.file.sortedBy === null || !sameUses(n.uses, now(n.file))).map((n) => ({ id: n.file.id, uses: [...n.uses] }));
    if (changes.length === 0) return;
    const ids = changes.map((c) => c.id);
    setRefusal(null);
    setHeld((old) => new Map([...old, ...next.filter((n) => ids.includes(n.file.id)).map((n) => [n.file.id, { uses: n.uses, was: n.file.uses }] as const)]));
    const refuse = (reason: string): void => {
      setHeld((old) => new Map([...old].filter(([id]) => !ids.includes(id))));
      setRefusal({ ids, reason });
    };
    void window.otto.setMaterialUses(subject, changes).then(
      (result) => (result.ok ? undefined : refuse(result.reason)),
      () => refuse("This could not be changed. Please try again."),
    );
  }, [subject, now]);
  const painted = useTickPaint(ref, (p: Painted) =>
    save(files.flatMap((file) => {
      const ticks = p.rows.get(file.id);
      return ticks === undefined ? [] : [{ file, uses: paintedUses(now(file), ticks, p.ticked) }];
    })),
  );
  const uses = useMemo<Uses>(() => ({
    columns,
    of: (file) => {
      const ticks = painted?.rows.get(file.id);
      return painted === null || ticks === undefined ? now(file) : paintedUses(now(file), ticks, painted.ticked);
    },
    set: (file, use, on) => save([{ file, uses: withUse(now(file), use, on) }]),
    refused: (id) => (refusal?.ids[0] === id ? refusal.reason : null),
  }), [columns, painted, now, save, refusal]);
  return (
    <UsesContext.Provider value={uses}>
      <table {...table} ref={ref} className={`plan-table materials-table uses-table${className === undefined ? "" : ` ${className}`}`} />
    </UsesContext.Provider>
  );
}

/** The heads of the columns of tick boxes. */
export function UsesHeads(): ReactElement {
  return (
    <>
      {useContext(UsesContext).columns.map((use) => (
        <th key={use} scope="col" className="mat-col-use">
          <ColumnName name={USE_WORDS[use].name} tip={USE_WORDS[use].tip} />
        </th>
      ))}
    </>
  );
}

/** A file's tick boxes, one cell for each use. Its row carries data-tick-row with the file's id. */
export function UsesCells({ file }: { file: MaterialFile }): ReactElement {
  const uses = useContext(UsesContext);
  const now = uses.of(file);
  return (
    <>
      {uses.columns.map((use) => (
        <td key={use} className="mat-use" data-tick={use}>
          <TickBox checked={now.includes(use)} label={`${USE_WORDS[use].name}: ${file.name}`} onChange={(on) => uses.set(file, use, on)} />
        </td>
      ))}
    </>
  );
}

/** Why a file's last change was refused, under its name. */
export function UsesRefusal({ file }: { file: MaterialFile }): ReactElement | null {
  const reason = useContext(UsesContext).refused(file.id);
  return reason === null ? null : <WorkError>{reason}</WorkError>;
}
