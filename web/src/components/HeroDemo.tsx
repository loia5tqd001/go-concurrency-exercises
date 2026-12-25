// Live interactive mini-visualiser embedded in the Home hero.
// Reuses the real virtual-clock Player so visitors see the engine running
// within seconds of landing on the page.

import { useMemo, useState } from "react";
import { exerciseById, prefetchExercise } from "../data.ts";
import { preloadMonaco } from "../monacoLoader.ts";
import { onLinkClick } from "../router.ts";
import { prefetchViz, useVizSpec } from "../viz/useVizSpec.ts";
import { Player } from "../viz/view/Player.tsx";

const DEMOS = [
  { id: "06-fan-out-fan-in", label: "Fan-Out / Fan-In", caption: "Run 10 slow jobs together in 150 ms" },
  { id: "35-singleflight", label: "Singleflight", caption: "Stop duplicate calls during a cache stampede" },
  { id: "39-load-shedding", label: "Load Shedding", caption: "Reject fast instead of blocking the hot path" },
] as const;

type DemoId = (typeof DEMOS)[number]["id"];
type Tier = "today" | "goal";

export function HeroDemo() {
  const [demoId, setDemoId] = useState<DemoId>(DEMOS[0].id);
  const [tier, setTier] = useState<Tier>("today");
  const { spec, loading } = useVizSpec(demoId);
  const demo = DEMOS.find((d) => d.id === demoId) ?? DEMOS[0];

  const scenes = useMemo(() => {
    if (!spec) return [];
    const match = spec.scenes.find((s) => s.tier === tier) ?? spec.scenes[0];
    return match ? [match] : [];
  }, [spec, tier]);

  return (
    <div className="hero-demo" aria-label="Live concurrency visualiser preview">
      <div className="hero-demo-top">
        <div className="hero-demo-tabs" role="tablist" aria-label="Demo exercise">
          {DEMOS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={demoId === item.id}
              className={`hero-demo-tab${demoId === item.id ? " active" : ""}`}
              onClick={() => setDemoId(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="hero-demo-mode" role="radiogroup" aria-label="Version">
          <button
            type="button"
            role="radio"
            aria-checked={tier === "today"}
            className={`hero-mode-btn${tier === "today" ? " is-today" : ""}`}
            onClick={() => setTier("today")}
          >
            Bug
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={tier === "goal"}
            className={`hero-mode-btn${tier === "goal" ? " is-goal" : ""}`}
            onClick={() => setTier("goal")}
          >
            Fixed
          </button>
        </div>
      </div>

      <div className="hero-demo-stage">
        {loading || !spec || scenes.length === 0 ? (
          <div className="hero-demo-loading muted small">Loading simulator…</div>
        ) : (
          <Player key={`${demoId}:${tier}`} spec={spec} scenes={scenes} hideChips compact autoplay />
        )}
      </div>

      <div className="hero-demo-foot">
        <span className="muted small hero-demo-caption" title={demo.caption}>
          {demo.caption}
        </span>
        <a
          href={`/${demoId}`}
          onClick={onLinkClick}
          onPointerEnter={() => {
            const s = exerciseById.get(demoId);
            if (s) {
              prefetchExercise(s);
              prefetchViz(s.id);
            }
          }}
          onPointerDown={() => preloadMonaco()}
          onFocus={() => {
            const s = exerciseById.get(demoId);
            if (s) {
              prefetchExercise(s);
              prefetchViz(s.id);
            }
          }}
          className="small"
        >
          Solve it in browser →
        </a>
      </div>
    </div>
  );
}
