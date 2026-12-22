// The probing conversation (RD-37): the Teacher and the user take turns, one turn at a time. A turn is a short explanation and
// then one thing to answer: a choice (its wrong options each match one wrong idea, which the user is never told, and its last
// row is "Other…", a text box where the user answers in their own words instead), a written answer where options would give the
// answer away, or "Go on". Under each question one row of actions: "Teach me now" at the left, which ends the conversation; "I don't know"
// and then Send at the right. An optional box takes the user's thinking. The keys 1 to 9, 0 and Enter work here (M5; Ctrl+Enter
// from a text box), and a new turn takes the focus. The explanation of the turn being written shows as it arrives; its
// [1] marks become pop-ups once the turn is finished. The answers are evidence for the Teacher, never grades, so nothing here
// says which option was right.
//
// The page is laid out the same wherever a conversation is held (Review's "Talking it through", Practice's "Find what went wrong" and
// "Teach me"): the task's head (TaskHead.tsx) with the model menu for the Teacher's turns, then the turns. Only the Teacher's own words
// are reading text; the user's words and everything else are interface text.
import { useEffect, useMemo, useRef, type ReactElement, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import type { Mode } from "../../shared/api.ts";
import type { ConversationView, ProbeReply, ProbeTurnView, TickedConcept } from "../../shared/probe.ts";
import { moveFocusInto, MOST_NUMBERED, shortcutOf, useAnswerKeys } from "../answer-keys.ts";
import { useMicrophone } from "../dictation/useMicrophone.tsx";
import { KeyChip } from "../KeyChip.tsx";
import { useLasting } from "../lasting.ts";
import { ModelMenu } from "../ModelMenu.tsx";
import { TaskHead } from "../TaskHead.tsx";
import { usePressed, WorkButton } from "../WorkButton.tsx";
import { CiteMarks } from "../learn/Cites.tsx";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { choiceReply, emptyDraft, OTHER, pickOption, selectOther, typeOther, type ChoiceDraft } from "./answer-draft.ts";
import { explanationOf, namesInShort } from "./probe-text.ts";

/** The Teacher's explanation of a finished turn, with its citation marks as pop-ups. */
function Explanation({ turn }: { turn: ProbeTurnView }): ReactElement | null {
  const { text, cites } = useMemo(() => explanationOf(turn), [turn]);
  if (text.trim() === "") return null;
  return <LessonMarkdown text={text} mark={(n) => <CiteMarks cites={cites.get(n) ?? []} />} />;
}

/** What the user answered, in words. */
function replyWords(turn: ProbeTurnView): string | null {
  const r = turn.reply;
  if (r === null || r.kind === "go_on") return null;
  if (r.kind === "idk") return "I don't know";
  if (r.kind === "written" || r.kind === "other") return r.text;
  const q = turn.question;
  return q?.type === "choice" ? (q.options.find((o) => o.id === r.optionId)?.text ?? "") : "";
}

/** A turn already answered, as the transcript keeps it. */
function PastTurn({ turn }: { turn: ProbeTurnView }): ReactElement {
  const words = replyWords(turn);
  return (
    <li className="turn past">
      <div className="turn-teacher reading">
        <p className="role-label turn-who">Teacher</p>
        <Explanation turn={turn} />
        {turn.question !== null && (
          <div className="turn-asked">
            <LessonMarkdown text={turn.question.question} />
            {turn.question.type === "choice" && (
              <ul className="turn-options">
                {turn.question.options.map((o) => (
                  <li key={o.id} className={turn.reply?.kind === "choice" && turn.reply.optionId === o.id ? "picked" : ""}>
                    <LessonMarkdown text={o.text} inline />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      {(words !== null || turn.reply?.kind === "go_on") && (
        <div className="turn-user">
          <p className="role-label turn-who">You</p>
          {/* A picked option is the Teacher's Markdown (maths, code); typed words are the user's own and stay as typed. */}
          {turn.reply?.kind === "choice" ? (
            <div className="turn-said">
              <LessonMarkdown text={words ?? ""} />
            </div>
          ) : (
            <p className="turn-said">{words ?? "Go on"}</p>
          )}
          {turn.thinking !== "" && <p className="turn-thinking">Your thinking: {turn.thinking}</p>}
        </div>
      )}
    </li>
  );
}

interface FormProps {
  /** The app's name for this turn of this conversation: the half-made answer is kept under it (lasting.ts). */
  name: string;
  turn: ProbeTurnView;
  busy: boolean;
  onReply: (reply: ProbeReply, thinking: string) => void;
  onTeachMeNow: () => void;
}

/** The latest turn, waiting for the user's answer. */
function OpenTurn({ name, turn, busy, onReply, onTeachMeNow }: FormProps): ReactElement {
  // The answer the user is making is theirs until it is sent: leaving the page and coming back shows it as it was.
  const [draft, setDraft] = useLasting<ChoiceDraft>(`${name}/choice`, emptyDraft);
  const [written, setWritten] = useLasting(`${name}/written`, "");
  const [thinking, setThinking] = useLasting(`${name}/thinking`, "");
  // The microphone adds to the open box (M20.3, M20.4); the buttons wait while words are still on their way.
  const writtenBox = useRef<HTMLTextAreaElement>(null);
  const otherBox = useRef<HTMLInputElement>(null);
  const thinkingBox = useRef<HTMLTextAreaElement>(null);
  const writtenMic = useMicrophone(writtenBox, setWritten, { disabled: busy });
  const otherMic = useMicrophone(otherBox, (text) => setDraft(typeOther(text)), { disabled: busy });
  const thinkingMic = useMicrophone(thinkingBox, setThinking, { disabled: busy });
  const speaking = writtenMic.busy || otherMic.busy || thinkingMic.busy;
  const press = usePressed<"send" | "idk" | "teach">(name, busy);
  const q = turn.question;
  const reply: ProbeReply | null = q === null ? { kind: "go_on" } : q.type === "choice" ? choiceReply(draft) : written.trim() === "" ? null : { kind: "written", text: written.trim() };
  const send = (): void => {
    if (reply !== null && !busy && !speaking) {
      press.press("send");
      onReply(reply, thinking);
    }
  };
  /** "I don't know", from its button or from the 0 key: the button shows the work in place. */
  const sayIdk = (): void => {
    if (busy || speaking) return;
    press.press("idk");
    onReply({ kind: "idk" }, thinking);
  };
  const choices = q?.type === "choice" ? q.options : null;
  useAnswerKeys({
    // The options come first, then the Other row: its key picks it and puts the cursor in its box.
    option: (n) => {
      if (busy || choices === null) return;
      const option = choices[n - 1];
      if (option !== undefined) setDraft((d) => pickOption(d, option.id));
      else if (n === choices.length + 1) {
        setDraft((d) => selectOther(d));
        otherBox.current?.focus();
      }
    },
    ...(q === null ? {} : { idk: sayIdk }),
    main: send,
  });
  // Return to the answer being edited. A new turn starts on its first control.
  const turnBox = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const box = turnBox.current;
    if (!box) return;
    if (box.querySelector(".choice-other-row.chosen")) moveFocusInto(box, ".choice-other:enabled");
    else if (box.querySelector("input:checked")) moveFocusInto(box, "input:checked:enabled");
    else moveFocusInto(box, ".question-block input:enabled, .question-block textarea:enabled, .turn-actions .primary:enabled");
  }, []);
  // In a written answer Enter types a line, so only Ctrl+Enter sends.
  const sendKey = q !== null && q.type !== "choice" ? "Ctrl+Enter" : "Enter";
  return (
    <li ref={turnBox} className="turn open">
      <div className="turn-teacher reading">
        <p className="role-label turn-who">Teacher</p>
        <Explanation turn={turn} />
        {q !== null && (
          <section className="lesson-block question-block role-block role-question open" aria-label="Question">
            <p className="role-label">Question</p>
            <LessonMarkdown text={q.question} />
            {q.type === "choice" ? (
              <>
                <div className="choices" role="radiogroup">
                  {q.options.map((o, i) => (
                    <label key={o.id} className={`choice ${o.id === draft.selected ? "chosen" : ""}`}>
                      <input type="radio" name={`probe-${turn.number}`} checked={o.id === draft.selected} disabled={busy} aria-keyshortcuts={i < MOST_NUMBERED ? shortcutOf(String(i + 1)) : undefined} onChange={() => setDraft(pickOption(draft, o.id))} />
                      <span className="choice-text">
                        <LessonMarkdown text={o.text} inline />
                      </span>
                      {i < MOST_NUMBERED && <KeyChip keys={String(i + 1)} />}
                    </label>
                  ))}
                  {/* The last row: the user's own answer, typed in place. Typing selects the row; picking an option leaves the words here. */}
                  <label className={`choice choice-other-row ${draft.selected === OTHER ? "chosen" : ""}`}>
                    <input type="radio" name={`probe-${turn.number}`} checked={draft.selected === OTHER} disabled={busy} aria-label="Other: your own answer" aria-keyshortcuts={q.options.length < MOST_NUMBERED ? shortcutOf(String(q.options.length + 1)) : undefined} onChange={() => setDraft(selectOther(draft))} />
                    <span className="choice-text">
                      <input
                        ref={otherBox}
                        type="text"
                        className="choice-other"
                        aria-label="Your own answer"
                        placeholder="Other…"
                        value={draft.other}
                        disabled={busy}
                        onClick={() => draft.selected !== OTHER && setDraft(selectOther(draft))}
                        onChange={(e) => setDraft(typeOther(e.target.value))}
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          e.preventDefault();
                          send();
                        }}
                      />
                    </span>
                    {q.options.length < MOST_NUMBERED && <KeyChip keys={String(q.options.length + 1)} />}
                  </label>
                </div>
                <div role="group" aria-label="Dictate your own answer">{otherMic.control}</div>
              </>
            ) : (
              <>
                <textarea ref={writtenBox} className="turn-written" rows={4} aria-label="Your answer" placeholder="Your answer, in your own words" value={written} disabled={busy} onChange={(e) => setWritten(e.target.value)} />
                <div role="group" aria-label="Dictate your answer">{writtenMic.control}</div>
              </>
            )}
            <label className="turn-thinking-box">
              <span className="muted">Your thinking (optional): what made you answer this way?</span>
              <textarea ref={thinkingBox} rows={2} value={thinking} disabled={busy} onChange={(e) => setThinking(e.target.value)} />
            </label>
            <div role="group" aria-label="Dictate your thinking">{thinkingMic.control}</div>
          </section>
        )}
      </div>
      <div className="turn-actions action-row">
        <WorkButton
          className="lesson-button quiet teach-now row-start"
          working={press.working("teach")}
          workingLabel="Starting your re-teach…"
          tick={false}
          disabled={busy || speaking}
          onClick={() => {
            press.press("teach");
            onTeachMeNow();
          }}
        >
          Teach me now
        </WorkButton>
        {q !== null && (
          <WorkButton className="lesson-button quiet" working={press.working("idk")} workingLabel="Sending…" tick={false} disabled={busy || speaking} aria-keyshortcuts={shortcutOf("0")} onClick={sayIdk}>
            I don't know
            <KeyChip keys="0" />
          </WorkButton>
        )}
        <WorkButton className="lesson-button primary" working={press.working("send")} workingLabel={q === null ? "Going on…" : "Sending…"} tick={false} disabled={busy || speaking || reply === null} aria-keyshortcuts={shortcutOf(sendKey)} onClick={send}>
          {q === null ? "Go on" : "Send"}
          <KeyChip keys={sendKey} />
        </WorkButton>
      </div>
    </li>
  );
}

interface Props {
  /** The app's name for this conversation, such as "review/88": what the user has typed but not sent is kept under it. */
  name: string;
  /** The mode the conversation is held in. */
  mode: Mode;
  /** What the page's head calls the conversation: "Talking it through", or the name of the button that started it. */
  activity: string;
  /** What it is about, when that is one named thing (Practice's skill). Left out, the head names the concepts the user marked unclear. */
  title?: string | undefined;
  /** What follows the turns on this mode's page (Practice's way out). */
  footer?: ReactNode;
  conversation: ConversationView;
  busy: boolean;
  onReply: (turnNumber: number, reply: ProbeReply, thinking: string) => void;
  onContinue: () => void;
  onTeachMeNow: () => void;
  /** "Leave it for now", offered when a call has stopped the conversation. */
  onLeave: () => void;
}

/** The opening sentence when the user marked concepts unclear in Review: each one, with the line they wrote on its row. */
function MarkedUnclear({ ticked }: { ticked: readonly TickedConcept[] }): ReactElement {
  return (
    <>
      You marked {ticked.length === 1 ? "this" : "these"} as unclear:{" "}
      {ticked.map((t, i) => (
        <span key={t.noteId}>
          {i > 0 && ", "}
          <strong>{t.title}</strong>
          {t.note !== "" && <span> ({t.note})</span>}
        </span>
      ))}
      .
    </>
  );
}

export function ConversationScreen({ name, mode, activity, title, footer, conversation, busy, onReply, onContinue, onTeachMeNow, onLeave }: Props): ReactElement {
  const { turns, now } = conversation;
  const press = usePressed<"writing-teach" | "again" | "stopped-teach" | "continue" | "paused-teach">(`conversation/${name}`, busy);
  const last = turns.at(-1);
  const waiting = now.state === "reply" && last !== undefined && last.reply === null;
  const past = waiting ? turns.slice(0, -1) : turns;
  // A new turn can land below the panel. Returning to an existing turn keeps the reader's place.
  const thread = useRef<HTMLElement>(null);
  const step = `${now.state}/${last?.number}`;
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    thread.current?.querySelector(".turn.open, .turn.writing, .review-notice")?.scrollIntoView({ block: "nearest" });
  }, [step]);
  return (
    <div className="task-page conversation-page" data-design-rules>
      <TaskHead
        mode={mode}
        activity={activity}
        title={title ?? namesInShort(conversation.ticked.map((t) => t.title))}
        lead={conversation.intro ?? <MarkedUnclear ticked={conversation.ticked} />}
        tools={<ModelMenu job="probe" lead="Teacher:" note="A change applies from the Teacher's next turn. It is the same setting as Probing conversation in Settings." />}
      />
      <section ref={thread} className="conversation" aria-label="The conversation" data-evidence-column>
        <ol className="turns">
          {past.map((t) => (
            <PastTurn key={t.number} turn={t} />
          ))}
          {waiting && last !== undefined && <OpenTurn key={last.number} name={`conversation/${name}/turn-${last.number}`} turn={last} busy={busy} onReply={(reply, thinking) => onReply(last.number, reply, thinking)} onTeachMeNow={onTeachMeNow} />}
          {now.state === "writing" && (
            <li className="turn writing" aria-live="polite">
              <div className="turn-teacher reading">
                <p className="role-label turn-who">Teacher</p>
                {now.text.trim() !== "" && <LessonMarkdown text={now.text} />}
                <p className="learn-spinner writing-line">
                  <span className="spinner" aria-hidden="true" />
                  {now.text.trim() === "" ? "Thinking about what to say next" : "Still writing"}
                </p>
              </div>
              <div className="turn-actions button-row">
                <WorkButton
                  className="lesson-button quiet teach-now"
                  working={press.working("writing-teach")}
                  workingLabel="Starting your re-teach…"
                  tick={false}
                  disabled={busy}
                  onClick={() => {
                    press.press("writing-teach");
                    onTeachMeNow();
                  }}
                >
                  Teach me now
                </WorkButton>
              </div>
            </li>
          )}
        </ol>
        {now.state === "stopped" && (
          <div className="review-notice" role="alert">
            <p><TriangleAlert size={15} className="banner-mark" aria-hidden="true" /> {now.notice}</p>
            <span className="review-actions button-row">
              <WorkButton
                className="lesson-button"
                working={press.working("again")}
                workingLabel="Asking the Teacher…"
                tick={false}
                disabled={busy}
                onClick={() => {
                  press.press("again");
                  onContinue();
                }}
              >
                Try again
              </WorkButton>
              <WorkButton
                className="lesson-button quiet teach-now"
                working={press.working("stopped-teach")}
                workingLabel="Starting your re-teach…"
                tick={false}
                disabled={busy}
                onClick={() => {
                  press.press("stopped-teach");
                  onTeachMeNow();
                }}
              >
                Teach me now
              </WorkButton>
              <button type="button" className="lesson-button quiet" disabled={busy} onClick={onLeave}>
                Leave it for now
              </button>
            </span>
            <p className="notice-aside">{conversation.leaveNote ?? "If you leave it, the conversation ends here, and the answers you marked unclear come back at your next review."}</p>
          </div>
        )}
        {now.state === "paused" && (
          <div className="review-note conversation-saved">
            <h2 className="label">Your conversation is saved</h2>
            <p className="review-actions button-row">
              <WorkButton
                className="primary"
                working={press.working("continue")}
                workingLabel="Asking the Teacher…"
                tick={false}
                disabled={busy}
                onClick={() => {
                  press.press("continue");
                  onContinue();
                }}
              >
                Continue the conversation
              </WorkButton>
              <WorkButton
                className="quiet"
                working={press.working("paused-teach")}
                workingLabel="Starting your re-teach…"
                tick={false}
                disabled={busy}
                onClick={() => {
                  press.press("paused-teach");
                  onTeachMeNow();
                }}
              >
                Teach me now
              </WorkButton>
            </p>
          </div>
        )}
      </section>
      {/* The stop notice already offers the same way out as the Practice footer. */}
      {now.state !== "stopped" && footer}
    </div>
  );
}
