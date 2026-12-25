import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import type * as Monaco from "monaco-editor/editor";
import { ConsoleModel, type ConsoleAction } from "../console.ts";
import { modKey, packageDir, site, type Exercise, type ExerciseSummary } from "../data.ts";
import { leadingHeader } from "../goFolding.ts";
import { highlightGoLines } from "../goHighlight.ts";
import { getLoadedMonaco, loadMonaco, monoFont, type Monaco as MonacoModule } from "../monacoLoader.ts";
import { neighbours, type ExerciseScope } from "../recommended.ts";
import { goClient, runBinary, useToolchain, type RunHandle } from "../runner/client.ts";
import { benchArgv, testArgv, type BuildMode, type BuildRequest, type SourceFile } from "../runner/toolchain.ts";
import { parseGoTrace, type ParsedTrace } from "../runner/traceParser.ts";
import { decodeSharedCode, encodeSharedCode, hasSharedCodeHash } from "../share.ts";
import { clearCode, hash, loadCode, saveCode, type Status } from "../storage.ts";
import { navigate, routePath } from "../router.ts";
import { openDoor, specTestNames, todaySceneId } from "../viz/doorIntent.ts";
import type { VizSpec } from "../viz/engine/model.ts";
import { CheckIcon, CrossIcon, FormatIcon, InfoIcon, LockIcon, PlayIcon, ResetIcon, ShareIcon, StopIcon, TerminalIcon, TraceIcon } from "./icons.tsx";
import { LocalBanner } from "./LocalBanner.tsx";
import { paneFraction, Splitter } from "./Splitter.tsx";
import { TracePanel } from "./TracePanel.tsx";

type Busy = null | "test" | "run" | "build";
type TestState = "running" | "pass" | "fail";
export type OpenFile = (name: string, line?: number, col?: number) => void;

interface Props {
  summary: ExerciseSummary;
  exercise: Exercise;
  scope: ExerciseScope;
  onScopeChange: (scope: ExerciseScope) => void;
  status: Status | null;
  spec: VizSpec | null;
  onStatus: (status: Status | null) => void;
  // openFile is filled in by CodePane so the docs beside it can open files.
  openFile: RefObject<OpenFile>;
}

// One compiler diagnostic: "./main.go:12:5: undefined: x".
const diagnosticRe = /^(?:\.\/)?([\w.-]+\.go):(\d+):(\d+): (.*)$/;

