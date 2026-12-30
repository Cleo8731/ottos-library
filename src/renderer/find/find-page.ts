// The search of a page (Ctrl+F): gathers the page's words, marks every place the words looked for stand, and brings one after the
// other into view. The marks are the browser's own highlights (styles in find.css), so nothing on the page is changed to draw them.
// What is searched is what is on the screen: the window over the page while one is open, else the page and what stands over it. The
// side bar and the window's own buttons are on every page, so they are left out, as is the bar itself.
import { flushSync } from "react-dom";
import { endFoldSearch, foldsAround, openFoldsForSearch } from "../Fold.tsx";
import type { Host } from "../host-window.ts";
import { FIELDS, FieldMirror, type Field } from "./field-mirror.ts";
import { PageText, evenedQuery } from "./find-text.ts";

/** The names of the two highlights: every match, and the one the user is at. */
const EACH = "find-each";
const CURRENT = "find-current";

/** Never searched: what stands on every page, what is not text, a formula's second copy for screen readers, and words for screen readers alone. */
const LEFT_OUT =
  ".sidebar, .frame-buttons, .title-strip, #window-buttons, .window-buttons, [data-find], script, style, template, noscript, select, canvas, math-field, title, desc, .katex-mathml, .visually-hidden";

/** How long the page may go on changing before it is searched again, in milliseconds. */
const SETTLE_MS = 120;

/** What the bar shows: how many matches, and which one the user is at, counted from 1; 0 for none. */
export interface Found {
  count: number;
  at: number;
}

/** A text of the page, or a field's copy of its words. */
interface Source {
  node: Text;
  mirror: FieldMirror | null;
}

interface Match {
  from: Source;
  start: number;
  to: Source;
  end: number;
}

/** The part of the window to search now: the topmost open dialog, else the whole page. */
export function scopeOf(doc: Document): HTMLElement {
  return [...doc.querySelectorAll<HTMLElement>("dialog:modal")].at(-1) ?? doc.body;
}

/** The element's box as it can be seen: without its border and its scroll bars. */
function areaOf(el: HTMLElement): { top: number; bottom: number; left: number; right: number } {
  const rect = el.getBoundingClientRect();
  const top = rect.top + el.clientTop;
  const left = rect.left + el.clientLeft;
  return { top, bottom: top + el.clientHeight, left, right: left + el.clientWidth };
}

export class PageSearch {
  private readonly host: Host;
  private readonly scope: HTMLElement;
  /** The bar's own element, which also holds the copies of the fields' words. */
  private readonly bar: HTMLElement;
  private readonly tell: (found: Found) => void;
  private readonly gone: () => void;

  private query = "";
  private sources: Source[] = [];
  private matches: Match[] = [];
  /** The match the user is at; -1 for none. */
  private at = -1;
  private readonly mirrors = new Map<Field, FieldMirror>();
  /** The match the user last went to with a key or a button; other words are looked for from there on. Null until they have. */
  private chosen: Match | null = null;
  /** The box the user had scrolled when the search began, and what they were reading in it: the first match is looked for from there on. Null at the page's top. */
  private readonly begin: { box: HTMLElement; el: Element } | null;
  /** Where each box that was scrolled stood before the search opened anything. Null until it has. */
  private places: Map<Element, number> | null = null;
  /** The small folds the browser opens itself (<details>) that the search has met, and those it opened. */
  private readonly metDetails = new WeakSet<HTMLDetailsElement>();
  private readonly openedDetails = new Set<HTMLDetailsElement>();

  private readonly watch: MutationObserver;
  private waiting: number | null = null;
  private frame: number | null = null;

