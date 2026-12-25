import { useEffect, useMemo, useState } from "react";
import { getCachedHome, loadHome, prefetchExercise, site } from "../data.ts";
import { preloadMonaco } from "../monacoLoader.ts";
import { stripHomePreamble } from "../markdown.ts";
import { nextRecommended, recommendedExercises } from "../recommended.ts";
import { onLinkClick } from "../router.ts";
import type { Status } from "../storage.ts";
import { prefetchViz } from "../viz/useVizSpec.ts";
import { ExerciseExplorer } from "./ExerciseExplorer.tsx";
import { HeroDemo } from "./HeroDemo.tsx";
import { PlayIcon } from "./icons.tsx";
import { Markdown } from "./Markdown.tsx";
import { PatternMatrix } from "./PatternMatrix.tsx";

interface Props {
  statuses: Record<string, Status | null>;
}

// Keep the book-order guide and Credit from README.md without duplicating the
// 43-row Overview table already rendered by ExerciseExplorer.
function tailAfterOverview(md: string): string {
  const stripped = stripHomePreamble(md);
  const idx = stripped.indexOf("## Suggested order");
  return idx >= 0 ? stripped.slice(idx) : stripped;
}

export function Home({ statuses }: Props) {
  const [readme, setReadme] = useState<string | null>(() => getCachedHome()?.readme ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (getCachedHome() !== null) return;
    loadHome().then(
      (h) => setReadme(h.readme),
      (err) => setError(String(err)),
    );
  }, []);
  const first = recommendedExercises(site.exercises)[0] ?? site.exercises[0];
  const shortName = (title: string) => title.split(":")[0] ?? title;
  const rec = nextRecommended(site.exercises, statuses);
  const extraDocs = useMemo(() => (readme ? tailAfterOverview(readme) : null), [readme]);

  return (
    <div className="home">
      <div className="home-inner">
        <section className="hero hero-grid">
          <div className="hero-copy">
            <span className="hero-kicker">Go {site.goVersion} · WebAssembly · Zero Backend</span>
            <h1>Practice Go concurrency in your browser</h1>
            <p className="lede">
              {site.exercises.length} hands-on exercises. Fix a broken <code>main.go</code> until real Go tests, benchmarks, and
              traces pass.
            </p>
            <div className="hero-stats muted small">
              <span><strong>43/43</strong> animated</span>
              <span><strong>6</strong> benchmarks</span>
              <span><strong>43/43</strong> solutions tested with <code>-race</code></span>
            </div>
            <div className="hero-actions">
              {rec.passedCount > 0 && rec.next ? (
                <a
                  className="btn primary large"
                  href={`/${rec.next.id}`}
                  onClick={onLinkClick}
                  onPointerEnter={() => {
                    prefetchExercise(rec.next!);
                    prefetchViz(rec.next!.id);
                  }}
                  onPointerDown={() => preloadMonaco()}
                  onFocus={() => {
                    prefetchExercise(rec.next!);
                    prefetchViz(rec.next!.id);
                  }}
                >
                  <PlayIcon /> Continue: {rec.next.number}. {shortName(rec.next.title)}
                </a>
              ) : (
                <a
                  className="btn primary large"
                  href={`/${first.id}`}
                  onClick={onLinkClick}
                  onPointerEnter={() => {
                    prefetchExercise(first);
                    prefetchViz(first.id);
                  }}
                  onPointerDown={() => preloadMonaco()}
                  onFocus={() => {
                    prefetchExercise(first);
                    prefetchViz(first.id);
                  }}
                >
                  <PlayIcon /> Start with {shortName(first.title)}
                </a>
              )}
              <a className="btn large" href="/about" onClick={onLinkClick}>
                How it works
              </a>
            </div>
            {rec.passedCount > 0 && (
              <p className="muted small">
                {rec.passedCount} of {rec.total} recommended exercises passed in this browser.
              </p>
            )}
            <p className="muted small">
              No race detector in WebAssembly. Run <code>go test -race</code> locally from the{" "}
              <a href={site.repoUrl} target="_blank" rel="noopener noreferrer">
                GitHub repository
              </a>
              .
            </p>
          </div>
          <HeroDemo />
        </section>

        <PatternMatrix />
        <ExerciseExplorer statuses={statuses} />

        {error ? (
          <p className="muted">The study guide did not load: {error}</p>
        ) : extraDocs ? (
          <section className="home-section">
            <Markdown src={extraDocs} ctx={{ dir: "/" }} />
          </section>
        ) : null}
      </div>
    </div>
  );
}