export function CodePane({ summary, exercise, scope, onScopeChange, status, spec, onStatus, openFile }: Props) {
  const id = summary.id;
  const dir = packageDir(id);
  const files = exercise.files;
  const scaffold = files.find((f) => f.name === "main.go")!.content;
  const toolchain = useToolchain();
  const ready = toolchain.phase === "ready";

  const hostRef = useRef<HTMLDivElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const [monacoMod, setMonacoMod] = useState<MonacoModule | null>(() => getLoadedMonaco());
  const monacoRef = useRef<MonacoModule | null>(monacoMod);
  monacoRef.current = monacoMod;
  const [monacoReady, setMonacoReady] = useState(false);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const models = useRef(new Map<string, Monaco.editor.ITextModel>()).current;
  const viewStates = useRef(new Map<string, Monaco.editor.ICodeEditorViewState | null>()).current;
  const runRef = useRef<RunHandle | null>(null);
  const busyRef = useRef<Busy>(null);
  const consoleModel = useMemo(() => new ConsoleModel(), []);
  const statusRef = useRef(status);
  const onStatusRef = useRef(onStatus);
  const scopeRef = useRef(scope);
  const onScopeChangeRef = useRef(onScopeChange);
  statusRef.current = status;
  onStatusRef.current = onStatus;
  scopeRef.current = scope;
  onScopeChangeRef.current = onScopeChange;

  // The console shows a door link only when the spec names the failing test
  // and draws a Today scene (decision 5). ExerciseView resolves the lazy spec
  // once for both panes, after which this component only reads it.
  const vizLink = useMemo(() => {
    if (spec === null) return null;
    const scene = todaySceneId(spec);
    return scene === undefined ? null : { names: specTestNames(spec), scene };
  }, [spec]);
  // The console hooks are installed once, so they read the latest link
  // through a ref instead of a stale closure.
  const vizLinkRef = useRef(vizLink);
  vizLinkRef.current = vizLink;

  const openToday = () => {
    const link = vizLinkRef.current;
    if (link === null) return;
    // The door lives in the Problem tab. Navigating there first also covers
    // the Solution tab, where no door is mounted; the intent then waits for
    // the next door (doorIntent.ts).
    navigate(routePath({ id, tab: "problem" }));
    openDoor({ exercise: id, scene: link.scene, step: 0 });
  };

  const initialSaved = useMemo(() => loadCode(id), [id]);
  const hasShareHash = useMemo(() => hasSharedCodeHash(location.hash), []);
  const mainCodeRef = useRef<string>(initialSaved ? initialSaved.code : scaffold);
  const [mainPreview, setMainPreview] = useState<string>(mainCodeRef.current);
  const [sharePending, setSharePending] = useState(hasShareHash);
  const lastDiagnosticsRef = useRef<string>("");
  const pendingRevealRef = useRef<{ name: string; line?: number; col?: number } | null>(null);
  const [active, setActive] = useState("main.go");
  const [busy, setBusyState] = useState<Busy>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [errorFiles, setErrorFiles] = useState<Set<string>>(new Set());
  const [trace, setTrace] = useState<ParsedTrace | null>(null);
  const [consoleTab, setConsoleTab] = useState<"output" | "trace">("output");
  const [sharedBanner, setSharedBanner] = useState(false);
  const [shareLabel, setShareLabel] = useState("Share");
  const viewingSharedRef = useRef(false);
  const [stale, setStale] = useState(
    () => !!initialSaved && initialSaved.base !== hash(scaffold) && initialSaved.code !== scaffold,
  );

  const setBusy = (b: Busy) => {
    busyRef.current = b;
    setBusyState(b);
  };

  const sources = (): SourceFile[] =>
    files.map((f) => ({
      name: f.name,
      content: models.get(f.name)?.getValue() ?? (f.name === "main.go" ? mainCodeRef.current : f.content),
    }));

  const request = (mode: BuildMode): BuildRequest => ({
    mode,
    importPath: summary.importPath,
    dir,
    lang: site.lang,
    files: sources(),
    testMain: exercise.testMain,
  });

  const applyDiagnostics = (output: string) => {
    lastDiagnosticsRef.current = output;
    const m = monacoRef.current;
    const byFile = new Map<string, Monaco.editor.IMarkerData[]>();
    const errSet = new Set<string>();
    let last: Monaco.editor.IMarkerData | undefined;
    for (const line of output.split("\n")) {
      const match = diagnosticRe.exec(line);
      if (match && fileNames.has(match[1])) {
        errSet.add(match[1]);
        const model = models.get(match[1]);
        if (m && model) {
          const lineNumber = Math.min(Number(match[2]), model.getLineCount());
          const column = Number(match[3]);
          const word = model.getWordAtPosition({ lineNumber, column });
          last = {
            severity: m.MarkerSeverity.Error,
            message: match[4],
            startLineNumber: lineNumber,
            startColumn: column,
            endLineNumber: lineNumber,
            endColumn: word ? word.endColumn : column + 1,
            source: "go build",
          };
          byFile.set(match[1], [...(byFile.get(match[1]) ?? []), last]);
        } else {
          last = undefined;
        }
      } else if (last && line.startsWith("\t")) {
        // "have (...)" / "want (...)" continuation lines.
        last.message += "\n" + line.trim();
      } else {
        last = undefined;
      }
    }
    if (m) {
      for (const [name, model] of models) m.editor.setModelMarkers(model, "go", byFile.get(name) ?? []);
    }
    setErrorFiles(errSet);
  };

  // ---- live diagnostics: type-check the package shortly after each edit ----
  const check = useRef({ timer: undefined as ReturnType<typeof setTimeout> | undefined, inflight: false, again: false }).current;
  const runCheck = async () => {
    if (goClient().state.phase !== "ready") return;
    if (check.inflight) {
      check.again = true;
      return;
    }
    check.inflight = true;
    try {
      const res = await goClient().build(request("check"));
      if (!check.again) applyDiagnostics(res.ok ? "" : res.output);
    } catch {
      // A failed check only means no squiggles; runs report real errors.
    } finally {
      check.inflight = false;
      if (check.again) {
        check.again = false;
        runCheck();
      }
    }
  };

  // ---- actions ----
  const switchTo: OpenFile = (name, line, col) => {
    setActive(name);
    const editor = editorRef.current;
    const model = models.get(name);
    if (!editor || !model) {
      pendingRevealRef.current = { name, line, col };
      return;
    }
    const current = editor.getModel();
    if (current !== model) {
      const prev = [...models].find(([, m]) => m === current)?.[0];
      if (prev) viewStates.set(prev, editor.saveViewState());
      editor.setModel(model);
      const vs = viewStates.get(name);
      if (vs) editor.restoreViewState(vs);
      editor.updateOptions({ readOnly: !files.find((f) => f.name === name)?.editable });
    }
    if (line) {
      editor.revealLineInCenter(line);
      editor.setPosition({ lineNumber: line, column: col ?? 1 });
    }
    editor.focus();
  };
  openFile.current = switchTo;

  const runTests = async (only?: string, captureTrace = false) => {
    if (busyRef.current) return;
    if (summary.unsupported) return buildOnly();
    setBusy("test");
    setConsoleTab("output");
    if (!captureTrace) setTrace(null);
    consoleModel.clear();
    consoleModel.command(`go test -v${only ? ` -run '^${only}$'` : ""}${captureTrace ? " -trace=trace.out" : ""} ./${id}`);
    setTests((prev) => (only ? { ...prev, [only]: "running" } : {}));
    try {
      const req = request("test");
      const res = await goClient().build(req);
      applyDiagnostics(res.ok ? "" : res.output);
      if (!res.ok || !res.binary) {
        consoleModel.write(res.output, 2);
        consoleModel.note(`FAIL\t${summary.importPath} [build failed]`, "fail");
        setTests({});
        if (!only) onStatus("failed");
        return;
      }
      const tracePath = captureTrace ? "/tmp/trace.out" : undefined;
      const argv = testArgv(id, only, tracePath);
      const started = performance.now();
      let captured: Uint8Array | undefined;
      const handle = runBinary(
        res.binary,
        { argv, dir, files: req.files, tracePath },
        (text, fd) => consoleModel.write(text, fd),
        captureTrace ? (bytes) => { captured = bytes; } : undefined,
      );
      runRef.current = handle;
      const code = await handle.exited;
      runRef.current = null;
      if (captureTrace) {
        if (captured && captured.byteLength > 0) {
          setTrace(parseGoTrace(captured));
          setConsoleTab("trace");
        } else {
          setTrace(null);
          consoleModel.note("No trace data was captured for this run.", "dim");
        }
      }
      const secs = ((performance.now() - started) / 1000).toFixed(3);
      if (code === "stopped") {
        consoleModel.note("stopped", "fail");
        setTests((prev) => Object.fromEntries(Object.entries(prev).filter(([, s]) => s !== "running")));
      } else if (code === 0) {
        if (!only) {
          onStatus("passed");
          const nav = neighbours(site.exercises, id, scopeRef.current);
          const actions: ConsoleAction[] = [
            { label: "Compare solution ▸", run: () => navigate(routePath({ id, tab: "solution" })) },
          ];
          if (nav.next) {
            const nextId = nav.next.id;
            const shortTitle = nav.next.title.split(":")[0] ?? nav.next.title;
            actions.push({
              label: `Next: ${nav.next.number}. ${shortTitle} →`,
              run: () => navigate(routePath({ id: nextId, tab: "problem" })),
            });
          } else if (scopeRef.current === "recommended") {
            actions.push({
              label: "Browse all exercises →",
              run: () => {
                onScopeChangeRef.current("all");
                navigate("/");
              },
            });
          }
          consoleModel.note(`ok  \t${summary.importPath}\t${secs}s`, "pass", actions);
          consoleModel.note(`The browser has no race detector. Before you call it solved, also run: go test -race ./${id}`, "dim");
        } else {
          consoleModel.note(`ok  \t${summary.importPath}\t${secs}s`, "pass");
        }
      } else {
        consoleModel.note(`FAIL\t${summary.importPath}\t${secs}s`, "fail");
        if (!only) onStatus("failed");
      }
    } catch (err) {
      consoleModel.note(String(err), "fail");
    } finally {
      setBusy(null);
    }
  };

  const runBenchmarks = async () => {
    if (busyRef.current || summary.unsupported) return;
    setBusy("test");
    setConsoleTab("output");
    setTrace(null);
    consoleModel.clear();
    consoleModel.command(`go test -run '^$' -bench . -benchmem -benchtime 200ms ./${id}`);
    try {
      const req = request("test");
      const res = await goClient().build(req);
      applyDiagnostics(res.ok ? "" : res.output);
      if (!res.ok || !res.binary) {
        consoleModel.write(res.output, 2);
        consoleModel.note(`FAIL\t${summary.importPath} [build failed]`, "fail");
        return;
      }
      const handle = runBinary(res.binary, { argv: benchArgv(id), dir, files: req.files }, (text, fd) => consoleModel.write(text, fd));
      runRef.current = handle;
      const code = await handle.exited;
      runRef.current = null;
      if (code === "stopped") consoleModel.note("stopped", "fail");
      else if (code === 0) consoleModel.note("Benchmarks run on 1 browser thread (GOMAXPROCS=1). Run locally for multi-core scaling.", "dim");
      else consoleModel.note(`FAIL\t${summary.importPath} (exit ${code})`, "fail");
    } catch (err) {
      consoleModel.note(String(err), "fail");
    } finally {
      setBusy(null);
    }
  };

  const runMain = async () => {
    if (busyRef.current) return;
    setBusy("run");
    consoleModel.clear();
    consoleModel.command(`go run ./${id}`);
    try {
      const req = request("run");
      const res = await goClient().build(req);
      applyDiagnostics(res.ok ? "" : res.output);
      if (!res.ok || !res.binary) {
        consoleModel.write(res.output, 2);
        return;
      }
      const handle = runBinary(res.binary, { argv: [id], dir, files: req.files }, (text, fd) => consoleModel.write(text, fd));
      runRef.current = handle;
      const code = await handle.exited;
      runRef.current = null;
      if (code === "stopped") consoleModel.note("stopped", "fail");
      else if (code !== 0) consoleModel.note(`exit status ${code}`, "fail");
    } catch (err) {
      consoleModel.note(String(err), "fail");
    } finally {
      setBusy(null);
    }
  };

  const buildOnly = async () => {
    if (busyRef.current) return;
    setBusy("build");
    consoleModel.clear();
    consoleModel.command(`go test -c -o /dev/null ./${id}`);
    try {
      const res = await goClient().build(request("check"));
      applyDiagnostics(res.ok ? "" : res.output);
      if (res.ok) {
        consoleModel.note("The package and its tests compile.", "pass");
        consoleModel.note(`Run the tests locally: go test -race ./${id}`, "dim");
      } else {
        consoleModel.write(res.output, 2);
      }
    } finally {
      setBusy(null);
    }
  };

  const stop = () => runRef.current?.stop();

  const format = async () => {
    const editor = editorRef.current;
    const model = models.get("main.go");
    if (!editor || !model || busyRef.current) return;
    setBusy("build");
    const src = model.getValue();
    try {
      const res = await goClient().format(src);
      // Skip if the code changed while gofmt ran, or if it does not parse.
      if (res.output !== undefined && res.output !== src && model.getValue() === src) {
        const selection = editor.getModel() === model ? editor.getSelection() : null;
        model.pushEditOperations([], [{ range: model.getFullModelRange(), text: res.output }], () => null);
        model.pushStackElement();
        if (selection) editor.setSelection(selection);
      }
    } catch {
      // Formatting is a convenience; the code is saved either way.
    } finally {
      setBusy(null);
    }
    saveCode(id, model.getValue(), scaffold);
  };

  const replaceMain = (text: string) => {
    mainCodeRef.current = text;
    setMainPreview(text);
    const model = models.get("main.go");
    if (!model) return;
    // An edit instead of setValue keeps the reset undoable.
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
    model.pushStackElement();
  };

  const reset = () => {
    if (!confirm("Reset main.go to the original exercise? Your code for this exercise will be lost (Undo still works until you leave the page).")) return;
    replaceMain(scaffold);
    clearCode(id);
    onStatus(null);
    setStale(false);
    setTests({});
    switchTo("main.go");
  };

  const keepMine = () => {
    const text = models.get("main.go")?.getValue() ?? mainCodeRef.current;
    saveCode(id, text, scaffold);
    setStale(false);
  };

  const shareCode = async () => {
    const text = models.get("main.go")?.getValue() ?? mainCodeRef.current;
    try {
      const hashPart = await encodeSharedCode(text);
      const url = `${location.origin}/${id}${hashPart}`;
      history.replaceState(null, "", `/${id}${hashPart}`);
      await navigator.clipboard?.writeText(url);
      setShareLabel("Copied");
      setTimeout(() => setShareLabel("Share"), 2000);
    } catch {
      setShareLabel("Failed");
      setTimeout(() => setShareLabel("Share"), 2000);
    }
  };

  const keepShared = () => {
    const text = models.get("main.go")?.getValue() ?? mainCodeRef.current;
    viewingSharedRef.current = false;
    setSharedBanner(false);
    saveCode(id, text, scaffold);
    history.replaceState(null, "", location.pathname);
  };

  const restoreSaved = () => {
    viewingSharedRef.current = false;
    setSharedBanner(false);
    const saved = loadCode(id);
    replaceMain(saved ? saved.code : scaffold);
    history.replaceState(null, "", location.pathname);
  };

  // The editor and the keyboard shortcuts call actions through a ref, so they
  // always reach the latest render's closures.
  const actions = useRef({ runTests, runMain, format, stop });
  actions.current = { runTests, runMain, format, stop };

  // ---- load Monaco lazily on cold exercise visits ----
  useEffect(() => {
    if (monacoMod !== null) return undefined;
    let live = true;
    loadMonaco().then(
      (mod) => {
        if (live) setMonacoMod(mod);
      },
      () => {
        // Preview remains readable if the editor chunk fails to load.
      },
    );
    return () => {
      live = false;
    };
  }, [monacoMod]);

  // Global shortcuts work even before Monaco finishes downloading.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || hostRef.current?.contains(e.target as Node)) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) actions.current.runMain();
        else actions.current.runTests();
      } else if (e.key === "s") {
        e.preventDefault();
        actions.current.format();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // ---- editor lifecycle ----
  useLayoutEffect(() => {
    if (!monacoMod || !hostRef.current) return undefined;
    monacoRef.current = monacoMod;
    for (const f of files) {
      const content = f.name === "main.go" ? mainCodeRef.current : f.content;
      models.set(f.name, monacoMod.editor.createModel(content, "go", monacoMod.Uri.file(`${dir}/${f.name}`)));
    }
    const editor = monacoMod.editor.create(hostRef.current, {
      model: models.get("main.go"),
      automaticLayout: true,
      fontFamily: monoFont,
      fontSize: 13,
      lineHeight: 20,
      tabSize: 4,
      insertSpaces: false,
      detectIndentation: false,
      glyphMargin: false,
      lineNumbersMinChars: 5,
      lineDecorationsWidth: 10,
      folding: true,
      showFoldingControls: "mouseover",
      bracketPairColorization: { enabled: false },
      guides: { indentation: false },
      renderLineHighlightOnlyWhenFocus: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 10, bottom: 10 },
      fixedOverflowWidgets: true,
      stickyScroll: { enabled: false },
      readOnlyMessage: { value: "Only **main.go** is yours to edit; the other files define the exercise." },
    });
    editorRef.current = editor;

    editor.addCommand(monacoMod.KeyMod.CtrlCmd | monacoMod.KeyCode.Enter, () => actions.current.runTests());
    editor.addCommand(monacoMod.KeyMod.CtrlCmd | monacoMod.KeyMod.Shift | monacoMod.KeyCode.Enter, () => actions.current.runMain());
    editor.addCommand(monacoMod.KeyMod.CtrlCmd | monacoMod.KeyCode.KeyS, () => actions.current.format());

    const main = models.get("main.go")!;
    const header = !initialSaved && !viewingSharedRef.current && !hasShareHash ? leadingHeader(main.getValue()) : null;
    if (header !== null) {
      const state = editor.saveViewState();
      if (state) {
        state.contributionsState["editor.contrib.folding"] = {
          collapsedRegions: [{ startLineNumber: header.start, endLineNumber: header.end, isCollapsed: true }],
          lineCount: main.getLineCount(),
          provider: "syntax",
        };
        editor.restoreViewState(state);
      }
    }

    if (pendingRevealRef.current) {
      const { name, line, col } = pendingRevealRef.current;
      pendingRevealRef.current = null;
      const targetModel = models.get(name);
      if (targetModel && targetModel !== main) {
        viewStates.set("main.go", editor.saveViewState());
        editor.setModel(targetModel);
        editor.updateOptions({ readOnly: !files.find((f) => f.name === name)?.editable });
        setActive(name);
      }
      if (line) {
        editor.revealLineInCenter(line);
        editor.setPosition({ lineNumber: line, column: col ?? 1 });
      }
    }

    if (lastDiagnosticsRef.current) applyDiagnostics(lastDiagnosticsRef.current);
    // Tokenize the initial viewport synchronously (including when restoreViewState
    // was skipped) and paint before unmounting EditorPreview to avoid blank flashes.
    editor.handleInitialized?.();
    editor.render(true);
    setMonacoReady(true);

    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const sub = main.onDidChangeContent(() => {
      mainCodeRef.current = main.getValue();
      if (statusRef.current !== null) {
        statusRef.current = null;
        onStatusRef.current(null);
      }
      clearTimeout(saveTimer);
      if (viewingSharedRef.current) return;
      saveTimer = setTimeout(() => {
        saveTimer = undefined;
        saveCode(id, main.getValue(), scaffold);
      }, 300);
      clearTimeout(check.timer);
      check.timer = setTimeout(runCheck, 500);
    });

    return () => {
      if (saveTimer !== undefined && !viewingSharedRef.current) saveCode(id, main.getValue(), scaffold);
      clearTimeout(check.timer);
      sub.dispose();
      runRef.current?.stop();
      editor.dispose();
      for (const m of models.values()) m.dispose();
      models.clear();
      editorRef.current = null;
      setMonacoReady(false);
    };
  }, [monacoMod]);

  // Decode a #code=... link into the editor without overwriting localStorage.
  useEffect(() => {
    if (!hasShareHash) return;
    let live = true;
    decodeSharedCode(location.hash).then(
      (decoded) => {
        if (!live) return;
        setSharePending(false);
        if (decoded === null) return;
        mainCodeRef.current = decoded;
        setMainPreview(decoded);
        viewingSharedRef.current = true;
        setSharedBanner(true);
        setStale(false);
        const model = models.get("main.go");
        if (model) {
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: decoded }], () => null);
          model.pushStackElement();
        }
      },
      () => {
        if (live) setSharePending(false);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  // Type-check once the toolchain is ready, so saved code shows its errors.
  useEffect(() => {
    if (ready) runCheck();
  }, [ready]);

  // ---- console wiring ----
  useEffect(() => {
    consoleModel.files = new Set(files.map((f) => f.name));
    consoleModel.hooks = {
      onLocation: (file, line, col) => openFile.current(file, line, col),
      onLine: (text) => {
        const run = /^=== RUN\s+([^/\s]+)$/.exec(text);
        if (run) return setTests((prev) => ({ ...prev, [run[1]]: "running" }));
        const done = /^--- (PASS|FAIL): ([^/\s]+) /.exec(text);
        if (done) setTests((prev) => ({ ...prev, [done[2]]: done[1] === "PASS" ? "pass" : "fail" }));
      },
      // A failing test earns a link only when its full name is in a tests row
      // of the spec. The door is a sibling, so the click announces the intent
      // rather than reaching into the doc pane.
      seeWhy: (test) => {
        const link = vizLinkRef.current;
        if (link === null || !link.names.has(test)) return null;
        return openToday;
      },
    };
    consoleModel.clear();
  }, []);

  // ExerciseWorkspace mounts only after both exercise JSON and its lazy viz
  // spec settle, so the greeting can check vizLink right away. Writing only
  // into an empty console makes the effect safe to re-run.
  useEffect(() => {
    if (!consoleModel.empty) return;
    if (summary.unsupported) {
      const action = vizLink === null ? undefined : { label: "Watch the animation", run: openToday };
      consoleModel.note(`The browser cannot run these tests. ${summary.unsupported}.`, "err", action);
      consoleModel.note(`Press ${modKey}+Enter to build the code. Then run go test -race ./${id} on your computer.`, "dim");
    } else {
      consoleModel.note(`Press ${modKey}+Enter to run the tests (go test -v), or ${modKey}+Shift+Enter to run main().`, "dim");
    }
  }, [spec]);

  const loadingLabel =
    toolchain.phase === "loading"
      ? `Loading ${toolchain.total ? Math.floor((toolchain.loaded / toolchain.total) * 100) : 0}%`
      : toolchain.phase === "error"
        ? "Go failed to load"
        : null;
  const testNames = exercise.tests ?? [];
  const benchNames = exercise.benchmarks ?? [];
  const fileNames = useMemo(() => new Set(files.map((f) => f.name)), [files]);

  return (
    <section className="code-pane" aria-label="Code">
      <div className="code-toolbar">
        <div className="file-tabs" role="tablist" aria-label="Files">
          {files.map((f) => (
            <button
              key={f.name}
              id={`file-tab-${f.name}`}
              role="tab"
              aria-selected={active === f.name}
              aria-controls="code-editor"
              tabIndex={active === f.name ? 0 : -1}
              className={`file-tab${active === f.name ? " active" : ""}`}
              title={f.editable ? "Your solution goes here" : "Part of the exercise (read-only)"}
              onClick={() => switchTo(f.name)}
              onKeyDown={(event) => {
                const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
                if (!keys.includes(event.key)) return;
                event.preventDefault();
                const currentIndex = files.findIndex((file) => file.name === f.name);
                const nextIndex =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? files.length - 1
                      : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + files.length) % files.length;
                const nextName = files[nextIndex].name;
                switchTo(nextName);
                document.getElementById(`file-tab-${nextName}`)?.focus();
              }}
            >
              {f.name}
              {!f.editable && <LockIcon className="muted" />}
              {errorFiles.has(f.name) && <span className="err-dot" aria-label="has errors" />}
            </button>
          ))}
        </div>
        <div className="toolbar-actions">
          <button
            className="btn ghost share-btn"
            onClick={shareCode}
            aria-label="Share link to main.go"
            title="Copy a link with your code compressed in the URL"
          >
            <ShareIcon /> <span className="label">{shareLabel}</span>
          </button>
          <button
            className="btn ghost"
            onClick={format}
            disabled={!!busy || toolchain.phase === "error"}
            aria-label="Format main.go"
            title={`Format main.go with gofmt (${modKey}+S)`}
          >
            <FormatIcon /> <span className="label">Format</span>
          </button>
          <button className="btn ghost" onClick={reset} aria-label="Reset main.go" title="Reset main.go to the original exercise">
            <ResetIcon /> <span className="label">Reset</span>
          </button>
        </div>
      </div>

      <LocalBanner unsupported={summary.unsupported} />

      {sharedBanner && (
        <div className="banner" role="status">
          Viewing shared code. Your saved copy is unchanged.
          <button className="btn small" onClick={keepShared}>
            Keep this copy
          </button>
          <button className="btn small ghost" onClick={restoreSaved}>
            {loadCode(id) ? "Load my saved code" : "Reset to exercise"}
          </button>
        </div>
      )}

      {stale && (
        <div className="banner" role="status">
          This exercise changed since you saved your code.
          <button className="btn small" onClick={reset}>
            Use the new version
          </button>
          <button className="btn small ghost" onClick={keepMine}>
            Keep mine
          </button>
        </div>
      )}

      <div className="split-y" ref={splitRef} style={{ "--editor-frac": `${paneFraction("editor-frac", 0.62) * 100}%` } as CSSProperties}>
        <div className="editor-host" id="code-editor" role="tabpanel" aria-labelledby={`file-tab-${active}`}>
          <div className="editor-mount" ref={hostRef} />
          {!monacoReady && !sharePending && (
            <EditorPreview
              content={active === "main.go" ? mainPreview : (files.find((f) => f.name === active)?.content ?? "")}
              foldHeader={active === "main.go" && !initialSaved && !sharedBanner}
            />
          )}
        </div>
        <Splitter axis="y" target={splitRef} cssVar="--editor-frac" prefKey="editor-frac" min={0.15} max={0.85} />
        <div className="console">
          <div className="console-toolbar">
            {busy && busy !== "build" && toolchain.phase === "ready" ? (
              <button className="btn danger run-primary" onClick={stop}>
                <StopIcon /> Stop
              </button>
            ) : (
              <button
                className="btn primary run-primary"
                onClick={() => runTests()}
                disabled={!!busy || toolchain.phase === "error"}
                aria-label={summary.unsupported ? "Build only, tests require local Go" : undefined}
                title={summary.unsupported ? "Compile main.go and the tests" : `go test -v (${modKey}+Enter)`}
              >
                <PlayIcon /> {loadingLabel ?? (summary.unsupported ? "Build only" : "Run tests")}
                {!loadingLabel && <kbd>{modKey}↵</kbd>}
              </button>
            )}
            <button
              className="btn"
              onClick={runMain}
              disabled={!!busy || toolchain.phase === "error"}
              aria-label="Run main"
              title={`go run (${modKey}+Shift+Enter)`}
            >
              <TerminalIcon /> <span className="label">Run main</span>
            </button>
            {!summary.unsupported && (
              <button
                className="btn"
                onClick={() => runTests(undefined, true)}
                disabled={!!busy || toolchain.phase === "error"}
                aria-label="Run tests with execution trace"
                title="Capture a real Go runtime/trace goroutine timeline"
              >
                <TraceIcon /> <span className="label">Trace</span>
              </button>
            )}
            <span className="spacer" />
            <details className="runtime-info">
              <summary className="btn ghost" aria-label="Browser runtime">
                <InfoIcon /> <span className="label">Browser runtime</span>
              </summary>
              <div className="popover">
                <p>
                  <strong>Real Go {site.goVersion}.</strong> The Go compiler runs in this tab. Your code stays in this browser.
                  It starts when you first run or format code.
                </p>
                <p>
                  <strong>No race detector.</strong> The browser cannot run <code>-race</code>. Run{" "}
                  <code>go test -race ./{id}</code> on your computer.
                </p>
                <p>
                  <strong>One thread.</strong> <code>GOMAXPROCS</code> is 1. A goroutine runs until it blocks. A busy loop can stop the
                  other goroutines.
                </p>
                <p>
                  <strong>No processes or signals.</strong> <code>os/exec</code> and <code>os/signal</code> cannot work here.
                </p>
              </div>
            </details>
            <button className="btn ghost" onClick={() => consoleModel.clear()} title="Clear the output">
              Clear
            </button>
          </div>
          {(testNames.length > 0 || benchNames.length > 0) && !summary.unsupported && (
            <div className="test-strip" aria-label="Tests">
              {testNames.map((t) => (
                <button
                  key={t}
                  className={`chip ${tests[t] ?? "idle"}`}
                  onClick={() => runTests(t)}
                  disabled={!!busy || toolchain.phase === "error"}
                  title={`Run only ${t}`}
                >
                  <span className="chip-icon" aria-hidden="true">
                    {tests[t] === "pass" ? <CheckIcon width={12} height={12} /> : tests[t] === "fail" ? <CrossIcon width={12} height={12} /> : <span className="chip-dot" />}
                  </span>
                  {t.replace(/^Test/, "")}
                </button>
              ))}
              {benchNames.length > 0 && (
                <button
                  className="chip bench"
                  onClick={runBenchmarks}
                  disabled={!!busy || toolchain.phase === "error"}
                  title={`Run ${benchNames.length} benchmark(s) with -benchmem`}
                >
                  <PlayIcon width={11} height={11} />
                  Bench ({benchNames.length})
                </button>
              )}
            </div>
          )}
          {trace !== null && (
            <div className="console-views" role="tablist" aria-label="Console view">
              <button
                type="button"
                role="tab"
                aria-selected={consoleTab === "output"}
                className={`console-view-tab${consoleTab === "output" ? " active" : ""}`}
                onClick={() => setConsoleTab("output")}
              >
                Output
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={consoleTab === "trace"}
                className={`console-view-tab${consoleTab === "trace" ? " active" : ""}`}
                onClick={() => setConsoleTab("trace")}
              >
                Trace ({trace.summary.userGoroutines} G)
              </button>
            </div>
          )}
          <div
            className="console-output"
            hidden={trace !== null && consoleTab === "trace"}
            ref={consoleModel.attach}
            role="log"
            onClick={(e) => consoleModel.handleClick(e.target)}
          />
          {trace !== null && consoleTab === "trace" && (
            <TracePanel
              trace={trace}
              files={fileNames}
              onOpenLocation={(file, line) => switchTo(file, line, 1)}
            />
          )}
        </div>
      </div>
    </section>
  );
}

