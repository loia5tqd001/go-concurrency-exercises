// Concise decision matrix contrasting related Go concurrency patterns.

import { useState } from "react";
import { exerciseById, prefetchExercise } from "../data.ts";
import { preloadMonaco } from "../monacoLoader.ts";
import { onLinkClick } from "../router.ts";
import { prefetchViz } from "../viz/useVizSpec.ts";

type Category = "All" | "Limit Load" | "Timeouts" | "Shared State" | "Streams" | "Resilience";

interface PatternRow {
  category: Exclude<Category, "All">;
  problem: string;
  choices: { label: string; id: string; when: string }[];
}

const CATEGORIES: readonly Category[] = ["All", "Limit Load", "Timeouts", "Shared State", "Streams", "Resilience"];

const ROWS: readonly PatternRow[] = [
  {
    category: "Limit Load",
    problem: "Too much work arrives at once",
    choices: [
      { label: "10. Semaphore", id: "10-semaphore", when: "Cap parallel calls, let callers wait" },
      { label: "18. Backpressure", id: "18-bounded-pipeline-backpressure", when: "Slow down the producer directly" },
      { label: "39. Load Shedding", id: "39-load-shedding", when: "Fail fast on the hot path" },
    ],
  },
  {
    category: "Timeouts",
    problem: "Stop waiting on slow work",
    choices: [
      { label: "09. Context Cancel", id: "09-context-cancellation", when: "Pass one deadline across layers" },
      { label: "31. Serve Timeout", id: "31-serve-timeout-race", when: "Return first result or deadline" },
      { label: "32. Fan-Out Deadline", id: "32-fanout-deadline-race", when: "Wait for a group under a budget" },
    ],
  },
  {
    category: "Shared State",
    problem: "Coordinate concurrent updates",
    choices: [
      { label: "23. Sharded Cache", id: "23-sharded-cache", when: "Split one hot lock across shards" },
      { label: "19. Actor Model", id: "19-actor-model", when: "Own state in one goroutine" },
      { label: "38. Settle Once", id: "38-settle-once", when: "One-way atomic CAS without waiting" },
    ],
  },
  {
    category: "Shared State",
    problem: "Avoid duplicate slow calls",
    choices: [
      { label: "17. Future / Promise", id: "17-future-promise", when: "Keep the cached result forever" },
      { label: "35. Singleflight", id: "35-singleflight", when: "Share only in-flight calls, then forget" },
    ],
  },
  {
    category: "Streams",
    problem: "Combine or split channel feeds",
    choices: [
      { label: "06. Fan-Out / Fan-In", id: "06-fan-out-fan-in", when: "Run independent items together" },
      { label: "14b. Tee (Indep. Close)", id: "14b-tee-channel-independent-close", when: "Copy stream past a slow reader" },
      { label: "13. Bridge Channel", id: "13-channel-of-channels", when: "Merge dynamic stream channels" },
    ],
  },
  {
    category: "Resilience",
    problem: "Survive slow or broken workers",
    choices: [
      { label: "22. Circuit Breaker", id: "22-circuit-breaker", when: "Trip open after repeated failures" },
      { label: "28. Replicated Calls", id: "28-replicated-requests", when: "Race replicas to cut tail latency" },
      { label: "29. Healing Steward", id: "29-healing-goroutines", when: "Restart stalled background workers" },
    ],
  },
  {
    category: "Resilience",
    problem: "Shut down cleanly under load",
    choices: [
      { label: "25. Multi-Stage Stop", id: "25-graceful-multistage-shutdown", when: "Drain workers before returning" },
      { label: "36. Batch Collector", id: "36-batch-collector", when: "Flush final batch on Close(ctx)" },
      { label: "37. Safe Pool Close", id: "37-safe-pool-shutdown", when: "Stop send-on-closed-channel panics" },
    ],
  },
];

export function PatternMatrix() {
  const [cat, setCat] = useState<Category>("All");
  const shown = cat === "All" ? ROWS : ROWS.filter((r) => r.category === cat);

  return (
    <section className="home-section" aria-labelledby="matrix-title">
      <div className="section-head">
        <div>
          <h2 id="matrix-title">Which pattern should I use?</h2>
          <p className="muted small">Compare real production trade-offs, then jump straight into code.</p>
        </div>
        <div className="filter-pills" role="tablist" aria-label="Pattern category">
          {CATEGORIES.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={cat === item}
              className={`pill-btn${cat === item ? " active" : ""}`}
              onClick={() => setCat(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div className="matrix-grid">
        {shown.map((row) => (
          <article key={`${row.category}-${row.problem}`} className="matrix-card">
            <div className="matrix-meta">
              <span className="matrix-cat">{row.category}</span>
              <h3>{row.problem}</h3>
            </div>
            <ul className="matrix-choices">
              {row.choices.map((c) => (
                <li key={c.id}>
                  <a
                    href={`/${c.id}`}
                    onClick={onLinkClick}
                    onPointerEnter={() => {
                      const s = exerciseById.get(c.id);
                      if (s) {
                        prefetchExercise(s);
                        prefetchViz(s.id);
                      }
                    }}
                    onPointerDown={() => preloadMonaco()}
                    onFocus={() => {
                      const s = exerciseById.get(c.id);
                      if (s) {
                        prefetchExercise(s);
                        prefetchViz(s.id);
                      }
                    }}
                  >
                    {c.label}
                  </a>
                  <span className="muted small">{c.when}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}
