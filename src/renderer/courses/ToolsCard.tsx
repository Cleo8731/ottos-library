// A course's checking tools (RD-61, RD-64): the card where the user says yes to the languages and tools the finder picked, sees them
// downloaded in a terminal box (what Docker prints, line under line), and answers a writer's request for a library. Everything here is shown only for a course that has had its yes. Nothing
// is downloaded until the user presses Download or Add.
// The card says what the tools are for in plain words: a ready language is one line, and the container's name and size are in
// Settings > Checking code. "Find tools again" is offered only when it has something to do: the course has no tools (none were looked
// for, the user said not now, or a container is gone). After a search that failed, the button is Try again.
import { useContext } from "react";
import type { DockerStatus } from "../../shared/checking.ts";
import { sizeText, type LibraryRequestView, type PickedLanguageView, type SubjectToolsView, type ToolContainerView } from "../../shared/finder.ts";
import { pointAt } from "../banner-target.ts";
import { FloatTip } from "../HoverNote.tsx";
import { openView } from "../nav.ts";
import { Terminal } from "../Terminal.tsx";
import { useStart } from "../started.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { CourseFromSettings } from "./course-links.ts";
import { FailedBox } from "./FailedBox.tsx";

interface Props {
  tools: SubjectToolsView;
  /** Whether Docker Desktop is there and running; null when the window was not told. */
  docker: DockerStatus | null;
  /** The code box found that a checking container it needs is not there, whatever the card was told: the finder is offered. */
  missing?: boolean;
  /** The card is the whole of the course's page, whose title names it. Elsewhere the card has its own heading. */
  page?: boolean;
}

/** The plain sentence for a Docker that is not ready; null when it is running. A stopped Docker is started by the app when the user goes on. */
export function dockerSentence(docker: DockerStatus | null): string | null {
  if (docker === "missing") return "Docker Desktop is not installed on this computer, so the tools cannot be downloaded yet. Settings > Checking code can install it.";
  if (docker === "stopped") return "Docker Desktop is not running. The app starts it first, which can take a minute.";
  return null;
}

/** Whether the card's buttons can go on: Docker is running, or installed and started by the app when they are pressed. */
const canGoOn = (docker: DockerStatus | null): boolean => docker === "running" || docker === "stopped";

/**
 * Why a download cannot start, or waits, with the way to Settings > Checking code when that is where the user mends it. In a settings
 * window the sentence stands alone: a button would close the window with changes in it that wait for Apply.
 */
function DockerNotice({ docker }: { docker: DockerStatus | null }) {
  const inWindow = useContext(CourseFromSettings) !== null;
  const sentence = dockerSentence(docker);
  if (sentence === null) return null;
  return (
    <div className="tools-docker" role="status">
      <p className={docker === "missing" ? "problem" : "muted"}>{sentence}</p>
      {docker === "missing" && !inWindow && (
        <button
          type="button"
          className="quiet small"
          onClick={() => {
            pointAt("settings", "checking");
            openView("settings", "target");
          }}
        >
          Open
        </button>
      )}
    </div>
  );
}

/** A button that sends the tool finder out, with its failure under it. */
function FindButton({ subject, className, children }: { subject: string; className: string; children: string }) {
  const work = useStart(`find-tools/${subject}`);
  const find = (): void => void work.start("tools", () => window.otto.findTools(subject));
  return (
    <>
      <WorkButton className={className} working={work.working} workingLabel="Looking for tools…" failed={work.error !== null} doneLabel="Started" onClick={find}>
        {children}
      </WorkButton>
      {work.error !== null && <WorkError onRetry={find}>{work.error}</WorkError>}
    </>
  );
}

