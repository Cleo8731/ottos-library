// Search at the top of the Library (M45): results appear at each keystroke, from the
// notes' own words, with no model call. Every match comes back; the Filters button beside
// the box chooses which of them are shown (written notes only, at first).
// Choosing a result shows where its note sits, in the courses and in the graph; choosing it again opens the note. Each result
// also has two small buttons that open the note at once, across the page or in a window of its own.
import { Fragment, useEffect, useRef, useState } from "react";
import { DEFAULT_SEARCH_SHOWS, SNIPPET_CLOSE, SNIPPET_OPEN, filterHits, type SearchHit, type SearchShows } from "../../shared/notes.ts";
import { NoteButtons } from "./Outline.tsx";

interface Props {
  /** Shows where a note sits, on both sides of the Library. Absent while a note or a course's page fills the Library: choosing a result then opens its note at once. */
  onShow?: ((id: string) => void) | undefined;
  onOpenNote: (id: string) => void;
  onOpenWindow: (id: string) => void;
  /** Where a note sits, such as "Coding · Graphs"; empty for a note no course holds. */
  placeOf: (id: string) => string;
}

/** The choices of the written / not written filter, in the order they are listed. */
const SHOWS: readonly { value: SearchShows; label: string }[] = [
  { value: "written", label: "Written notes" },
  { value: "notWritten", label: "Not written yet" },
  { value: "both", label: "Both" },
];

/** A snippet as text with the matched words marked. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(SNIPPET_OPEN).flatMap((piece, i) => {
    if (i === 0) return [{ text: piece, match: false }];
    const [match = "", rest = ""] = piece.split(SNIPPET_CLOSE);
    return [{ text: match, match: true }, { text: rest, match: false }];
  });
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>{p.match ? <mark>{p.text}</mark> : p.text}</Fragment>
      ))}
    </>
  );
}

/** The line that says the filter hid some matches, for example "3 concepts not written yet also match." */
function hiddenText(hidden: number, shows: SearchShows): string {
  if (shows === "written") return `${hidden} ${hidden === 1 ? "concept" : "concepts"} not written yet also ${hidden === 1 ? "matches" : "match"}.`;
  return `${hidden} written ${hidden === 1 ? "note" : "notes"} also ${hidden === 1 ? "matches" : "match"}.`;
}

export function SearchBox({ onShow, onOpenNote, onOpenWindow, placeOf }: Props) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [shows, setShows] = useState<SearchShows>(DEFAULT_SEARCH_SHOWS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** The result whose place is on show: choosing it again opens its note. */
  const [shownId, setShownId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const filters = useRef<HTMLDivElement>(null);
  /** Answers can come back out of order; only the newest question's answer is shown. */
  const latest = useRef(0);

  useEffect(() => {
    const ask = ++latest.current;
    if (query.trim() === "") {
      setHits([]);
      return;
    }
    void window.otto.searchNotes(query).then((found) => {
      if (ask !== latest.current) return;
      setHits(found);
      setActive(0);
      setShownId(null);
    });
  }, [query]);

  // The filter panel closes on a click anywhere outside it, as a menu does.
  useEffect(() => {
    if (!filtersOpen) return;
    const onDown = (e: MouseEvent): void => {
      if (!filters.current?.contains(e.target as Node)) setFiltersOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [filtersOpen]);

  const { shown, hidden } = filterHits(hits, shows);

  /** Closes the list and empties the box: a note was opened. */
  function done(): void {
    setOpen(false);
    setQuery("");
    input.current?.blur();
  }

  function choose(hit: SearchHit): void {
    if (onShow !== undefined && shownId !== hit.id) {
      setShownId(hit.id);
      onShow(hit.id);
      return;
    }
    done();
    onOpenNote(hit.id);
  }

  /** A new filter applies at once: the panel closes and the results show again under the box. */
  function pick(value: SearchShows): void {
    setShows(value);
    setActive(0);
    setFiltersOpen(false);
    input.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent): void {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      const hit = shown[active];
      if (hit !== undefined) choose(hit);
    } else if (e.key === "Escape") {
      if (query === "") input.current?.blur();
      setQuery("");
    }
  }

  const changed = shows !== DEFAULT_SEARCH_SHOWS;
  const showPanel = open && query.trim() !== "";
  return (
    <div className="search" role="search">
      <div className="search-row">
        <input
          ref={input}
          type="search"
          className="search-input"
          placeholder="Search your notes"
          aria-label="Search your notes"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        <div className="search-filters" ref={filters}>
          <button
            type="button"
            className="quiet search-filter-button"
            aria-expanded={filtersOpen}
            aria-controls="search-filter-panel"
            data-changed={changed}
            onClick={() => setFiltersOpen((o) => !o)}
          >
            Filters
            <span className="search-filter-dot" data-shown={changed} {...(changed ? { "aria-label": "(changed)" } : { "aria-hidden": true })} />
          </button>
          {filtersOpen && (
            <div
              id="search-filter-panel"
              className="search-filter-panel"
              onKeyDown={(e) => {
                if (e.key === "Escape") setFiltersOpen(false);
              }}
            >
              <fieldset>
                <legend>Show</legend>
                {SHOWS.map((s) => (
                  <label key={s.value} className="search-filter-choice">
                    <input type="radio" name="search-shows" value={s.value} checked={shows === s.value} onChange={() => pick(s.value)} />
                    {s.label}
                  </label>
                ))}
              </fieldset>
            </div>
          )}
        </div>
      </div>
      {showPanel && (
        // A new filter starts the list again from its top.
        <ul key={shows} className="search-results" role="listbox">
          {shown.length === 0 && <li className="search-empty">{shows === "notWritten" ? "No concepts not written yet match." : shows === "written" ? "No written notes match." : "No notes match."}</li>}
          {shown.map((hit, i) => {
            const place = placeOf(hit.id);
            return (
              <li key={hit.id} role="option" aria-selected={i === active} className="search-hit-row" data-note={hit.id} data-active={i === active} data-shown={hit.id === shownId} onMouseEnter={() => setActive(i)}>
                <button
                  type="button"
                  className="search-hit"
                  title={hit.id === shownId ? "Open the note" : undefined}
                  // Choosing before the input loses focus, so the click is not swallowed.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(hit)}
                >
                  <span className="hit-title">
                    {hit.title}
                    {hit.notWritten === true && <span className="tag">Not written yet</span>}
                  </span>
                  <span className="hit-meta">{hit.matchedName !== undefined && `${hit.matchedName} · `}{place === "" ? hit.subject : place}</span>
                  {hit.snippet !== "" && (
                    <span className="hit-snippet">
                      <Snippet text={hit.snippet} />
                    </span>
                  )}
                </button>
                <span className="search-hit-buttons">
                  <NoteButtons
                    title={hit.title}
                    onOpen={() => {
                      done();
                      onOpenNote(hit.id);
                    }}
                    onWindow={() => {
                      done();
                      onOpenWindow(hit.id);
                    }}
                  />
                </span>
              </li>
            );
          })}
          {hidden > 0 && (
            <li className="search-hidden">
              {hiddenText(hidden, shows)}{" "}
              <button type="button" className="link-button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick("both")}>
                Show them too
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