const digitWidthCache = new Map<number, number>();

// Mirrors Monaco's DomCharWidthReader (offsetWidth / 256 per digit) so the
// preview gutter matches Monaco across OS fonts, smoothing, and browser zoom.
function measureMaxDigitWidth(): number {
  if (typeof document === "undefined") return 7.8;
  const dpr = window.devicePixelRatio || 1;
  const cached = digitWidthCache.get(dpr);
  if (cached !== undefined) return cached;
  const container = document.createElement("div");
  container.style.cssText =
    `position:fixed;top:-50000px;left:0;visibility:hidden;pointer-events:none;` +
    `font-family:${monoFont};font-size:13px;line-height:20px;font-feature-settings:"liga" off,"calt" off;white-space:pre;`;
  const spans: HTMLSpanElement[] = [];
  for (let d = 0; d <= 9; d++) {
    const row = document.createElement("div");
    const span = document.createElement("span");
    span.textContent = String(d).repeat(256);
    row.appendChild(span);
    container.appendChild(row);
    spans.push(span);
  }
  document.body.appendChild(container);
  let max = 0;
  for (const span of spans) {
    max = Math.max(max, span.offsetWidth / 256);
  }
  container.remove();
  const result = max > 2 ? max : 7.8;
  digitWidthCache.set(dpr, result);
  return result;
}