  /** `tell` hears how many matches there are each time that changes; `gone`, that what was searched is no longer what is in front. */
  constructor(host: Host, scope: HTMLElement, bar: HTMLElement, tell: (found: Found) => void, gone: () => void) {
    this.host = host;
    this.scope = scope;
    this.bar = bar;
    this.tell = tell;
    this.gone = gone;
    this.begin = this.inView();
    this.watch = new host.MutationObserver((changes) => {
      if (changes.some((c) => !this.bar.contains(c.target))) this.soon();
    });
    this.watch.observe(host.document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["open", "hidden"] });
    host.document.addEventListener("input", this.typed, true);
    host.document.addEventListener("scroll", this.moved, true);
    host.addEventListener("resize", this.moved);
  }

  /**
   * Looks for other words, from a press of a key in the bar, and goes to the first match from where the user was: a match they went
   * to, else what they were reading. Never from a match that only the words before these led to, such as those of the last time.
   */
  look(query: string): void {
    this.query = query;
    if (evenedQuery(query) !== "") this.openAll();
    this.read();
    this.at = this.nextFrom(this.chosen);
    this.show();
    this.paint();
  }

  /** Goes to the next match, or with -1 to the one before it, and round from the last to the first. */
  step(by: 1 | -1): void {
    const { length } = this.matches;
    if (length === 0) return;
    this.at = this.at < 0 ? (by === 1 ? 0 : length - 1) : (this.at + by + length) % length;
    this.chosen = this.matches[this.at] ?? null;
    this.show();
    this.paint();
  }

  /**
   * Ends the search. The folds it opened close again, except those around the match the user is at, which stays where it is on the
   * screen; `still` is false when the page was left, so there is nothing to hold in place. Answers the match's place, to be selected.
   */
  end(still: boolean): Range | null {
    this.watch.disconnect();
    this.host.document.removeEventListener("input", this.typed, true);
    this.host.document.removeEventListener("scroll", this.moved, true);
    this.host.removeEventListener("resize", this.moved);
    if (this.waiting !== null) this.host.clearTimeout(this.waiting);
    if (this.frame !== null) this.host.cancelAnimationFrame(this.frame);
    this.host.CSS.highlights.delete(EACH);
    this.host.CSS.highlights.delete(CURRENT);
    for (const mirror of this.mirrors.values()) mirror.remove();
    const match = this.matches[this.at];
    const node = match === undefined ? null : (match.from.mirror?.field ?? match.from.node);
    if (!still || node === null || !node.isConnected) {
      if (still) flushSync(() => endFoldSearch(new Set()));
      else endFoldSearch(new Set());
      this.closeDetails(null);
      if (still) for (const [el, top] of this.places ?? []) el.scrollTop = top;
      return null;
    }
    const el = node instanceof this.host.Element ? node : node.parentElement;
    const before = el?.getBoundingClientRect().top ?? 0;
    const around = foldsAround(node);
    flushSync(() => endFoldSearch(around));
    this.closeDetails(node);
    const moved = (el?.getBoundingClientRect().top ?? 0) - before;
    const scroller = el === null ? null : this.scrollersOf(el)[0];
    if (scroller !== undefined && scroller !== null) scroller.scrollTop += moved;
    return match === undefined || match.from.mirror !== null || match.to.mirror !== null ? null : this.rangeOf(match);
  }

  // ---- What is on the page ----

  /** Opens every fold on the page once, so that what is in it can be found. */
  private openAll(): void {
    if (this.places === null) {
      this.places = new Map();
      for (const el of [this.scope, ...this.scope.querySelectorAll("*")]) if (el.scrollTop > 0) this.places.set(el, el.scrollTop);
    }
    const top = this.begin?.el.getBoundingClientRect().top ?? 0;
    // A fold inside another shows only once that one is open.
    for (let more = true; more; ) {
      flushSync(() => {
        more = openFoldsForSearch();
      });
    }
    this.openDetails();
    // What the user was reading stays where it is as the folds above it open.
    if (this.at < 0 && this.begin?.el.isConnected === true) this.begin.box.scrollTop += this.begin.el.getBoundingClientRect().top - top;
  }

  private openDetails(): void {
    for (const fold of this.scope.querySelectorAll("details")) {
      if (this.metDetails.has(fold)) continue;
      this.metDetails.add(fold);
      if (fold.open) continue;
      fold.open = true;
      this.openedDetails.add(fold);
    }
  }

  private closeDetails(around: Node | null): void {
    for (const fold of this.openedDetails) {
      const holds = around !== null && fold.contains(around) && fold.querySelector(":scope > summary")?.contains(around) !== true;
      if (!holds) fold.open = false;
    }
  }

  /** Gathers the page's words again, and every match in them. */
  private read(): void {
    this.sources = [];
    this.matches = [];
    const seen = new Set<Field>();
    if (evenedQuery(this.query) !== "") {
      const text = new PageText();
      this.gather(this.scope, false, text, seen);
      const source = (i: number): Source => this.sources[i] as Source;
      this.matches = text.find(this.query).map((m) => ({ from: source(m.from.piece), start: m.from.offset, to: source(m.to.piece), end: m.to.offset }));
    }
    for (const [field, mirror] of this.mirrors) {
      if (seen.has(field)) continue;
      mirror.remove();
      this.mirrors.delete(field);
    }
  }

  private gather(parent: Element, inFormula: boolean, text: PageText, seen: Set<Field>): void {
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) {
        text.add((child as Text).data);
        this.sources.push({ node: child as Text, mirror: null });
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (el.matches(LEFT_OUT)) continue;
      // A formula is one line of signs, however many boxes it is drawn with; the room between two of them is an empty box of its own.
      if (inFormula) {
        if (el.classList.contains("mspace")) text.gap();
        this.gather(el, true, text, seen);
        continue;
      }
      const style = this.host.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (el.matches(FIELDS)) {
        text.break();
        const mirror = this.mirrorOf(el as Field);
        seen.add(el as Field);
        text.add(mirror.words.data);
        this.sources.push({ node: mirror.words, mirror });
        text.break();
        continue;
      }
      const inFlow = style.display === "inline" || style.display === "contents";
      // A small box in a line (the last word of a title with its button, a tag) belongs to the line, with some room at its sides.
      const part = inFlow ? null : style.display.startsWith("inline") ? "gap" : "break";
      if (part !== null || el.tagName === "BR") text[part ?? "break"]();
      this.gather(el, el.classList.contains("katex"), text, seen);
      if (part !== null) text[part]();
    }
  }

  private mirrorOf(field: Field): FieldMirror {
    let mirror = this.mirrors.get(field);
    if (mirror === undefined) {
      mirror = new FieldMirror(this.host, field, this.bar);
      this.mirrors.set(field, mirror);
    } else mirror.read();
    return mirror;
  }

  // ---- When the page changes under the search ----

  private readonly typed = (e: Event): void => {
    if (!this.bar.contains(e.target as Node)) this.soon();
  };

  private readonly moved = (): void => {
    if (this.mirrors.size === 0 || this.frame !== null) return;
    this.frame = this.host.requestAnimationFrame(() => {
      this.frame = null;
      for (const mirror of this.mirrors.values()) mirror.place();
    });
  };

  /** Searches again shortly: a page that goes on changing is searched at intervals, not at each change. */
  private soon(): void {
    this.waiting ??= this.host.setTimeout(() => {
      this.waiting = null;
      if (!this.scope.isConnected || scopeOf(this.host.document) !== this.scope) return this.gone();
      if (evenedQuery(this.query) === "") return;
      openFoldsForSearch();
      this.openDetails();
      const old = this.matches[this.at];
      this.read();
      const same = old === undefined ? -1 : this.matches.findIndex((m) => m.from.node === old.from.node && m.start === old.start);
      // The match has left the page: the one that took its place in the count. Nothing is scrolled, since the user pressed nothing.
      this.at = same >= 0 ? same : Math.min(Math.max(this.at, 0), this.matches.length - 1);
      this.paint();
      this.moved();
    }, SETTLE_MS);
  }

  // ---- Where the matches are ----

  private rangeOf(match: Match): Range {
    const range = this.host.document.createRange();
    range.setStart(match.from.node, match.start);
    range.setEnd(match.to.node, match.end);
    return range;
  }

  /**
   * What the user is reading: the first text in view in the largest box they have scrolled, passing over what stays in place as the
   * box scrolls (a table's head, a note's outline). Null when nothing is scrolled.
   */
  private inView(): { box: HTMLElement; el: Element } | null {
    let box: HTMLElement | null = null;
    for (const el of [this.scope, ...this.scope.querySelectorAll<HTMLElement>("*")]) {
      if (el.scrollTop > 0 && !el.matches(LEFT_OUT) && (box === null || el.clientWidth * el.clientHeight > box.clientWidth * box.clientHeight)) box = el;
    }
    if (box === null) return null;
    const { document: doc } = this.host;
    const area = areaOf(box);
    for (let y = area.top + 8; y < Math.min(area.bottom, this.host.innerHeight); y += 12) {
      for (let x = area.left + 12; x < area.right; x += Math.max((area.right - area.left) / 16, 24)) {
        const el = doc.elementFromPoint(x, y);
        if (el !== null && box.contains(el) && el !== box && [...el.childNodes].some((n) => n.nodeType === 3 && (n as Text).data.trim() !== "") && !this.staysIn(el, box)) return { box, el };
      }
    }
    return null;
  }

  /** Whether an element, or something it is in, keeps its place while `box` scrolls. */
  private staysIn(el: Element, box: Element): boolean {
    for (let p: Element | null = el; p !== null && p !== box; p = p.parentElement) {
      if (/sticky|fixed/.test(this.host.getComputedStyle(p).position)) return true;
    }
    return false;
  }

  /** The first match at or after the one the user went to, or from what they were reading when the search began; else the page's first. */
  private nextFrom(from: Match | null): number {
    if (this.matches.length === 0) return -1;
    const node = from !== null && from.from.node.isConnected ? from.from.node : (this.begin?.el ?? null);
    if (node === null || !node.isConnected) return 0;
    const next = this.matches.findIndex((m) => {
      if (m.from.node === node) return from === null || m.start >= from.start;
      return (node.compareDocumentPosition(m.from.mirror?.field ?? m.from.node) & 4) !== 0; // Node.DOCUMENT_POSITION_FOLLOWING
    });
    return Math.max(next, 0);
  }

  private scrollersOf(el: Element): HTMLElement[] {
    const found: HTMLElement[] = [];
    for (let p = el.parentElement; p !== null; p = p.parentElement) {
      const style = this.host.getComputedStyle(p);
      const down = /auto|scroll/.test(style.overflowY) && p.scrollHeight > p.clientHeight;
      const across = /auto|scroll/.test(style.overflowX) && p.scrollWidth > p.clientWidth;
      if (down || across) found.push(p);
    }
    return found;
  }

  /** Brings the match the user is at into view: in its own box first, then in each box around it. One that is in view stays where it is. */
  private show(): void {
    const match = this.matches[this.at];
    if (match === undefined) return;
    const range = this.rangeOf(match);
    const { mirror } = match.from;
    const el = mirror?.field ?? match.from.node.parentElement;
    if (el === null) return;
    const bar = this.bar.getBoundingClientRect();
    for (const box of [...(mirror === null ? [] : [mirror.field]), ...this.scrollersOf(el)]) {
      const area = areaOf(box);
      const at = range.getBoundingClientRect();
      const style = this.host.getComputedStyle(box);
      const height = area.bottom - area.top;
      // A head that stays at the box's top, the bar over the page and a row of buttons at its foot may cover its edges.
      const edge = Math.min(mirror?.field === box ? 0 : 56, height / 4);
      const least = Math.max(area.top + edge + (Number.parseFloat(style.scrollPaddingTop) || 0), bar.right > area.left && bar.left < area.right && bar.top < area.bottom ? Math.min(bar.bottom + 8, area.top + height / 2) : 0);
      const most = area.bottom - edge / 2 - (Number.parseFloat(style.scrollPaddingBottom) || 0);
      if (at.top < least || at.bottom > most) box.scrollTop += at.top - Math.max(least, area.top + height / 3);
      if (at.left < area.left + 8 || at.right > area.right - 8) box.scrollLeft += at.left - area.left - (area.right - area.left) / 3;
      mirror?.place();
    }
  }

  /** Draws the marks, and tells the bar the count. */
  private paint(): void {
    const { highlights } = this.host.CSS;
    const each = new this.host.Highlight();
    const current = new this.host.Highlight();
    current.priority = 1;
    this.matches.forEach((m, i) => {
      // A match in a field stands in the field's copy; a fixed range costs the page nothing as it changes.
      const place = new this.host.StaticRange({ startContainer: m.from.node, startOffset: m.start, endContainer: m.to.node, endOffset: m.end });
      (i === this.at ? current : each).add(place);
    });
    highlights.set(EACH, each);
    highlights.set(CURRENT, current);
    this.tell({ count: this.matches.length, at: this.at + 1 });
  }
}
