// The Library's graph (M36.1): every note a dot, every link a line, on a canvas the user
// can pan, zoom and drag, with a key that explains the lines and colours. M36.2 adds the
// regions (a shaded area and a name for each course and section of the plans) and settings
// for the layout and the display, set in the Library settings window (GraphSettingsPanel.tsx).
// It is one side of the Library's split page: the courses' side asks it to glide to a course, a
// section or a note, and a press here marks the same place there (LibraryScreen.tsx). While the courses' side shows one course,
// the graph shows that course alone, every note in its own section of the course, a note other courses share too, with "All courses"
// one press away (the user, 2026-12-19).
import { ChevronUp } from "lucide-react";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import type { LibraryGraph } from "../../shared/notes.ts";
import { useHoverTip } from "../HoverNote.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { dotColor, readPalette, readRegionPalette, type GraphPalette } from "./graph/colors.ts";
import { drawnGraphOf, graphOfNotes } from "./graph/derive.ts";
import { GraphCanvasRenderer } from "./graph/graph-canvas.ts";
import { forcesOf, sameForces, type GraphSettings } from "./graph/graph-settings.ts";
import { GRAPH_SETTINGS_CHANGED, loadGraphSettings } from "./graph/graph-settings-store.ts";
import { buildRegions, courseRegions, sharedNotes } from "./graph/regions.ts";
import { layoutFor } from "./graph/view-layout.ts";

/** The key of the view of the whole Library; a course's view is keyed by its code. */
const ALL = "";

type Move = (renderer: GraphCanvasRenderer) => void;

/** What the page can ask the graph for: the courses' side moves it. */
export interface GraphHandle {
  /** Glides the view to a course or a section (by its region's key, regions.ts). */
  showRegion: (kind: "course" | "section", key: string) => void;
  /** Brings a note into view. */
  showNote: (id: string) => void;
  /** Glides the view back to the whole graph. */
  showAll: () => void;
  /** Frames the whole graph at once, with no glide: for when the graph's room has just changed. */
  refit: () => void;
}

interface Props {
  library: LibraryGraph;
  /** The note marked on both sides of the Library: it is ringed, and its title shows at any zoom. Null for none. */
  chosen: string | null;
  /** A press on a note's dot. */
  onPress: (id: string) => void;
  /** A press on a course's or a section's name, after the view has started to glide to it. */
  onRegion: (kind: "course" | "section", key: string) => void;
  handle: Ref<GraphHandle>;
  /** What stands at the foot of the graph, beside the key: the marked note's name and buttons while the courses' side is closed. */
  foot?: ReactNode;
  /** The course the courses' side shows, or null when it shows the list. */
  course: { code: string; name: string } | null;
  /** True when the user chose to see all courses while one is open on the courses' side. */
  whole: boolean;
  onWhole: (whole: boolean) => void;
}

export function GraphView(props: Props) {
  const { library } = props;
  if (library.graph.notes.length === 0) {
    return (
      <PageMessage title="Your library has no notes yet.">
        <p>Once your first notes are written, they appear here as a graph you can explore.</p>
      </PageMessage>
    );
  }
  return <GraphPane {...props} />;
}

