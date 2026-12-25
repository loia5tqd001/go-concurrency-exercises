// Monaco trimmed to the Go editor features we actually use and loaded lazily
// via monacoLoader.ts so the initial bundle stays small.
import * as monaco from "monaco-editor/editor";
import "monaco-editor/features/codeEditor/register";
import "monaco-editor/features/codicon/register";
import "monaco-editor/features/folding/register";
import "monaco-editor/features/find/register";
import "monaco-editor/features/bracketMatching/register";
import "monaco-editor/features/comment/register";
import "monaco-editor/features/clipboard/register";
import "monaco-editor/features/contextmenu/register";
import "monaco-editor/features/cursorUndo/register";
import "monaco-editor/features/gotoError/register";
import "monaco-editor/features/gotoLine/register";
import "monaco-editor/features/hover/register";
import "monaco-editor/features/indentation/register";
import "monaco-editor/features/iPadShowKeyboard/register";
import "monaco-editor/features/lineSelection/register";
import "monaco-editor/features/linesOperations/register";
import "monaco-editor/features/multicursor/register";
import "monaco-editor/features/readOnlyMessage/register";
import "monaco-editor/features/smartSelect/register";
import "monaco-editor/features/suggest/register";
import "monaco-editor/features/toggleTabFocusMode/register";
import "monaco-editor/features/wordHighlighter/register";
import "monaco-editor/features/wordOperations/register";
import { conf as goConf, language as goLang } from "monaco-editor/languages/definitions/go/go";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { computeGoFoldRanges } from "./goFolding.ts";
import { getEffectiveTheme, onThemeChange } from "./theme.ts";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// Register Go synchronously so preview -> Monaco swaps never flash uncolored.
monaco.languages.register({ id: "go", extensions: [".go"], aliases: ["Go"] });
monaco.languages.setLanguageConfiguration("go", goConf);
monaco.languages.setMonarchTokensProvider("go", goLang);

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

const syncTheme = () => {
  monaco.editor.setTheme(getEffectiveTheme() === "dark" ? "vs-dark" : "vs");
};
syncTheme();
onThemeChange(syncTheme);

export { monaco };
