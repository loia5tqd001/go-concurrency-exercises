// Filterable exercise explorer that replaces the static overview table on the
// web Home page.

import { useMemo, useState } from "react";
import { prefetchExercise, site } from "../data.ts";
import { preloadMonaco } from "../monacoLoader.ts";
import { onLinkClick } from "../router.ts";
import type { Status } from "../storage.ts";
import { hasViz } from "../viz/registry.ts";
import { prefetchViz } from "../viz/useVizSpec.ts";
import { CheckIcon, VisualisationIcon } from "./icons.tsx";

interface Props {
  statuses: Record<string, Status | null>;
}

const DIFFICULTIES = ["all", "warm-up", "easy", "medium", "hard", "extreme"] as const;
type Difficulty = (typeof DIFFICULTIES)[number];
type StatusFilter = "all" | "todo" | "passed";

export function ExerciseExplorer({ statuses }: Props) {
  const [query, setQuery] = useState("");
  const [diff, setDiff] = useState<Difficulty>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [benchOnly, setBenchOnly] = useState(false);
  const [topic, setTopic] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return site.exercises.filter((ex) => {
      if (diff !== "all" && ex.difficulty !== diff) return false;
      const passed = statuses[ex.id] === "passed";
      if (statusFilter === "passed" && !passed) return false;
      if (statusFilter === "todo" && passed) return false;
      if (benchOnly && !ex.hasBenchmarks) return false;
      if (topic && !(ex.topics ?? []).includes(topic)) return false;
      if (!q) return true;
      return [ex.number, ex.id, ex.title, ex.difficulty, ...(ex.topics ?? [])].some((s) =>
        s.toLowerCase().includes(q),
      );
    });
  }, [query, diff, statusFilter, benchOnly, topic, statuses]);

  const reset = () => {
    setQuery("");
    setDiff("all");
    setStatusFilter("all");
    setBenchOnly(false);
    setTopic(null);
  };

  const hasFilters = query !== "" || diff !== "all" || statusFilter !== "all" || benchOnly || topic !== null;

  return (
    <section id="overview" className="home-section" aria-labelledby="explorer-title">
      <div className="section-head">
        <div>
          <h2 id="explorer-title">Explore all {site.exercises.length} exercises</h2>
          <p className="muted small">
            Showing <strong>{filtered.length}</strong> of {site.exercises.length}
            {topic ? (
              <>
                {" "}
                · topic <code>{topic}</code>{" "}
                <button type="button" className="link-inline" onClick={() => setTopic(null)}>
                  clear
                </button>
              </>
            ) : null}
          </p>
        </div>
        <input
          type="search"
          className="explorer-search"
          placeholder="Search title, topic, or number…"
          aria-label="Search exercises"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="explorer-controls">
        <div className="filter-pills" role="group" aria-label="Filter by difficulty">
          {DIFFICULTIES.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={diff === d}
              className={`pill-btn${diff === d ? " active" : ""}`}
              onClick={() => setDiff(d)}
            >
              {d === "all" ? "All levels" : d}
            </button>
          ))}
        </div>
        <div className="explorer-right-filters">
          <button
            type="button"
            aria-pressed={benchOnly}
            className={`pill-btn${benchOnly ? " active" : ""}`}
            onClick={() => setBenchOnly((v) => !v)}
          >
            Benchmarked (6)
          </button>
          <select
            className="explorer-select"
            aria-label="Filter by progress"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          >
            <option value="all">All status</option>
            <option value="todo">Todo</option>
            <option value="passed">Passed</option>
          </select>
          <button
            type="button"
            className={`btn ghost small${hasFilters ? "" : " is-hidden"}`}
            disabled={!hasFilters}
            tabIndex={hasFilters ? 0 : -1}
            aria-hidden={!hasFilters || undefined}
            onClick={reset}
          >
            Reset
          </button>
        </div>
      </div>

      <div className="explorer-list">
        {filtered.length === 0 ? (
          <div className="explorer-empty muted small">No exercises match those filters.</div>
        ) : (
          filtered.map((ex) => {
            const passed = statuses[ex.id] === "passed";
            return (
              <div key={ex.id} className={`explorer-row${passed ? " is-passed" : ""}`}>
                <span className="explorer-num">
                  {passed ? <CheckIcon width={13} height={13} className="explorer-check" /> : null}
                  {ex.number}
                </span>
                <div className="explorer-main">
                  <a
                    href={`/${ex.id}`}
                    onClick={onLinkClick}
                    onPointerEnter={() => {
                      prefetchExercise(ex);
                      prefetchViz(ex.id);
                    }}
                    onPointerDown={() => preloadMonaco()}
                    onFocus={() => {
                      prefetchExercise(ex);
                      prefetchViz(ex.id);
                    }}
                    className="explorer-title"
                  >
                    {ex.title}
                  </a>
                  <div className="explorer-topics">
                    {(ex.topics ?? []).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`topic-btn${topic === t ? " active" : ""}`}
                        onClick={() => setTopic(topic === t ? null : t)}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="explorer-badges">
                  {hasViz(ex.id) && (
                    <span className="mini-tag" title="Interactive animation">
                      <VisualisationIcon width={12} height={12} /> Visual
                    </span>
                  )}
                  {ex.hasBenchmarks && (
                    <span className="mini-tag bench" title="Includes -benchmem benchmark">
                      Bench
                    </span>
                  )}
                  {ex.unsupported && (
                    <span className="mini-tag local" title={ex.unsupported}>
                      Local
                    </span>
                  )}
                  <span className={`diff-tag diff-${ex.difficulty}`}>{ex.difficulty}</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
