// The Library's graph (M36.1): every note a dot, every link a line, on a canvas the user
// can pan, zoom and drag, with a key that explains the lines and colours. M36.2 adds the
// regions (a shaded area and a name for each course and section of the plans) and settings
// for the layout and the display, set in the Library settings window (GraphSettingsPanel.tsx).
// It is one side of the Library's split page: the courses' side asks it to glide to a course, a
// section or a note, and a press here marks the same place there (LibraryScreen.tsx).
import { ChevronUp } from "lucide-react";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import type { LibraryGraph } from "../../shared/notes.ts";
import { PageMessage } from "../PageMessage.tsx";
import { dotColor, readPalette, readRegionPalette, type GraphPalette } from "./graph/colors.ts";
import { drawnGraphOf } from "./graph/derive.ts";
import { GraphCanvasRenderer, type Camera } from "./graph/graph-canvas.ts";
import { forcesOf, sameForces, type GraphSettings } from "./graph/graph-settings.ts";
import { GRAPH_SETTINGS_CHANGED, loadGraphSettings } from "./graph/graph-settings-store.ts";
import { layOut } from "./graph/layout.ts";
import { buildRegions } from "./graph/regions.ts";

/**
 * Where the dots and the camera were when the user last left the graph, so opening a
 * note and coming back finds it as it was. It lasts until the app closes.
 */
const remembered: { places: Map<string, { x: number; y: number }>; camera: Camera | null } = { places: new Map(), camera: null };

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

