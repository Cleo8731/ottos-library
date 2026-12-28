import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { BannerTarget } from "../banner-target.ts";
import { ICON } from "../icons.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { failureOf } from "../lasting.ts";
import { sayStarted, type Started } from "../started.ts";
import type { Retry } from "./course-needs.ts";
import "../banners.css";

export function retryLabel(retries: readonly Retry[]): string {
  const first = retries[0]!;
  if (retries.length > 1) return "Try all again";
  if (first.action === "read" || first.action === "timetable") return first.count > 1 ? "Read all again" : "Read again";
  if (first.action === "plan" || first.action === "more") return "Plan again";
  if (first.action === "sort") return "Sort them";
  return first.count > 1 ? "Try all again" : "Try again";
}

/** Each kind of failure has one call, however many rows it covers. No ask or offer has a retry. */
function retry(subject: string, { action, key }: Retry): Promise<unknown> {
  const api = window.otto;
  switch (action) {
    case "notes": return key === undefined ? api.retryFailedNotes(subject) : api.retryNote(subject, key);
    case "intake": return api.retryFailedIntakes(subject);
    case "read": return api.readAllPracticeFilesAgain(subject);
    case "sort": return api.sortMaterials(subject);
    case "timetable": return api.readTimetableAgain(subject);
    case "practice": return api.setUpPractice(subject);
    case "plan": return api.planAgain(subject);
    case "more": return api.planAgain(subject, "more");
    case "refine": return api.retryRefine(subject, "course");
    case "depths": return api.goOverDepths(subject);
    case "refine-more": return api.retryRefine(subject, "more");
    case "tools": return api.findTools(subject);
  }
}

const RETRY_STARTS: Record<Retry["action"], Started> = {
  notes: "notes", intake: "read", read: "read", sort: "sort", timetable: "timetable", practice: "practice", plan: "plan", more: "more",
  refine: "refine", "refine-more": "refine", depths: "depths", tools: "tools",
};

/** `name`: the course's, where the banner goes away with the press, so a notice says what has started. */
export function CourseRetry({ subject, name, retries }: { subject: string; name?: string; retries: readonly Retry[] }) {
  const work = useWork(`retry/${subject}/${retries.map((r) => r.action).join("/")}`);
  const run = () => void work.run(async () => {
    const results = await Promise.all(retries.map((r) => retry(subject, r)));
    if (name !== undefined) for (const what of new Set(retries.flatMap((r, i) => (failureOf(results[i]) === null ? [RETRY_STARTS[r.action]] : [])))) sayStarted(name, what);
    return results.find((r) => failureOf(r) !== null);
  });
  return (
    <>
      <WorkButton className="quiet" working={work.working} workingLabel="Starting…" tick={false} title={retries.map((r) => r.text).join("\n")} onClick={run}>
        {retryLabel(retries)}
      </WorkButton>
      {work.error !== null && <WorkError>{work.error}</WorkError>}
    </>
  );
}

/** The list keeps its individual retries too. The banner comes first so the same target finds it or the one remaining row. */
export function RetryBanner({ target, text, children }: { target?: BannerTarget; text: string; children: ReactNode }) {
  return (
    <section className="banner is-trouble" data-destination={target} aria-label={text}>
      <p className="banner-question">
        <TriangleAlert {...ICON} size={15} className="banner-mark" />
        {text}
      </p>
      <div className="banner-actions">{children}</div>
    </section>
  );
}

export function CourseFailure({ subject, retry }: { subject: string; retry: Retry & { action: "notes" | "intake" | "read" } }) {
  return (
    <RetryBanner target={retry.action} text={retry.text}>
      <CourseRetry subject={subject} retries={[retry]} />
    </RetryBanner>
  );
}
