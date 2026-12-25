import { useCallback, useEffect, useRef, useState } from "react";
import { AboutView } from "./components/AboutView.tsx";
import { ExerciseView } from "./components/ExerciseView.tsx";
import { Home } from "./components/Home.tsx";
import { GitHubIcon, Logo, MenuIcon, MonitorIcon, MoonIcon, PanelIcon, SunIcon } from "./components/icons.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { exerciseById, site } from "./data.ts";
import { useToolchain, type ToolchainState } from "./runner/client.ts";
import { onLinkClick, useRoute } from "./router.ts";
import { defaultScope, isRecommended, type ExerciseScope } from "./recommended.ts";
import { compact, useStars } from "./stars.ts";
import { loadPref, loadStatus, savePref, saveStatus, type Status } from "./storage.ts";
import { useTheme } from "./theme.ts";

export function App() {
  const route = useRoute();
  const theme = useTheme();
  const toolchain = useToolchain();
  const stars = useStars();
  // navOpen drives the drawer below 901px; navCollapsed is the remembered
  // desktop preference. Each toggle button is hidden at the other width.
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(() => loadPref("nav-collapsed") === "1");
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const [scope, setScope] = useState<ExerciseScope>(() => defaultScope(route.id));
  const [statuses, setStatuses] = useState<Record<string, Status | null>>(() =>
    Object.fromEntries(site.exercises.map((e) => [e.id, loadStatus(e.id)])),
  );
  const menuRef = useRef<HTMLButtonElement>(null);
  const mobile = useMediaQuery("(max-width: 900px)");
  const drawerOpen = mobile && navOpen;
  const wasDrawerOpen = useRef(false);
  const summary = route.id ? exerciseById.get(route.id) : undefined;
  const closeNav = useCallback(() => setNavOpen(false), []);

  useEffect(() => {
    savePref("nav-collapsed", navCollapsed ? "1" : "0");
  }, [navCollapsed]);

  useEffect(() => {
    if (!mobile) setNavOpen(false);
  }, [mobile]);

  useEffect(() => {
    if (drawerOpen) {
      wasDrawerOpen.current = true;
    } else if (wasDrawerOpen.current) {
      wasDrawerOpen.current = false;
      menuRef.current?.focus();
    }
  }, [drawerOpen]);

  useEffect(() => {
    if (route.id !== undefined && !isRecommended(route.id)) setScope("all");
  }, [route.id]);

  useEffect(() => {
    scrollTo(0, 0);
  }, [route.id, route.tab]);

  useEffect(() => {
    document.title = summary
      ? `${summary.number}. ${summary.title} · Go Concurrency Exercises`
      : route.page === "about"
        ? "How it works · Go Concurrency Exercises"
        : "Go Concurrency Exercises";
  }, [summary, route.page]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.body.classList.contains("sim-lock")) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest(".monaco-editor") !== null && target !== null) return;
      const isCmdK = (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k";
      const inField =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      const isSlash = event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !inField;
      if (!isCmdK && !isSlash) return;
      event.preventDefault();
      if (mobile) setNavOpen(true);
      else setNavCollapsed(false);
      setSearchFocusTick((tick) => tick + 1);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobile]);

  const setStatus = useCallback((id: string, status: Status | null) => {
    saveStatus(id, status);
    setStatuses((prev) => ({ ...prev, [id]: status }));
  }, []);

  const ThemeIcon = theme.pref === "light" ? SunIcon : theme.pref === "dark" ? MoonIcon : MonitorIcon;

  return (
    <div className="app">
      <header className="topbar">
        <button
          ref={menuRef}
          className="icon-btn nav-toggle"
          aria-label="Exercises"
          aria-expanded={drawerOpen}
          aria-controls="exercise-nav"
          onClick={() => setNavOpen((o) => !o)}
        >
          <MenuIcon />
        </button>
        <button
          className="icon-btn nav-collapse"
          aria-label={navCollapsed ? "Show exercise list" : "Hide exercise list"}
          aria-expanded={!navCollapsed}
          aria-controls="exercise-nav"
          title={navCollapsed ? "Show exercise list" : "Hide exercise list"}
          onClick={() => setNavCollapsed((c) => !c)}
        >
          <PanelIcon />
        </button>
        <a className="brand" href="/" onClick={onLinkClick} inert={drawerOpen || undefined}>
          <Logo /> <span>Concurrency Exercises</span>
        </a>
        <span className="spacer" />
        <div className="topbar-actions" inert={drawerOpen || undefined}>
          <ToolchainStatus state={toolchain} />
          <a
            className="btn ghost small topbar-link"
            href="/about"
            onClick={onLinkClick}
            aria-current={route.page === "about" ? "page" : undefined}
          >
            How it works
          </a>
          <button className="icon-btn" onClick={theme.cycle} title={`Theme: ${theme.pref} (click to change)`} aria-label={`Theme: ${theme.pref}`}>
            <ThemeIcon />
          </button>
          <a
            className="repo-btn"
            href={site.repoUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={stars === null ? "GitHub repository" : `GitHub repository, ${stars} stars`}
            title={stars === null ? "Star this project on GitHub" : `Star this project on GitHub — ${stars} so far`}
          >
            <GitHubIcon />
            {stars !== null && <span className="count">{compact(stars)}</span>}
          </a>
        </div>
      </header>
      <div className={`body${navCollapsed ? " nav-collapsed" : ""}`}>
        <Sidebar
          current={route.id}
          scope={scope}
          onScopeChange={setScope}
          statuses={statuses}
          open={drawerOpen}
          modal={mobile}
          searchFocusTick={searchFocusTick}
          onClose={closeNav}
        />
        {drawerOpen && <button className="scrim" aria-label="Close exercise list" tabIndex={-1} onClick={closeNav} />}
        <main className="main" inert={drawerOpen || undefined}>
          {summary ? (
            <ExerciseView
              key={summary.id}
              summary={summary}
              tab={route.tab}
              scope={scope}
              onScopeChange={setScope}
              status={statuses[summary.id]}
              onStatus={(s) => setStatus(summary.id, s)}
            />
          ) : route.page === "about" ? (
            <AboutView />
          ) : (
            <Home statuses={statuses} />
          )}
        </main>
      </div>
    </div>
  );
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);

  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);

  return matches;
}

function ToolchainStatus({ state }: { state: ToolchainState }) {
  if (state.phase === "idle") return null;
  if (state.phase === "ready") {
    return (
      <span className="tc-status ready" title={`Go ${site.goVersion} is ready`}>
        <span className="dot" /> Go {site.goVersion}
      </span>
    );
  }
  if (state.phase === "error") {
    return (
      <span className="tc-status error" title={state.message}>
        <span className="dot" /> Go failed to load
      </span>
    );
  }
  const pct = state.total ? Math.floor((state.loaded / state.total) * 100) : 0;
  const mb = (n: number) => (n / (1 << 20)).toFixed(1);
  return (
    <span className="tc-status loading" title={`Loading Go: ${mb(state.loaded)} of ${mb(state.total)} MB. Later visits use the cache.`}>
      <span className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Go toolchain download">
        <span style={{ width: `${pct}%` }} />
      </span>
      Go {pct}%
    </span>
  );
}