/** What the card shows about the tools for one course. */
export function ToolsCard({ tools, docker, missing = false, page = false }: Props) {
  const confirm = useWork(`confirm-libraries/${tools.subject}`);
  const waiting = tools.requests.filter((r) => !r.adding);
  const hasPick = tools.stage === "pick" && tools.pick !== null;
  const replaced = tools.stage === "pick" || tools.stage === "finding" || tools.stage === "downloading";
  // The finder has something to do when the course has no tools: the user said not now, or none are here though the card is past its yes.
  const noTools = tools.stage === "declined" || ((tools.stage === "idle" || tools.stage === "ready") && tools.containers.length === 0);
  const findAgain = (missing || noTools) && tools.stage !== "offer" && tools.stage !== "finding" && tools.stage !== "downloading" && tools.stage !== "failed" && tools.stage !== "pick";
  return (
    <div className={`tools tools-${tools.stage}`}>
      {!page && <h4>Checking code answers</h4>}
      {tools.containers.length > 0 && (
        <p className="tools-what">
          When a problem in this course asks for code, the app checks your answer by running it in a sealed container, a box on this computer that has no internet and cannot see your files.
        </p>
      )}
      {tools.stage === "offer" && <Offer subject={tools.subject} />}
      {tools.stage === "finding" && (
        <p className="working learn-spinner" role="status">
          <span className="spinner" aria-hidden="true" />
          The app is looking for the tools to check code answers. Nothing downloads until you confirm.
        </p>
      )}
      {tools.stage === "failed" && (
        <FailedBox target="tools" title="Checking tools could not be found" reason={tools.note}>
          <FindButton subject={tools.subject} className="quiet">
            Try again
          </FindButton>
        </FailedBox>
      )}
      {hasPick && <YesCard tools={tools} docker={docker} />}
      {tools.stage === "nothing" && <p>{tools.note ?? "Running code would not check anything in this course."} Nothing is downloaded.</p>}
      {tools.stage === "declined" && <p className="muted">No tools downloaded.</p>}
      {tools.containers.map((c) => (
        <Container key={c.language} container={c} replaced={replaced} />
      ))}
      {waiting.length > 1 && (
        <section className="banner" data-destination="libraries">
          <p className="banner-question">Please confirm {waiting.length} libraries</p>
          <div className="banner-actions">
            <WorkButton className="quiet" working={confirm.working} workingLabel="Starting…" tick={false}
              disabled={!canGoOn(docker) || waiting.length !== tools.requests.length}
              onClick={() => void confirm.run(() => window.otto.confirmLibraries(tools.subject, waiting.map((r) => r.id)))}>
              Confirm all
            </WorkButton>
          </div>
        </section>
      )}
      {confirm.error !== null && <WorkError>{confirm.error}</WorkError>}
      {waiting.length > 0 && !hasPick && <DockerNotice docker={docker} />}
      {tools.requests.map((r) => (
        <Request key={r.id} request={r} docker={docker} confirming={confirm.working} />
      ))}
      {findAgain && (
        <p className="tools-again">
          <FindButton subject={tools.subject} className="quiet small">
            Find tools again
          </FindButton>
        </p>
      )}
      {/* Last in the card, so that on the course's page of its own it can reach down to the page's bottom edge (library.css). */}
      {tools.log !== null && <Terminal lines={tools.log} running={tools.stage === "downloading" || tools.requests.some((r) => r.adding)} label="What the download printed" />}
    </div>
  );
}

/** The one-time offer to a course approved before the finder existed. */
function Offer({ subject }: { subject: string }) {
  return (
    <div className="tools-offer-body" data-destination="tools">
      <p>Some answers in this course can be checked by running code in a sealed box on your computer. The app can look for the free tools that would help. It searches the web and downloads nothing until you confirm.</p>
      <div className="button-row">
        <FindButton subject={subject} className="quiet">
          Find checking tools
        </FindButton>
        <button type="button" className="quiet" onClick={() => void window.otto.dismissToolsOffer(subject)}>
          No thanks
        </button>
      </div>
    </div>
  );
}