function GraphPane({ library, chosen, onPress, onRegion, handle, foot }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<GraphCanvasRenderer | null>(null);
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const regionRef = useRef(onRegion);
  regionRef.current = onRegion;
  const [palette, setPalette] = useState<GraphPalette>(readPalette);
  const [regionPalette, setRegionPalette] = useState<string[]>(readRegionPalette);
  const [settings, setSettings] = useState<GraphSettings>(loadGraphSettings);
  const drawn = useMemo(() => drawnGraphOf(library.graph), [library.graph]);
  const regions = useMemo(() => buildRegions(library.graph.notes, library.placements), [library.graph, library.placements]);
  /** The settings now, for the effects that must not run again when only a setting changes. */
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** The forces last given to the layout, so a change to the display alone does not set the layout moving. */
  const appliedForces = useRef(forcesOf(settings));

  // The renderer lives as long as the canvas does.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const renderer = new GraphCanvasRenderer(
      canvas,
      {
        onSelect: (id) => pressRef.current(id),
        onRegion: (kind, key) => regionRef.current(kind, key),
        onCameraMove: (camera) => {
          remembered.camera = camera;
        },
      },
      remembered.camera,
    );
    rendererRef.current = renderer;
    return () => {
      remembered.places = renderer.getPlaces();
      remembered.camera = renderer.getCamera();
      renderer.destroy();
      rendererRef.current = null;
    };
  }, []);

  // The dots and lines: placed once per graph, from where they were if the graph is the same.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer === null) return;
    const dots = drawn.dots.map((d) => ({ ...d })); // the simulation changes these objects
    const current = renderer.getPlaces();
    const forces = forcesOf(settingsRef.current);
    layOut(dots, drawn.lines, current.size > 0 ? current : remembered.places, { forces, regions });
    appliedForces.current = forces;
    renderer.setForces(forces, false);
    renderer.setDisplay(settingsRef.current);
    renderer.setData({ dots, lines: drawn.lines, regions });
  }, [drawn, regions]);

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
    // A shell (a note not written yet) has no recall: it is a pale ring, not a coloured dot.
    const dotColors = new Map(library.graph.notes.map((n) => [n.id, n.shell === true ? palette.shell : dotColor(library.recall[n.id], palette)] as const));
    const apply = (): void => rendererRef.current?.setStyle({ dotColors, colors: palette, regionPalette, fontFamily: getComputedStyle(document.body).fontFamily });
    apply();
    // Titles are measured in the page's font, so measure again once it has loaded.
    void document.fonts.ready.then(apply);
  }, [library, palette, regionPalette, drawn]);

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
  }, [settings.moving]);

  // The settings are changed in the Library settings window (GraphSettingsPanel.tsx), which the graph follows as they change.
  useEffect(() => {
    const follow = (e: Event): void => setSettings((e as CustomEvent<GraphSettings>).detail);
    window.addEventListener(GRAPH_SETTINGS_CHANGED, follow);
    return () => window.removeEventListener(GRAPH_SETTINGS_CHANGED, follow);
  }, []);

  useEffect(() => {
    rendererRef.current?.setChosen(chosen);
  }, [chosen]);

  useImperativeHandle(
    handle,
    () => ({
      showRegion: (kind, key) => rendererRef.current?.zoomToRegion(kind, key),
      showNote: (id) => rendererRef.current?.showNote(id),
      showAll: () => rendererRef.current?.fit(true),
      refit: () => rendererRef.current?.fit(),
    }),
    [],
  );

  return (
    <div className="graph">
      <div className="graph-stage">
        <canvas ref={canvasRef} className="graph-canvas" aria-label="Graph of your notes. The courses' side lists every note for the keyboard." />
        <div className="graph-controls">
          <div className="graph-zoom">
            <button type="button" className="tool" aria-label="Zoom out" onClick={() => rendererRef.current?.zoomBy(1 / 1.4)}>
              −
            </button>
            <button type="button" className="tool" aria-label="Zoom in" onClick={() => rendererRef.current?.zoomBy(1.4)}>
              +
            </button>
            <button type="button" className="tool" onClick={() => rendererRef.current?.fit(true)}>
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
          <Key shells={library.graph.notes.filter((n) => n.shell === true).length} regions={regions.sections.length} />
          {foot}
        </div>
      </div>
    </div>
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
function Key({ shells, regions }: { shells: number; regions: number }) {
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
          <li title="Study the first note before the second">
            <svg viewBox="0 0 28 12" aria-hidden="true">
              <line x1="1" y1="6" x2="20" y2="6" stroke="var(--graph-prerequisite)" strokeWidth="1.2" strokeLinecap="round" />
              <path d="M27 6 L19.5 2.8 L19.5 9.2 Z" fill="var(--graph-prerequisite)" />
            </svg>
            Prerequisite
          </li>
          <li title="A note you have not studied yet">
            <i className="swatch" style={{ background: "var(--graph-never)" }} aria-hidden="true" />
            Never studied
          </li>
          <li title="The notes meeting at the dot, taken together, lead to the note at the arrow">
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
          </li>
          <li title="A review of this note is waiting">
            <i className="swatch" style={{ background: "var(--graph-due)" }} aria-hidden="true" />
            Due
          </li>
          <li title="A note is a kind of the idea it points to">
            <svg viewBox="0 0 28 12" aria-hidden="true">
              <line x1="1" y1="6" x2="27" y2="6" stroke="var(--graph-kind-of)" strokeWidth="1.4" strokeDasharray="4 3" strokeLinecap="round" />
            </svg>
            Kind of
          </li>
          <li title="The chance that you recall the note today, from low to high">
            <i className="swatch ramp" aria-hidden="true" />
            Recall today
          </li>
          {regions > 0 && (
            <li title="A shaded area holds the notes of one section of a course, which is named over it. A course's sections share a colour. Click a name to zoom to it.">
              <i className="swatch regions" aria-hidden="true" />
              Section
            </li>
          )}
          {shells > 0 && (
            <li title={`A pale ring is a note that is not written yet (${shells} now). Each is written when you are close to it in Learn, or when you press Write now on it.`}>
              <i className="swatch shell" aria-hidden="true" />
              Not written
            </li>
          )}
        </ul>
      )}
    </aside>
  );
}
