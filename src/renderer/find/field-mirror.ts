// The words the user typed into a field are not part of the page's text, so nothing can be marked in them. A mirror is a copy of the
// words laid exactly over the field, clear and out of the pointer's way: the find bar marks its matches in the copy, which shows them
// in the field. It follows the field as the page or the field scrolls.
import type { Host } from "../host-window.ts";

export type Field = HTMLTextAreaElement | HTMLInputElement;

/** The fields whose words can be read on the page: text areas, and lines of text. Never a password, a key, a number or a date. */
export const FIELDS = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"]';

/** What decides where each letter of a field stands. */
const LAID_BY = [
  "direction",
  "font-family",
  "font-feature-settings",
  "font-kerning",
  "font-optical-sizing",
  "font-size",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-variation-settings",
  "font-weight",
  "letter-spacing",
  "overflow-wrap",
  "padding-bottom",
  "padding-left",
  "padding-right",
  "padding-top",
  "tab-size",
  "text-align",
  "text-indent",
  "text-transform",
  "word-break",
  "word-spacing",
] as const;

export class FieldMirror {
  readonly field: Field;
  /** The copy's one text. */
  readonly words: Text;
  private readonly host: Host;
  private readonly box: HTMLDivElement;
  private readonly page: HTMLDivElement;

  constructor(host: Host, field: Field, layer: HTMLElement) {
    this.host = host;
    this.field = field;
    this.box = host.document.createElement("div");
    this.box.className = "find-mirror";
    this.box.setAttribute("aria-hidden", "true");
    this.page = host.document.createElement("div");
    this.words = host.document.createTextNode(field.value);
    this.page.append(this.words);
    this.box.append(this.page);
    layer.append(this.box);
    this.place();
  }

  /** Takes the field's words as they are now. */
  read(): void {
    if (this.words.data !== this.field.value) this.words.data = this.field.value;
  }

  /** Lays the copy over the field again, cut off where the field itself is. */
  place(): void {
    const { field, host } = this;
    const from = host.getComputedStyle(field);
    for (const name of LAID_BY) this.page.style.setProperty(name, from.getPropertyValue(name));
    const line = field.tagName === "INPUT";
    this.page.style.whiteSpace = line ? "pre" : from.whiteSpace;
    // A line of text stands in the middle of its field.
    this.page.style.lineHeight = line ? `${field.clientHeight - Number.parseFloat(from.paddingTop) - Number.parseFloat(from.paddingBottom)}px` : from.lineHeight;
    const rect = field.getBoundingClientRect();
    const left = rect.left + field.clientLeft;
    const top = rect.top + field.clientTop;
    const right = left + field.clientWidth;
    const bottom = top + field.clientHeight;
    const seen = { left, top, right, bottom };
    for (let p = field.parentElement; p !== null; p = p.parentElement) {
      if (host.getComputedStyle(p).overflow === "visible") continue;
      const area = p.getBoundingClientRect();
      seen.left = Math.max(seen.left, area.left);
      seen.top = Math.max(seen.top, area.top);
      seen.right = Math.min(seen.right, area.right);
      seen.bottom = Math.min(seen.bottom, area.bottom);
    }
    Object.assign(this.box.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${field.clientWidth}px`,
      height: `${field.clientHeight}px`,
      clipPath: `inset(${seen.top - top}px ${right - seen.right}px ${bottom - seen.bottom}px ${seen.left - left}px)`,
    });
    this.page.style.transform = `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`;
  }

  remove(): void {
    this.box.remove();
  }
}
