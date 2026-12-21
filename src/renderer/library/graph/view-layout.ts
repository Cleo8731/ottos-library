// A view of the graph keeps its places, camera and any layout in progress across visits to the Library.
import type { DrawnGraph } from "./derive.ts";
import type { Camera, Pt } from "./graph-canvas.ts";
import type { ForceSettings } from "./graph-settings.ts";
import type { GraphDot } from "./layout.ts";
import type { RegionModel } from "./regions.ts";

type Place = Pt & Pick<GraphDot, "vx" | "vy">;

export interface LayoutRequest {
  drawn: DrawnGraph;
  places: Map<string, Pt>;
  regions: RegionModel;
  forces: ForceSettings;
}

function settleInWorker(request: LayoutRequest): Promise<GraphDot[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./layout-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<GraphDot[]>) => {
      worker.terminate();
      resolve(data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(event.error ?? new Error(event.message));
    };
    worker.postMessage(request);
  });
}

export class ViewLayout {
  camera: Camera | null = null;
  /** The initial forces, so a setting changed during the calculation can still move the live graph. */
  settledWith: ForceSettings | null = null;
  private places = new Map<string, Place>();
  private sections = new Map<string, string>();
  private pending: Promise<void> | null = null;
  private readonly settle: typeof settleInWorker;

  constructor(settle = settleInWorker) {
    this.settle = settle;
  }

  /** Keep the places the user left on the canvas, including any dragged dots. */
  remember(places: Map<string, Pt>): void {
    this.places = places;
    this.settledWith = null;
  }

  /**
   * Gives the canvas its own movable dots immediately when every place is known. Otherwise the view settles once,
   * even if the page closes or more notices arrive. When it finishes the caller asks again with the latest graph,
   * so a new title, link or shell is drawn from that graph and any further new dots settle from these places.
   */
  place(drawn: DrawnGraph, regions: RegionModel, forces: ForceSettings): GraphDot[] | Promise<void> {
    if (this.pending !== null) return this.pending;
    const sections = new Map([...regions.sectionsOf].map(([id, keys]) => [id, keys.join("\n")]));
    const places = new Map([...this.places].filter(([id]) => !this.sections.has(id) || this.sections.get(id) === sections.get(id)));
    if (drawn.dots.every((d) => places.has(d.id))) {
      this.sections = sections;
      return drawn.dots.map((d) => ({ ...d, ...places.get(d.id) }));
    }

    this.pending = this.settle({ drawn, places, regions, forces })
      .then((dots) => {
        this.sections = sections;
        this.settledWith = forces;
        // The live simulation starts with the velocities left by the settling pass.
        this.places = new Map(dots.map(({ id, x, y, vx, vy }) => [id, { x: x ?? 0, y: y ?? 0, vx, vy }]));
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }
}

const views = new Map<string, ViewLayout>();

/** The whole Library and each course have independent places, even for a note they share. */
export function layoutFor(key: string): ViewLayout {
  let view = views.get(key);
  if (view === undefined) views.set(key, (view = new ViewLayout()));
  return view;
}
