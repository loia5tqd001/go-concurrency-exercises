# Architecture

Go Concurrency Exercises is a zero-backend learning platform for Go 1.25.6.
It compiles, links, formats, runs, benchmarks, traces, and visualises 43
concurrency exercises inside a static browser tab.

```mermaid
flowchart LR
  HEAD["Git HEAD (43 Go pkgs)"] --> GEN["web/tools/gen"]
  DOCS["Working-tree Markdown"] --> GEN
  GO["Go 1.25.6 stdlib"] --> ASSETS["web/tools/goassets"]
  GEN --> STATIC["Static site (Vercel)"]
  ASSETS --> STATIC
  STATIC --> UI["React + Monaco + SVG"]
  UI --> TC["Toolchain Worker<br/>(compile, link, gofmt WASM)"]
  TC --> RUN["Runner Worker<br/>(MemFS + deadlock watchdog)"]
  RUN --> OUT["Console + -benchmem"]
  RUN --> TRACE["TS tracev2 decoder<br/>(SVG goroutine timeline)"]
  SPECS["43 viz specs"] --> SIM["sim.ts virtual-clock scheduler"]
  SIM --> GRAPH["Interactive SVG graph"]
```

## 1. Client-side Go 1.25 toolchain in WebAssembly

`web/tools/goassets/main.go` builds `cmd/compile`, `cmd/link`, and a small
`go/format` wrapper for `GOOS=js GOARCH=wasm`. It also packs precompiled
stdlib archives into one content-hashed `GOPKGS1` bundle:

```
"GOPKGS1\n" | uint32 LE header length | JSON [{path, size}...] | .a bytes...
```

All assets are gzipped and decompressed client-side with
`DecompressionStream`, so hosting does not depend on CDN compression headers.

### Why `MemFS` defers every callback

Go's `GOOS=js` filesystem layer (`syscall/fs_js.go`) calls a Node-style
`globalThis.fs` object. Calling a callback synchronously inside `MemFS`
re-enters the Go runtime mid-call, letting another goroutine run and exit
while `wasm_exec.js` still expects the instance to exist.

Every callback in [`web/src/runner/memfs.ts`](../web/src/runner/memfs.ts)
therefore runs on a later microtask via `queueMicrotask`.

### Deadlock detection inside a Web Worker

Under Node, `go_js_wasm_exec` detects *"all goroutines are asleep"* when
the process exits with an empty event loop. A Web Worker never exits.

[`web/src/runner/go.ts`](../web/src/runner/go.ts) installs a lightweight
interval watchdog that checks `go._scheduledTimeouts.size`. If Go has
yielded to the event loop with zero active timers across two consecutive
ticks, it triggers `go._pendingEvent = { id: 0 }; go._resume()`, producing
Go's native deadlock diagnostic.

### Hard isolation per run

Compilation lives in one long-lived Toolchain Worker
([`toolchain.worker.ts`](../web/src/runner/toolchain.worker.ts)). Execution
runs inside a brand-new Runner Worker
([`runner.worker.ts`](../web/src/runner/runner.worker.ts)) created for each
run and terminated afterwards. Clicking **Stop** always kills even a tight
infinite loop.

## 2. Live Go 1.25 `runtime/trace` timeline in pure TypeScript

Passing `-test.trace=/tmp/trace.out` makes the Go test binary inside WASM
emit a real Go 1.25 `tracev2` binary file into `MemFS`. Shipping
`cmd/trace` as WebAssembly would add roughly 5 MB gzipped.

Instead, [`web/src/runner/traceParser.ts`](../web/src/runner/traceParser.ts)
decodes the Go 1.25 `tracev2` wire format directly in TypeScript:

- Matches Go 1.25's exact opcode table (including `EvSync`, `EvClockSnapshot`,
  `EvGoStatusStack`, `EvGoSwitch`, `EvExperimentalBatch`, and AllocFree
  experimental events) so unknown or metadata events never desync the stream.
- Handles truncated mid-batch traces gracefully when a test panics, deadlocks,
  or gets stopped early.
- **Clamped browser clock fix:** Without COOP/COEP headers, browsers clamp
  `performance.now()` to 100 µs. Ordering events by `(generation, seq, ts)`
  prevents causal transitions (`GoCreate → GoStart → GoBlock → GoUnblock`)
  from inverting when timestamps tie.
