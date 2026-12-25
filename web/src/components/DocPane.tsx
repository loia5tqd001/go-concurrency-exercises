import { useLayoutEffect, useRef, useState } from "react";
import { site, type Exercise, type ExerciseSummary } from "../data.ts";
import { stripLeadingSpoiler } from "../markdown.ts";
import { neighbours, type ExerciseScope } from "../recommended.ts";
import { onLinkClick } from "../router.ts";
import type { Status } from "../storage.ts";
import type { VizSpec } from "../viz/engine/model.ts";
import { VizSolution } from "../viz/VizDoor.tsx";
import { DocTabs } from "./DocTabs.tsx";
import { Markdown } from "./Markdown.tsx";

interface Props {
  summary: ExerciseSummary;
  exercise: Exercise;
  tab: "problem" | "solution";
  scope: ExerciseScope;
  onScopeChange: (scope: ExerciseScope) => void;
  status: Status | null;
  spec: VizSpec | null;
  onOpenFile: (name: string) => void;
}

export function DocPane({ summary, exercise, tab, scope, onScopeChange, status, spec, onOpenFile }: Props) {
  const [revealed, setRevealed] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const id = summary.id;
  const files = exercise.files.map((f) => f.name);
  const nav = neighbours(site.exercises, id, scope);
  const showSolution = revealed || status === "passed";

  useLayoutEffect(() => {
    bodyRef.current?.scrollTo(0, 0);
  }, [id, tab]);

  return (
    <section className="doc-pane" aria-label="Exercise">
      <DocTabs summary={summary} tab={tab} status={status} />

      <div className="doc-body" ref={bodyRef}>
        {summary.topics && summary.topics.length > 0 && (
          <div className="topics">
            {summary.topics.map((t) => (
              <span key={t} className="topic">
                {t}
              </span>
            ))}
          </div>
        )}

        {tab === "problem" ? (
          <Markdown
            src={exercise.readme}
            ctx={{ dir: `/${id}/`, exerciseId: id, files }}
            onOpenFile={onOpenFile}
            spec={spec}
          />
        ) : !exercise.solution ? (
          <p className="muted">There is no write-up for this exercise yet.</p>
        ) : showSolution ? (
          <>
            <VizSolution spec={spec} />
            <Markdown
              src={stripLeadingSpoiler(exercise.solution)}
              ctx={{ dir: "/solutions/", exerciseId: id, files }}
              onOpenFile={onOpenFile}
            />
          </>
        ) : (
          <div className="spoiler">
            <p>
              <strong>Spoiler.</strong> This is the full solution for exercise {summary.number}. Try the exercise first. Come back if
              you get stuck.
            </p>
            <button className="btn primary" onClick={() => setRevealed(true)}>
              Show the solution
            </button>
          </div>
        )}

        <nav className="pager" aria-label="Other exercises">
          {nav.prev ? (
            <a href={`/${nav.prev.id}`} onClick={onLinkClick}>
              <span className="muted">← {nav.prev.number}</span> {nav.prev.title}
            </a>
          ) : (
            <span />
          )}
          {scope === "recommended" && nav.index >= 0 && (
            <span className="pager-step muted">
              Step {nav.index + 1} of {nav.total}
            </span>
          )}
          {nav.next ? (
            <a href={`/${nav.next.id}`} onClick={onLinkClick} className="next">
              {nav.next.title} <span className="muted">{nav.next.number} →</span>
            </a>
          ) : scope === "recommended" ? (
            <a
              href="/"
              className="next"
              onClick={(e) => {
                onScopeChange("all");
                onLinkClick(e);
              }}
            >
              Browse all exercises →
            </a>
          ) : (
            <span />
          )}
        </nav>
      </div>
    </section>
  );
}