function GraphPane({ library, chosen, onPress, onRegion, handle, foot, course, whole, onWhole }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<GraphCanvasRenderer | null>(null);
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const regionRef = useRef(onRegion);
  regionRef.current = onRegion;
  const [palette, setPalette] = useState<GraphPalette>(readPalette);
  const [regionPalette, setRegionPalette] = useState<string[]>(readRegionPalette);
  const [settings, setSettings] = useState<GraphSettings>(loadGraphSettings);
  const shared = useMemo(() => sharedNotes(library.placements), [library.placements]);
  const code = course?.code;
  // The notes of the course on the courses' side, when the graph shows that course alone; null for the whole Library. A course with no
  // notes in the graph yet is shown among the others.
  const courseNotes = useMemo(() => {
    if (code === undefined) return null;
    const own = new Set(Object.entries(library.placements).flatMap(([id, placed]) => (placed.some((p) => p.course === code) ? [id] : [])));
    return library.graph.notes.some((n) => own.has(n.id)) ? own : null;
  }, [code, library.graph, library.placements]);
  const ownNotes = whole ? null : courseNotes;
  const viewKey = ownNotes === null || course === null ? ALL : course.code;
  const drawn = useMemo(() => {
    const graph = ownNotes === null ? library.graph : graphOfNotes(library.graph, ownNotes);
    const d = drawnGraphOf(graph);
    return { ...d, dots: d.dots.map((dot) => (shared.has(dot.id) ? { ...dot, shared: true } : dot)) };
  }, [library.graph, ownNotes, shared]);
  const regions = useMemo(
    () => (viewKey === ALL ? buildRegions(library.graph.notes, library.placements) : courseRegions(library.graph.notes, library.placements, viewKey)),
    [library.graph, library.placements, viewKey],
  );
  // Only a view with no picture yet shows the spinner. A refresh can be placing new dots while the old ones are visible.
  const [waiting, setWaiting] = useState(true);
  const previousKey = useRef(viewKey);
  const placing = useRef(true);
  const nextMove = useRef<Move | null>(null);
  const courseRef = useRef(course);
  courseRef.current = course;
  /** The settings now, for the effects that must not run again when only a setting changes. */
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** The forces last given to the layout, so a change to the display alone does not set the layout moving. */
  const appliedForces = useRef(forcesOf(settings));

  // Each view has its own canvas. Closing it stops any glide or drag, even while the next view is settling.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    setWaiting(true);
    const view = layoutFor(viewKey);
    const renderer = new GraphCanvasRenderer(
      canvas,
      {
        onSelect: (id) => pressRef.current(id),
        onRegion: (kind, key) => regionRef.current(kind, key),
        onCameraMove: (camera) => {
          view.camera = camera;
        },
      },
      view.camera,
    );
    rendererRef.current = renderer;
    // Switching back to the whole Library shows where the open course sits. A later press can choose another destination.
    if (previousKey.current !== viewKey && viewKey === ALL) {
      nextMove.current = (r) => {
        const open = courseRef.current;
        if (open !== null) r.zoomToRegion("course", open.code);
        else r.fit();
      };
    }
    previousKey.current = viewKey;
    return () => {
      renderer.destroy();
      rendererRef.current = null;
      nextMove.current = null;
    };
  }, [viewKey]);

  // Keep a settled picture on screen during a refresh of the same view. Only the current request can update the canvas.
  useLayoutEffect(() => {
    const renderer = rendererRef.current;
    if (renderer === null) return;
    const view = layoutFor(viewKey);
    let current = true;
    placing.current = true;
    const draw = (): void => {
      if (!current) return;
      const latest = forcesOf(settingsRef.current);
      const dots = view.place(drawn, regions, latest);
      if (dots instanceof Promise) {
        void dots.then(draw);
        return;
      }
      const forces = view.settledWith ?? latest;
      appliedForces.current = latest;
      renderer.setForces(forces, false);
      renderer.setDisplay(settingsRef.current);
      renderer.setData({ dots, lines: drawn.lines, regions });
      if (!sameForces(forces, latest)) renderer.setForces(latest);
      placing.current = false;
      setWaiting(false);
      nextMove.current?.(renderer);
      nextMove.current = null;
    };
    draw();
    return () => {
      current = false;
      if (!placing.current) view.remember(renderer.getPlaces());
    };
  }, [drawn, regions, viewKey]);

  // A setting changed: the forces move the layout, the display settings redraw it.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer === null) return;
    const forces = forcesOf(settings);
    if (!sameForces(forces, appliedForces.current)) {
      appliedForces.current = forces;
      renderer.setForces(forces);
    }
    renderer.setDisplay(settings);
  }, [settings]);

  // The colours: follow the user's recall and the chosen theme without moving anything.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer === null) return;
    // A shell (a note not written yet) has no recall: it is a pale ring, not a coloured dot.
    const dotColors = new Map(library.graph.notes.map((n) => [n.id, n.shell === true ? palette.shell : dotColor(library.recall[n.id], palette)] as const));
    const apply = (): void => renderer.setStyle({ dotColors, colors: palette, regionPalette, fontFamily: getComputedStyle(document.body).fontFamily });
    apply();
    // Titles are measured in the page's font, so measure again once it has loaded.
    let current = true;
    void document.fonts.ready.then(() => {
      if (current) apply();
    });
    return () => {
      current = false;
    };
  }, [library, palette, regionPalette, viewKey]);

  useEffect(() => {
    // The canvas cannot follow a stylesheet by itself, so it reads its colours again when the theme changes (theme-store.ts).
    const onChange = (): void => {
      setPalette(readPalette());
      setRegionPalette(readRegionPalette());
    };
    window.addEventListener("otto-theme-changed", onChange);
    return () => window.removeEventListener("otto-theme-changed", onChange);
  }, []);

  useEffect(() => {
    rendererRef.current?.setPhysics(settings.moving);
  }, [settings.moving, viewKey]);

  // The settings are changed in the Library settings window (GraphSettingsPanel.tsx), which the graph follows as they change.
  useEffect(() => {
    const follow = (e: Event): void => setSettings((e as CustomEvent<GraphSettings>).detail);
    window.addEventListener(GRAPH_SETTINGS_CHANGED, follow);
    return () => window.removeEventListener(GRAPH_SETTINGS_CHANGED, follow);
  }, []);

  useEffect(() => {
    rendererRef.current?.setChosen(chosen);
  }, [chosen, viewKey]);

  useImperativeHandle(handle, () => {
    const move = (go: Move): void => {
      // Follow the press on a visible graph immediately. A new note or section may only be in the incoming data.
      if (placing.current) nextMove.current = go;
      if (rendererRef.current !== null && (!placing.current || !waiting)) go(rendererRef.current);
    };
    return {
      showRegion: (kind, key) => move((r) => r.zoomToRegion(kind, key)),
      showNote: (id) => move((r) => r.showNote(id)),
      showAll: () => move((r) => r.fit(true)),
      refit: () => move((r) => r.fit()),
    };
  }, [waiting]);

  return (
    <div className="graph">
      <div className="graph-stage" aria-busy={waiting}>
        <canvas key={viewKey} ref={canvasRef} className="graph-canvas" aria-label="Graph of your notes. The courses' side lists every note for the keyboard." style={{ visibility: waiting ? "hidden" : "visible" }} />
        {waiting && <span className="work-spinner" role="img" aria-label="at work" style={{ position: "absolute", inset: 0, margin: "auto" }} />}
        <div className="graph-controls">
          {course !== null && courseNotes !== null && (
            <div className="lib-sides graph-view" role="group" aria-label="Courses the graph shows">
              <button type="button" aria-pressed={whole} onClick={() => onWhole(true)}>
                All courses
              </button>
              <button type="button" aria-pressed={!whole} title={course.name} onClick={() => onWhole(false)}>
                <span className="graph-view-name">{course.name}</span>
              </button>
            </div>
          )}
          <div className="graph-zoom">
            <button type="button" className="tool" aria-label="Zoom out" disabled={waiting} onClick={() => rendererRef.current?.zoomBy(1 / 1.4)}>
              −
            </button>
            <button type="button" className="tool" aria-label="Zoom in" disabled={waiting} onClick={() => rendererRef.current?.zoomBy(1.4)}>
              +
            </button>
            <button type="button" className="tool" disabled={waiting} onClick={() => rendererRef.current?.fit(true)}>
              Fit
            </button>
          </div>
        </div>
        {library.unreadable.length > 0 && (
          <p className="graph-notice">
            {library.unreadable.length === 1 ? "1 note file could not be read" : `${library.unreadable.length} note files could not be read`}:{" "}
            {library.unreadable.join(", ")}
          </p>
        )}
        <div className="graph-foot">
          <Key shells={drawn.dots.filter((d) => d.shell === true).length} regions={settings.shading ? regions.sections.length : 0} shared={drawn.dots.some((d) => d.shared === true)} />
          {foot}
        </div>
      </div>
    </div>
  );
}

