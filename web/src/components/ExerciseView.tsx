import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { getCachedExercise, loadExercise, type Exercise, type ExerciseSummary } from "../data.ts";
import { preloadMonaco } from "../monacoLoader.ts";
import type { ExerciseScope } from "../recommended.ts";
import type { Status } from "../storage.ts";
import type { VizSpec } from "../viz/engine/model.ts";
import { ensureViz, getCachedViz, isVizSettled } from "../viz/useVizSpec.ts";
import { CodePane, type OpenFile } from "./CodePane.tsx";
import { DocPane } from "./DocPane.tsx";
import { DocTabs } from "./DocTabs.tsx";
import { LocalBanner } from "./LocalBanner.tsx";
import { paneFraction, Splitter } from "./Splitter.tsx";

interface Props {
  summary: ExerciseSummary;
  tab: "problem" | "solution";
  scope: ExerciseScope;
  onScopeChange: (scope: ExerciseScope) => void;
  statuses: Record<string, Status | null>;
  onStatus: (id: string, status: Status | null) => void;
}

interface ShownEntry {
  summary: ExerciseSummary;
  exercise: Exercise;
  spec: VizSpec | null;
  tab: "problem" | "solution";
}

// Keep the outer loader unkeyed so client-side switches stay on the current
// exercise until both the next JSON and its viz spec settle. Cold direct loads
// still show LoadingWorkspace, and the inner ExerciseWorkspace stays keyed by
// exercise ID so Monaco, ConsoleModel, and DocPane reset cleanly.
export function ExerciseView({ summary, tab, scope, onScopeChange, statuses, onStatus }: Props) {
  const syncExercise = getCachedExercise(summary);
  const syncReady = syncExercise !== null && isVizSettled(summary.id);
  const syncEntry: ShownEntry | null = syncReady
    ? { summary, exercise: syncExercise, spec: getCachedViz(summary.id), tab }
    : null;

  const [shown, setShown] = useState<ShownEntry | null>(syncEntry);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  useEffect(() => {
    preloadMonaco();
    setError((prev) => (prev && prev.id !== summary.id ? null : prev));
    const cachedEx = getCachedExercise(summary);
    if (cachedEx !== null && isVizSettled(summary.id)) {
      const nextSpec = getCachedViz(summary.id);
      setShown((prev) =>
        prev &&
        prev.summary.id === summary.id &&
        prev.exercise === cachedEx &&
        prev.spec === nextSpec &&
        prev.tab === tabRef.current
          ? prev
          : { summary, exercise: cachedEx, spec: nextSpec, tab: tabRef.current },
      );
      setError(null);
      return undefined;
    }

    let live = true;
    Promise.all([loadExercise(summary), ensureViz(summary.id)]).then(
      ([exercise, spec]) => {
        if (!live) return;
        setError(null);
        setShown({ summary, exercise, spec, tab: tabRef.current });
      },
      (err) => {
        if (!live) return;
        setError({ id: summary.id, message: String(err) });
      },
    );
    return () => {
      live = false;
    };
  }, [summary]);

  useEffect(() => {
    setShown((prev) => (prev && prev.summary.id === summary.id && prev.tab !== tab ? { ...prev, tab } : prev));
  }, [summary.id, tab]);

  if (error?.id === summary.id) {
    return <div className="placeholder">This exercise did not load: {error.message}</div>;
  }

  const active = syncEntry ?? shown;
  if (!active) return <LoadingWorkspace summary={summary} tab={tab} status={statuses[summary.id]} />;

  const activeId = active.summary.id;
  const activeTab = activeId === summary.id ? tab : active.tab;
  return (
    <ExerciseWorkspace
      key={activeId}
      summary={active.summary}
      exercise={active.exercise}
      spec={active.spec}
      tab={activeTab}
      scope={scope}
      onScopeChange={onScopeChange}
      status={statuses[activeId]}
      onStatus={(s) => onStatus(activeId, s)}
    />
  );
}

interface WorkspaceProps {
  summary: ExerciseSummary;
  exercise: Exercise;
  spec: VizSpec | null;
  tab: "problem" | "solution";
  scope: ExerciseScope;
  onScopeChange: (scope: ExerciseScope) => void;
  status: Status | null;
  onStatus: (status: Status | null) => void;
}

function ExerciseWorkspace({ summary, exercise, spec, tab, scope, onScopeChange, status, onStatus }: WorkspaceProps) {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const openFile = useRef<OpenFile>(() => {});

  useLayoutEffect(() => {
    scrollTo(0, 0);
  }, [summary.id, tab]);

  return (
    <div
      className="workspace"
      ref={workspaceRef}
      style={{ "--doc-frac": `${paneFraction("doc-frac", 0.4) * 100}%` } as CSSProperties}
    >
      <DocPane
        summary={summary}
        exercise={exercise}
        tab={tab}
        scope={scope}
        onScopeChange={onScopeChange}
        status={status}
        spec={spec}
        onOpenFile={(name) => openFile.current(name)}
      />
      <Splitter axis="x" target={workspaceRef} cssVar="--doc-frac" prefKey="doc-frac" />
      <CodePane
        summary={summary}
        exercise={exercise}
        scope={scope}
        onScopeChange={onScopeChange}
        status={status}
        spec={spec}
        onStatus={onStatus}
        openFile={openFile}
      />
    </div>
  );
}

function LoadingWorkspace({ summary, tab, status }: { summary: ExerciseSummary; tab: "problem" | "solution"; status: Status | null }) {
  return (
    <div
      className="workspace workspace-loading"
      aria-busy="true"
      style={{ "--doc-frac": `${paneFraction("doc-frac", 0.4) * 100}%` } as CSSProperties}
    >
      <section className="doc-pane" aria-label={`${tab === "problem" ? "Problem" : "Solution"} loading`}>
        <DocTabs summary={summary} tab={tab} status={status} />
        <div className="doc-body loading-doc" aria-hidden="true">
          <span className="loading-line is-short" />
          <span className="loading-line is-title" />
          <span className="loading-line" />
          <span className="loading-line is-medium" />
          <span className="loading-block" />
        </div>
        <span className="sr-only" role="status">
          Loading exercise {summary.number}
        </span>
      </section>
      <div className="splitter splitter-x" aria-hidden="true" />
      <section className="code-pane" aria-label="Code loading">
        <div className="code-toolbar" aria-hidden="true">
          <div className="file-tabs">
            <span className="file-tab active">
              <span className="loading-line is-file" />
            </span>
            <span className="file-tab">
              <span className="loading-line is-file" />
            </span>
          </div>
        </div>
        <LocalBanner unsupported={summary.unsupported} />
        <div className="split-y" style={{ "--editor-frac": `${paneFraction("editor-frac", 0.62) * 100}%` } as CSSProperties}>
          <div className="editor-host loading-surface" aria-hidden="true" />
          <div className="splitter splitter-y" aria-hidden="true" />
          <div className="console" aria-hidden="true">
            <div className="console-toolbar">
              <span className="loading-line is-button" />
              <span className="loading-line is-button-small" />
            </div>
            <div className="console-output loading-doc">
              <span className="loading-line is-medium" />
              <span className="loading-line is-short" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
