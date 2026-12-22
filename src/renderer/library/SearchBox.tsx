// Search at the top of the Library (M45): results appear at each keystroke, from the
// notes' own words, with no model call. Every match comes back; the Filters button beside
// the box chooses which of them are shown (written notes only, at first).
// Choosing a result shows where its note sits, in the courses and in the graph; choosing it again opens the note. Each result
// also has two small buttons that open the note at once, across the page or in a window of its own.
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { DEFAULT_SEARCH_SHOWS, SNIPPET_CLOSE, SNIPPET_OPEN, filterHits, type SearchHit, type SearchShows } from "../../shared/notes.ts";
import { useLasting } from "../lasting.ts";
import { NoteButtons } from "./Outline.tsx";
import { snippetWords } from "./snippet-words.ts";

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

/** A snippet as text with the matched words marked, and a formula in it as plain characters. */
function Snippet({ text }: { text: string }) {
  const parts = snippetWords(text).split(SNIPPET_OPEN).flatMap((piece, i) => {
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

/** The other matches are a separate count, even when the current filter shows none. */
function hiddenText(hidden: number, shows: SearchShows): string {
  return `${hidden} ${hidden === 1 ? "match" : "matches"} in ${shows === "written" ? "unwritten" : "written"} notes.`;
}

const EMPTY = { both: "No notes match.", written: "No written notes match.", notWritten: "No unwritten notes match." };

export function SearchBox({ onShow, onOpenNote, onOpenWindow, placeOf }: Props) {
  const [query, setQuery] = useLasting("library/search", "");
  const [result, setResult] = useState<{ query: string; hits: SearchHit[] | null } | null>(null);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [shows, setShows] = useLasting<SearchShows>("library/search-filter", DEFAULT_SEARCH_SHOWS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** The result whose place is on show: choosing it again opens its note. */
  const [shownId, setShownId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const movingByKey = useRef(false);
  const listId = useId();

  useEffect(() => {
    if (query.trim() === "") {
      setResult(null);
      return;
    }
    let current = true;
    void window.otto.searchNotes(query).then(
      (hits) => {
        if (current) setResult({ query, hits });
      },
      () => {
        if (current) setResult({ query, hits: null });
      },
    );
    return () => {
      current = false;
    };
  }, [query, retry]);

  // While a new word is being looked up, Enter must never act on the previous word's results.
  const hits = result?.query === query ? result.hits : undefined;
  const { shown, hidden } = filterHits(hits ?? [], shows);

  function changeQuery(value: string): void {
    setQuery(value);
    setActive(0);
    setShownId(null);
  }

  /** Closes the list and empties the box: a note was opened. */
  function done(): void {
    setOpen(false);
    changeQuery("");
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
    setOpen(true);
    input.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent): void {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (shown.length === 0) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      movingByKey.current = true;
      setActive((index) => Math.max(0, Math.min(index + step, shown.length - 1)));
    } else if (e.key === "Enter") {
      const hit = shown[active];
      if (hit !== undefined) choose(hit);
    }
  }

  const changed = shows !== DEFAULT_SEARCH_SHOWS;
  const showPanel = open && !filtersOpen && query.trim() !== "";
  // Follow the final selection after a burst of keystrokes. Hovering must not pull a row under the pointer.
  useLayoutEffect(() => {
    if (showPanel && movingByKey.current) results.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, showPanel]);
  return (
    <div
      className="search"
      role="search"
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setFiltersOpen(false);
        setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        if (filtersOpen) {
          setFiltersOpen(false);
          filterButton.current?.focus();
        } else if (query !== "") {
          changeQuery("");
          input.current?.focus();
        } else input.current?.blur();
      }}
    >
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
          aria-controls={showPanel ? listId : undefined}
          aria-activedescendant={showPanel && shown[active] ? `${listId}-${active}` : undefined}
          onChange={(e) => changeQuery(e.target.value)}
          onFocus={() => {
            setOpen(true);
            setFiltersOpen(false);
          }}
          onKeyDown={onKeyDown}
        />
        <div className="search-filters">
          <button
            type="button"
            ref={filterButton}
            className="quiet search-filter-button"
            aria-expanded={filtersOpen}
            aria-controls="search-filter-panel"
            data-changed={changed}
            onClick={() => {
              setOpen(true);
              setFiltersOpen((o) => !o);
            }}
          >
            Filters
            <span className="search-filter-dot" data-shown={changed} {...(changed ? { "aria-label": "(changed)" } : { "aria-hidden": true })} />
          </button>
          {filtersOpen && (
            <div
              id="search-filter-panel"
              className="search-filter-panel"
              onKeyDown={(e) => {
                if (e.key === "Enter") pick(shows);
                // Moving between radio buttons must keep the group open until the choice is confirmed.
                if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
                e.preventDefault();
                const step = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 1;
                const next = (SHOWS.findIndex((s) => s.value === shows) + step + SHOWS.length) % SHOWS.length;
                const choice = SHOWS[next];
                if (choice) {
                  setShows(choice.value);
                  setActive(0);
                  e.currentTarget.querySelectorAll("input")[next]?.focus();
                }
              }}
            >
              <fieldset>
                <legend>Show</legend>
                {SHOWS.map((s) => (
                  <label key={s.value} className="search-filter-choice">
                    <input
                      type="radio"
                      name="search-shows"
                      value={s.value}
                      checked={shows === s.value}
                      readOnly
                      onClick={() => pick(s.value)}
                    />
                    {s.label}
                  </label>
                ))}
              </fieldset>
            </div>
          )}
        </div>
      </div>
      {showPanel && (
        // Each new search or filter starts with its first match in view.
        <ul key={`${query}/${shows}`} ref={results} id={listId} className="search-results" role="listbox" aria-label="Search results">
          {shown.length === 0 && (
            <li className="search-empty" role="status">
              {hits === undefined ? "Searching…" : hits === null ? (
                <>
                  Could not search your notes.{" "}
                  <button type="button" className="quiet small" onClick={() => {
                    input.current?.focus();
                    setResult(null);
                    setRetry((n) => n + 1);
                  }}>Try again</button>
                </>
              ) : EMPTY[shows]}
            </li>
          )}
          {shows === "notWritten" && shown.length > 1 && <li className="search-group">Not written yet ({shown.length})</li>}
          {shown.map((hit, i) => {
            const place = placeOf(hit.id);
            return (
              <li
                key={hit.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className="search-hit-row"
                data-note={hit.id}
                data-active={i === active}
                data-shown={hit.id === shownId}
                onMouseMove={() => {
                  movingByKey.current = false;
                  setActive(i);
                }}
                onFocus={() => setActive(i)}
              >
                <button
                  type="button"
                  className="search-hit"
                  tabIndex={-1}
                  title={hit.id === shownId ? "Open the note" : undefined}
                  // Choosing before the input loses focus, so the click is not swallowed.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(hit)}
                >
                  <span className="hit-title">
                    {hit.title}
                    {hit.notWritten && (shows === "both" || shown.length === 1) && <span className="tag">Not written yet</span>}
                  </span>
                  <span className="hit-meta">{hit.matchedName !== undefined && `Also called ${hit.matchedName} · `}{place === "" ? hit.subject : place}</span>
                  {hit.snippet !== "" && (
                    <span className="hit-snippet">
                      <Snippet text={hit.snippet} />
                    </span>
                  )}
                </button>
                <span className="search-hit-buttons">
                  <NoteButtons
                    title={hit.title}
                    tabIndex={active === i ? 0 : -1}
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
                {shown.length === 0 ? "Show matches" : "Show all matches"}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