- Renders interactive SVG swimlanes in
  [`TracePanel.tsx`](../web/src/components/TracePanel.tsx) with clickable
  `file:line` links that jump straight to the line in Monaco.

## 3. Virtual-clock concurrency visualiser (43/43)

Version 1 of the visualiser used hand-authored step keyframes. Authors
became manual schedulers and repeatedly produced frames showing states Go
would never enter. See [`docs/visualiser-design.md`](visualiser-design.md)
for the full redesign record.

Version 2 treats every exercise spec (`web/src/viz/specs/<id>.ts`) as a
small Go program:

- Each goroutine node is a JavaScript generator yielding one operation per
  Go statement (`send`, `recv`, `select`, `lock`, `condWait`, `work`, ...).
- [`web/src/viz/engine/sim.ts`](../web/src/viz/engine/sim.ts) executes the
  programs on a virtual clock using Go's channel, `select`, `WaitGroup`,
  `Mutex`, `Cond`, `Timer`, and `Context` rules.
- Where Go guarantees no order (ready `select` cases, simultaneous wake-ups,
  mutex waiters), a seeded RNG chooses an order.
- `npm run check-visuals` executes **every scene across 12 random seeds and
  every knob setting**, checks code excerpts verbatim against `git HEAD` or
  `solutions/`, blocks solution-only words on Problem tabs, and verifies
  layout scale at 300 px and 640 px.

## 4. Go 1.25 `testing/synctest` lessons

Exercises across this repo use Go 1.25's `testing/synctest` fake clock for
fast, deterministic timing tests. Three real-world rules surfaced:

1. **Blocked `sync.Mutex.Lock()` is not durably blocked** in Go 1.25
   `synctest`. Tests that prove mutex blocking (like `23-sharded-cache`) stay
   on the real clock with wide margins.
2. **Channels cannot cross bubbles.** A channel cached inside a global map
   from one `synctest.Test` bubble panics if read from another bubble (see
   `17-future-promise`).
3. **Hanging scaffolds panic the whole binary.** A goroutine that never
   returns inside a bubble triggers a fatal deadlock panic instead of a
   single failing test. Tests that expose deadlocks or endless loops guard
   waits with a real-clock `select` + `time.After`.

## 5. Zero-backend share links

[`web/src/share.ts`](../web/src/share.ts) compresses `main.go` with
`CompressionStream("deflate-raw")` into a URL fragment (`#code=v1:...`),
falling back to base64url (`v0:`) when unavailable. Opening a shared link
displays a non-destructive banner so `localStorage` is never overwritten
without user consent.

## 6. Automated invariants and CI gates

Every push runs [`.github/workflows/check.yml`](../.github/workflows/check.yml):

| Gate | Command | What it proves |
| --- | --- | --- |
| Static lint | `go run ./tools/check lint -src=head` | Layout, `gofmt`, no browser-banned imports, 20-word comment style, overview/generated sync, README diagram pins |
| Scaffolds fail | `go run ./tools/check scaffolds -src=head -runs=3` | All 43 committed scaffolds compile, pass `go vet`, and fail their tests fast (no accidentally committed solution) |
| Solutions pass | `go run ./tools/check solutions -src=head` | All 43 worked reference solutions in `solutions/*.md` assemble against `HEAD` and pass `go test -race` |
| Visualiser checks | `cd web && npm run check-visuals` | All 43 specs satisfy provenance, spoiler, budget, layout, and 12-seed determinism rules |
| Web unit tests | `cd web && npm run test-web` | Scheduler rules, planted faults, `traceParser`, `share`, storage keys, language audit, folding |
| Layout & progress | `cd web && npm run check-layout` | Skeleton and loaded workspace geometry match pixel-for-pixel; saved progress survives reload |
| WASM smoke | `cd web && npm run smoke` | All 43 scaffolds, `-benchmem` benchmark probe, and `runtime/trace` capture probe work in WASM |

## 7. Protecting local solutions

The committed `main.go` files are always the broken scaffolds. Maintainers
often keep solved `main.go` files uncommitted in their working tree.
Both [`web/tools/gen/main.go`](../web/tools/gen/main.go) and
[`tools/check`](../tools/check/main.go) read Go code from `git HEAD` (or the
git index during pre-commit), so local solved files can never be published
or committed by accident.