function EditorPreview({ content, foldHeader }: { content: string; foldHeader: boolean }) {
  const preRef = useRef<HTMLPreElement>(null);
  const { rows, lineCount } = useMemo(() => {
    const lines = highlightGoLines(content, { monaco: true });
    const header = foldHeader ? leadingHeader(content) : null;
    const out: { num: number; html: string; folded: boolean }[] = [];
    for (let i = 0; i < lines.length && out.length < 60; i++) {
      const num = i + 1;
      if (header !== null && num > header.start && num <= header.end) continue;
      const isFolded = header !== null && num === header.start;
      out.push({ num, html: lines[i]!, folded: isFolded });
    }
    return { rows: out, lineCount: lines.length };
  }, [content, foldHeader]);

  useLayoutEffect(() => {
    const lnWidth = Math.round(Math.max(String(lineCount).length, 5) * measureMaxDigitWidth());
    preRef.current?.style.setProperty("--ep-ln-w", `${lnWidth}px`);
  }, [lineCount]);

  return (
    <pre className="editor-preview" ref={preRef} aria-hidden="true">
      {rows.map((row, idx) => (
        <div key={row.num} className={`ep-line${idx === 0 ? " is-active" : ""}${row.folded ? " is-folded" : ""}`}>
          <span className="ep-num">{row.num}</span>
          <span className="ep-fold">
            {row.folded && (
              <svg className="ep-fold-icon" width="18.2" height="18.2" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" clipRule="evenodd" d="M10.072 8.024L5.715 3.667l.618-.62L11 7.716v.618L6.333 13l-.618-.619 4.357-4.357z" />
              </svg>
            )}
          </span>
          <span className="ep-code">
            <span dangerouslySetInnerHTML={{ __html: row.html || " " }} />
            {row.folded && <span className="ep-ellipsis">{"\u22EF"}</span>}
          </span>
        </div>
      ))}
    </pre>
  );
}
