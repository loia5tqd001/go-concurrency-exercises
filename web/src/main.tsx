import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { exerciseById, loadHome, prefetchExercise } from "./data.ts";
import { preloadMonaco } from "./monacoLoader.ts";
import { parseRoute } from "./router.ts";
import { prefetchViz } from "./viz/useVizSpec.ts";
import "./styles.css";

// Kick off route-specific fetches before React mounts to eliminate waterfalls.
const initialRoute = parseRoute(location.pathname);
if (initialRoute.id) {
  const summary = exerciseById.get(initialRoute.id);
  if (summary) {
    prefetchExercise(summary);
    prefetchViz(summary.id);
    preloadMonaco();
  }
} else if (initialRoute.page === "home") {
  void loadHome().catch(() => {});
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
