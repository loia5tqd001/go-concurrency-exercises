// Monaco with the full editor feature set but only the Go language, which
// keeps the bundle a fraction of monaco-editor's default.
import * as monaco from "monaco-editor/editor";
import "monaco-editor/features/register.all";
import "monaco-editor/languages/definitions/go/register";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { computeGoFoldRanges } from "./goFolding.ts";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// Register folding for both Go blocks and leading // comment headers so
// multi-line exercise banner comments can collapse cleanly.
monaco.languages.registerFoldingRangeProvider("go", {
  provideFoldingRanges(model) {
    return computeGoFoldRanges(model.getValue()).map((r) => ({
      start: r.start,
      end: r.end,
      kind: r.kind === "comment" ? monaco.languages.FoldingRangeKind.Comment : undefined,
    }));
  },
});

export { monaco };

export const monoFont = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
