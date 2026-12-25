import { useEffect, useState } from "react";
import type { VizSpec } from "./engine/model.ts";
import { getStaticViz, hasViz, loadViz } from "./registry.ts";

export interface VizSpecState {
  spec: VizSpec | null;
  loading: boolean;
}

interface InternalVizState extends VizSpecState {
  id: string;
}

// Resolved chunks stay here for the rest of the session. Returning one
// synchronously prevents a loading flash when the learner revisits a page.
const loaded = new Map<string, VizSpec>();
const failed = new Set<string>();
const inflight = new Map<string, Promise<VizSpec | null>>();

export function getCachedViz(id: string): VizSpec | null {
  const staticSpec = getStaticViz(id);
  if (staticSpec !== undefined) return staticSpec;
  return loaded.get(id) ?? null;
}

export function isVizSettled(id: string): boolean {
  return !hasViz(id) || getCachedViz(id) !== null || failed.has(id);
}

export function ensureViz(id: string): Promise<VizSpec | null> {
  const cached = getCachedViz(id);
  if (cached !== null) return Promise.resolve(cached);
  if (failed.has(id)) return Promise.resolve(null);
  const load = loadViz(id);
  if (!load) return Promise.resolve(null);
  let p = inflight.get(id);
  if (!p) {
    p = load().then(
      (module) => {
        loaded.set(id, module.default);
        inflight.delete(id);
        return module.default;
      },
      // A missing chunk is the same as no spec: no door and no inside scenes.
      // Treat it as settled so the readable exercise is not held hostage.
      () => {
        failed.add(id);
        inflight.delete(id);
        return null;
      },
    );
    inflight.set(id, p);
  }
  return p;
}

export function prefetchViz(id: string): void {
  if (!isVizSettled(id)) void ensureViz(id);
}

function initialState(id: string): InternalVizState {
  const spec = getCachedViz(id);
  if (spec !== null) return { id, spec, loading: false };
  if (!hasViz(id) || failed.has(id)) return { id, spec: null, loading: false };
  return { id, spec: null, loading: true };
}

// One lazy spec chunk per exercise. Returns the synchronous cached/static spec
// on the very first render whenever available, and never returns a previous
// id's spec while switching to a new id.
export function useVizSpec(id: string): VizSpecState {
  const [state, setState] = useState<InternalVizState>(() => initialState(id));

  useEffect(() => {
    const spec = getCachedViz(id);
    if (spec !== null || !hasViz(id) || failed.has(id)) {
      setState({ id, spec, loading: false });
      return undefined;
    }

    setState({ id, spec: null, loading: true });
    let live = true;
    ensureViz(id).then((resolved) => {
      if (live) setState({ id, spec: resolved, loading: false });
    });
    return () => {
      live = false;
    };
  }, [id]);

  const current = state.id === id ? state : initialState(id);
  return { spec: current.spec, loading: current.loading };
}
