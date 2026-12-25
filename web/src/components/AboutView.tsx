// /about route: concise engineering showcase explaining how the site compiles,
// runs, traces, visualises, and verifies all 43 Go concurrency exercises.

import { site } from "../data.ts";
import { onLinkClick } from "../router.ts";

const repo = site.repoUrl;

const PILLARS = [
  {
    title: "Real Go 1.25 Compiler in WebAssembly",
    summary:
      "cmd/compile, cmd/link, gofmt, and precompiled stdlib archives compile to js/wasm and run inside Web Workers with zero backend.",
    bullets: [
      "Custom POSIX-like MemFS defers callbacks via queueMicrotask so Go WASM never re-enters mid-call.",
      "A fresh runner Worker executes each test binary so Stop always terminates busy loops.",
      "A timer-map watchdog reports Go-style deadlocks inside a Worker that never exits.",
    ],
    links: [
      { label: "toolchain.ts", path: "web/src/runner/toolchain.ts" },
      { label: "memfs.ts", path: "web/src/runner/memfs.ts" },
      { label: "go.ts", path: "web/src/runner/go.ts" },
    ],
  },
  {
    title: "Live Go 1.25 runtime/trace Timeline",
    summary:
      "Clicking Trace passes -test.trace to the WASM test binary and parses Go's binary tracev2 wire format in pure TypeScript.",
    bullets: [
      "Zero extra WASM payload: decodes EvSync, strings, stacks, and goroutine state transitions in the browser.",
      "Preserves causal batch sequence order when browser timers clamp performance.now() to 100 µs.",
      "Click any swimlane bar to inspect its wait reason and jump straight to the source line in Monaco.",
    ],
    links: [
      { label: "traceParser.ts", path: "web/src/runner/traceParser.ts" },
      { label: "TracePanel.tsx", path: "web/src/components/TracePanel.tsx" },
    ],
  },
  {
    title: "Virtual-Clock Concurrency Visualiser (43/43)",
    summary:
      "Each exercise ships a tiny generator-program spec run by a deterministic scheduler under Go's rules for channels, select, mutexes, timers, and WaitGroups.",
    bullets: [
      "Rebuilt from hand-written keyframes so frames cannot show states Go would never produce.",
      "CI runs every scene across 12 random seeds and every knob setting to catch schedule-dependent bugs.",
      "Checks code excerpts verbatim, blocks solution spoilers on Problem tabs, and verifies 300/640 px screenshots.",
    ],
    links: [
      { label: "sim.ts", path: "web/src/viz/engine/sim.ts" },
      { label: "viz-check.ts", path: "web/scripts/viz-check.ts" },
      { label: "visualiser-design.md", path: "docs/visualiser-design.md" },
    ],
  },
  {
    title: "Zero-Drift Verification & CI",
    summary:
      "Automated Go and browser gates prove every broken scaffold stays broken and every reference solution keeps passing with -race.",
    bullets: [
      "tools/check scaffolds proves all 43 committed scaffolds build and fail fast on native Go.",
      "tools/check solutions extracts all 43 worked solutions from solutions/*.md and runs go test -race.",
      "WASM smoke tests run all 43 scaffolds, a -benchmem benchmark probe, and a runtime/trace probe.",
    ],
    links: [
      { label: "tools/check/", path: "tools/check/solutions.go" },
      { label: "check.yml", path: ".github/workflows/check.yml" },
      { label: "smoke-test.ts", path: "web/scripts/smoke-test.ts" },
    ],
  },
] as const;

