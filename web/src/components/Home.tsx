import { useEffect, useState } from "react";
import { loadHome, site } from "../data.ts";
import { stripHomePreamble } from "../markdown.ts";
import { nextRecommended, recommendedExercises } from "../recommended.ts";
import { onLinkClick } from "../router.ts";
import type { Status } from "../storage.ts";
import { PlayIcon } from "./icons.tsx";
import { Markdown } from "./Markdown.tsx";

interface Props {
  statuses: Record<string, Status | null>;
  onBrowseAll: () => void;
}

export function Home({ statuses, onBrowseAll }: Props) {
  const [readme, setReadme] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadHome().then(
      (h) => setReadme(h.readme),
      (err) => setError(String(err)),
    );
  }, []);
  const first = recommendedExercises(site.exercises)[0] ?? site.exercises[0];
  const basics = site.exercises.find((exercise) => exercise.id === "00-limit-crawler") ?? site.exercises[0];
  const shortName = (title: string) => title.split(":")[0] ?? title;
  const rec = nextRecommended(site.exercises, statuses);

  return (
    <div className="home">
      <div className="home-inner">
        <section className="hero">
          <h1>Practice Go concurrency in your browser</h1>
          <p className="lede">
            {site.exercises.length} short Go exercises. Each one has a broken <code>main.go</code> and tests. Fix the code until the
            tests pass.
          </p>
          <p>
            The real Go {site.goVersion} compiler runs in this tab. Nothing is installed. No server runs your code.
          </p>
          <div className="hero-actions">
            {rec.passedCount > 0 && rec.next ? (
              <a className="btn primary large" href={`/${rec.next.id}`} onClick={onLinkClick}>
                <PlayIcon /> Continue: {rec.next.number}. {shortName(rec.next.title)}
              </a>
            ) : rec.passedCount > 0 ? (
              <a className="btn primary large" href="#overview" onClick={() => onBrowseAll()}>
                Browse all {site.exercises.length} exercises
              </a>
            ) : (
              <a className="btn primary large" href={`/${first.id}`} onClick={onLinkClick}>
                <PlayIcon /> Start with {shortName(first.title)}
              </a>
            )}
            <a className="btn large" href={`/${basics.id}`} onClick={onLinkClick}>
              Start from the basics
            </a>
          </div>
          {rec.passedCount > 0 && (
            <p className="muted small">
              {rec.passedCount} of {rec.total} recommended exercises passed in this browser.
            </p>
          )}
          <p className="muted small">
            The browser cannot run Go's race detector. Before you finish, run <code>go test -race</code> locally from the{" "}
            <a href={site.repoUrl} target="_blank" rel="noopener noreferrer">
              GitHub repository
            </a>
            .
          </p>
        </section>
        {error ? (
          <p className="muted">The overview did not load: {error}</p>
        ) : readme ? (
          <Markdown src={stripHomePreamble(readme)} ctx={{ dir: "/" }} />
        ) : null}
      </div>
    </div>
  );
}