/** One mark of the key and its name; its sentence shows at the pointer and at the keyboard. `dot` puts it with the dots, not the lines. */
function KeyItem({ tip, dot = false, children }: { tip: string; dot?: boolean; children: ReactNode }) {
  const { id, owner, words } = useHoverTip(tip);
  return (
    <li tabIndex={0} data-dot={dot ? "" : undefined} aria-describedby={id} {...owner}>
      {children}
      {words}
    </li>
  );
}

/** Whether the key is open is kept on this computer. It starts closed: the graph has the room, and a user who wants the key opens it once. */
const KEY_OPEN = "otto.graph.keyOpen";

function keyStartsOpen(): boolean {
  try {
    return window.localStorage.getItem(KEY_OPEN) === "1";
  } catch {
    return false;
  }
}

/**
 * The key at the foot of the graph: a small button that opens, above itself, a short list of what each kind of line and each colour
 * of dot means. The button stays where it is whether the key is open or closed.
 * Each entry is a name of one or two words; the sentence that explains it is its tooltip. `shells` is how many notes are not written
 * yet; `regions` how many sections are shaded.
 */
function Key({ shells, regions, shared }: { shells: number; regions: number; shared: boolean }) {
  const [open, setOpen] = useState(keyStartsOpen);
  const flip = (): void => {
    setOpen(!open);
    try {
      window.localStorage.setItem(KEY_OPEN, open ? "0" : "1");
    } catch {
      // Without storage the key starts closed next time, which is only a convenience lost.
    }
  };
  return (
    <aside className={`graph-key${open ? " is-open" : ""}`} aria-label="Key to the graph">
      <button type="button" className="graph-key-toggle" aria-expanded={open} aria-controls={open ? "graph-key-list" : undefined} onClick={flip}>
        <ChevronUp size={14} strokeWidth={1.75} aria-hidden="true" />
        Key
      </button>
      {open && (
        <ul id="graph-key-list">
          <KeyItem tip="Study the first note before the second">
            <svg viewBox="0 0 28 12" aria-hidden="true">
              <line x1="1" y1="6" x2="20" y2="6" stroke="var(--graph-prerequisite)" strokeWidth="1.2" strokeLinecap="round" />
              <path d="M27 6 L19.5 2.8 L19.5 9.2 Z" fill="var(--graph-prerequisite)" />
            </svg>
            Prerequisite
          </KeyItem>
          <KeyItem tip="The notes meeting at the dot, taken together, lead to the note at the arrow">
            <svg viewBox="0 0 28 12" aria-hidden="true">
              <g stroke="var(--graph-argument)" strokeWidth="1.4" strokeLinecap="round">
                <line x1="1" y1="1.5" x2="11" y2="6" />
                <line x1="1" y1="10.5" x2="11" y2="6" />
                <line x1="11" y1="6" x2="20" y2="6" />
              </g>
              <circle cx="11" cy="6" r="2" fill="var(--graph-argument)" />
              <path d="M27 6 L19.5 2.8 L19.5 9.2 Z" fill="var(--graph-argument)" />
            </svg>
            Follows from
          </KeyItem>
          <KeyItem tip="A note is a kind of the idea it points to">
            <svg viewBox="0 0 28 12" aria-hidden="true">
              <line x1="1" y1="6" x2="27" y2="6" stroke="var(--graph-kind-of)" strokeWidth="1.4" strokeDasharray="4 3" strokeLinecap="round" />
            </svg>
            Kind of
          </KeyItem>
          {regions > 0 && (
            <KeyItem tip="Each shaded area is a section. Sections in the same course share a colour.">
              <i className="swatch regions" aria-hidden="true" />
              Section
            </KeyItem>
          )}
          <KeyItem dot tip="A note you have not studied yet">
            <i className="swatch" style={{ background: "var(--graph-never)" }} aria-hidden="true" />
            Never studied
          </KeyItem>
          <KeyItem dot tip="A review of this note is waiting">
            <i className="swatch" style={{ background: "var(--graph-due)" }} aria-hidden="true" />
            Due
          </KeyItem>
          <KeyItem dot tip="The chance that you recall the note today, from low to high">
            <i className="swatch ramp" aria-hidden="true" />
            Recall today
          </KeyItem>
          {shared && (
            <KeyItem dot tip="A note more than one course holds. It is one note, with one memory, in each of its courses.">
              {/* A dot as large as the key's other dots, with the graph's two arcs at its upper left and lower right. */}
              <svg viewBox="0 -1 28 18" aria-hidden="true">
                <circle cx="14" cy="8" r="5.5" fill="var(--graph-never)" />
                <path d="M6.35 5.66 A8 8 0 0 1 11.66 0.35 M21.65 10.34 A8 8 0 0 1 16.34 15.65" fill="none" stroke="var(--graph-label)" strokeOpacity="0.6" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              Shared
            </KeyItem>
          )}
          {shells > 0 && (
            <KeyItem dot tip={`A pale ring is a note that has not been written yet. This graph has ${shells} ${shells === 1 ? "such note" : "such notes"}.`}>
              <i className="swatch shell" aria-hidden="true" />
              Not written
            </KeyItem>
          )}
        </ul>
      )}
    </aside>
  );
}