function YesCard({ tools, docker }: Props) {
  const pick = tools.pick;
  if (pick === null) return null;
  const anyLanguage = pick.languages.some((l) => l.ticked);
  const ready = canGoOn(docker) && anyLanguage;
  const ticked = pick.languages.filter((l) => l.ticked).reduce((n, l) => n + l.libraries.filter((x) => x.ticked).length, 0);
  return (
    <div className="tools-yes" data-destination="tools" role="group" aria-label="Download the checking tools?">
      <p>{pick.summary}</p>
      <ul className="tools-languages" aria-label="Languages to download">
        {pick.languages.map((l) => (
          <LanguageRow key={l.language} subject={tools.subject} language={l} />
        ))}
      </ul>
      {pick.notFound.length > 0 && <p className="muted">Not found, so left out: {pick.notFound.map((n) => n.name).join(", ")}.</p>}
      <p className="with-tip">
        <b>To download: {!anyLanguage ? "nothing ticked" : pick.totalBytes === null ? "size not known" : `about ${sizeText(pick.totalBytes)}`}</b>
        {ticked > 0 && (
          <FloatTip
            label="About: the sizes"
            tip="Other libraries needed for the download may add to the total. JavaScript libraries show their unpacked size, so the download may be smaller."
          />
        )}
      </p>
      {tools.containers.length > 0 && <p className="muted">The checking containers you have now keep working until the new ones are ready.</p>}
      {tools.note !== null && (
        <p className="problem" role="alert">
          {tools.note}
        </p>
      )}
      <DockerNotice docker={docker} />
      <div className="button-row">
        <button type="button" className="primary" disabled={!ready} onClick={() => void window.otto.downloadTools(tools.subject)}>
          {tools.note === null ? "Download" : "Try again"}
        </button>
        <button type="button" className="quiet" onClick={() => void window.otto.declineTools(tools.subject)}>
          Not now
        </button>
      </div>
    </div>
  );
}

/** One language on the yes card: its own tick box, its base image and size, and its libraries (each with a tick box) when its index has any. */
function LanguageRow({ subject, language }: { subject: string; language: PickedLanguageView }) {
  return (
    <li className="tools-language">
      <label>
        <input type="checkbox" checked={language.ticked} onChange={(e) => void window.otto.setLanguageTicked(subject, language.language, e.target.checked)} />
        <span>
          <b>{language.name}</b>
        </span>
      </label>
      <p>
        <b>Base: {language.base.name}</b>, the {language.name} box the code runs in ({language.base.present === true ? "already downloaded" : sizeText(language.base.downloadBytes)}).
      </p>
      {language.indexName === null && <p className="muted">Its own standard library only; the app cannot add libraries for {language.name} yet.</p>}
      {language.libraries.length > 0 && (
        <ul className="tools-libraries" aria-label={`${language.name} libraries to add`}>
          {language.libraries.map((l) => (
            <li key={l.name}>
              <label>
                <input type="checkbox" checked={l.ticked} disabled={!language.ticked} onChange={(e) => void window.otto.setLibraryTicked(subject, language.language, l.name, e.target.checked)} />
                <span>
                  <b>
                    {l.name} {l.version}
                  </b>{" "}
                  <span className="muted">({sizeText(l.downloadBytes)}, from {language.indexName})</span>
                </span>
              </label>
              <p className="muted">{l.why}</p>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** One language the course's code answers can be checked in: its name, whether it is ready, and the libraries an answer may use. */
function Container({ container, replaced }: { container: ToolContainerView; replaced: boolean }) {
  const libraries = container.libraries.map((l) => `${l.name} ${l.version}`).join(", ");
  return (
    <p className="tools-container">
      <b>{container.languageName}</b>: {replaced ? "ready, with the box you have now" : "ready"}
      {libraries === "" ? "." : `. Your code can use ${libraries}.`}
    </p>
  );
}

/** A writer asked for a library the checking container lacks: a small yes card. */
function Request({ request, docker, confirming }: { confirming: boolean; request: LibraryRequestView; docker: DockerStatus | null }) {
  return (
    <div className="tools-request" data-destination={request.adding ? undefined : "libraries"} role="group" aria-label={`Add ${request.name} to the checking container?`}>
      <p>
        <b>{request.name} {request.version}</b> · {request.languageName} library <span className="muted">({sizeText(request.downloadBytes)})</span>
      </p>
      <p>{request.why}</p>
      {request.problem !== null && (
        <p className="problem" role="alert">
          {request.problem}
        </p>
      )}
      {request.adding ? (
        <p className="working learn-spinner" role="status">
          <span className="spinner" aria-hidden="true" />
          Adding {request.name}…
        </p>
      ) : (
        <div className="button-row">
          <button type="button" className="quiet" disabled={confirming || !canGoOn(docker)} onClick={() => void window.otto.addLibrary(request.id)}>
            Add to the checking container
          </button>
          <button type="button" className="quiet" disabled={confirming} onClick={() => void window.otto.dismissLibrary(request.id)}>
            Not now
          </button>
        </div>
      )}
    </div>
  );
}
