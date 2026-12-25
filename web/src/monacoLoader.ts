// Tiny zero-Monaco loader so the initial bundle stays small and exercises can
// show a synchronous preview while the editor chunk downloads in parallel.
export type Monaco = typeof import("monaco-editor/editor");

export const monoFont = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

let loaded: Monaco | null = null;
let inflight: Promise<Monaco> | null = null;

export function getLoadedMonaco(): Monaco | null {
  return loaded;
}

export function loadMonaco(): Promise<Monaco> {
  if (loaded !== null) return Promise.resolve(loaded);
  if (!inflight) {
    inflight = import("./monaco.ts").then(
      async (mod) => {
        if (typeof document !== "undefined" && typeof document.fonts?.load === "function") {
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            document.fonts.load('16px "codicon"', "\ueab6").catch(() => {}),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 1800);
            }),
          ]);
          clearTimeout(timer);
        }
        loaded = mod.monaco;
        return mod.monaco;
      },
      (err) => {
        inflight = null;
        throw err;
      },
    );
  }
  return inflight;
}

export function preloadMonaco(): void {
  void loadMonaco().catch(() => {});
}