export function AboutView() {
  return (
    <div className="home">
      <div className="home-inner about-inner">
        <a href="/" onClick={onLinkClick} className="muted small about-back">
          ← Back to exercises
        </a>
        <header className="hero about-hero">
          <h1>How this platform works</h1>
          <p className="lede">
            A static web app that compiles, runs, benchmarks, traces, and visualises Go {site.goVersion} concurrency right in your
            browser tab.
          </p>
          <div className="about-stats">
            <div><strong>43</strong><span>Exercises</span></div>
            <div><strong>43/43</strong><span>Visualised (12 seeds)</span></div>
            <div><strong>43/43</strong><span>Solutions tested (-race)</span></div>
            <div><strong>0</strong><span>Backend servers</span></div>
          </div>
        </header>

        <section className="about-diagram-card" aria-label="Browser runner architecture diagram">
          <h2>Zero-backend architecture</h2>
          <svg className="arch-svg" viewBox="0 0 820 190" width="100%" role="img" aria-label="Build and browser execution flow">
            <rect x="12" y="24" width="160" height="62" rx="10" className="arch-box" />
            <text x="92" y="50" textAnchor="middle" className="arch-title">Git HEAD + Docs</text>
            <text x="92" y="69" textAnchor="middle" className="arch-sub">43 Go pkgs · solutions</text>

            <line x1="172" y1="55" x2="216" y2="55" className="arch-line" />
            <polygon points="216,50 226,55 216,60" className="arch-arrow" />

            <rect x="226" y="24" width="176" height="62" rx="10" className="arch-box is-accent" />
            <text x="314" y="50" textAnchor="middle" className="arch-title">Toolchain Worker</text>
            <text x="314" y="69" textAnchor="middle" className="arch-sub">compile · link · gofmt</text>

            <line x1="402" y1="55" x2="446" y2="55" className="arch-line" />
            <polygon points="446,50 456,55 446,60" className="arch-arrow" />

            <rect x="456" y="24" width="166" height="62" rx="10" className="arch-box" />
            <text x="539" y="50" textAnchor="middle" className="arch-title">Runner Worker</text>
            <text x="539" y="69" textAnchor="middle" className="arch-sub">MemFS + deadlock watch</text>

            <line x1="622" y1="55" x2="660" y2="55" className="arch-line" />
            <polygon points="660,50 670,55 660,60" className="arch-arrow" />

            <rect x="670" y="24" width="138" height="62" rx="10" className="arch-box is-accent" />
            <text x="739" y="50" textAnchor="middle" className="arch-title">Trace + Output</text>
            <text x="739" y="69" textAnchor="middle" className="arch-sub">TS tracev2 decoder</text>

            <rect x="226" y="114" width="248" height="58" rx="10" className="arch-box" />
            <text x="350" y="139" textAnchor="middle" className="arch-title">Virtual-Clock Scheduler (sim.ts)</text>
            <text x="350" y="157" textAnchor="middle" className="arch-sub">43 specs × 12 random seeds</text>

            <line x1="474" y1="143" x2="518" y2="143" className="arch-line" />
            <polygon points="518,138 528,143 518,148" className="arch-arrow" />

            <rect x="528" y="114" width="280" height="58" rx="10" className="arch-box" />
            <text x="668" y="139" textAnchor="middle" className="arch-title">Interactive SVG Graph + Code Gutter</text>
            <text x="668" y="157" textAnchor="middle" className="arch-sub">Tokens · knobs · URL #code share</text>
          </svg>
        </section>

        <section className="about-grid">
          {PILLARS.map((p) => (
            <article key={p.title} className="about-card">
              <h2>{p.title}</h2>
              <p className="muted small">{p.summary}</p>
              <ul>
                {p.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              <div className="about-links">
                {p.links.map((l) => (
                  <a key={l.path} href={`${repo}/blob/main/${l.path}`} target="_blank" rel="noopener noreferrer">
                    {l.label} ↗
                  </a>
                ))}
              </div>
            </article>
          ))}
        </section>

        <p className="muted small about-foot">
          Want the full write-up? Read{" "}
          <a href={`${repo}/blob/main/docs/architecture.md`} target="_blank" rel="noopener noreferrer">
            docs/architecture.md
          </a>{" "}
          on GitHub.
        </p>
      </div>
    </div>
  );
}
