# Running the Real Go 1.25 Compiler, Linker, and Execution Tracer in a Static Browser Tab

> Draft engineering write-up ready to publish on a personal blog, Dev.to, Hacker News (Show HN), or `r/golang`.

Most interactive coding sites spin up containers on a backend server just to run `go test`.
I wanted **Go Concurrency Exercises** — 43 hands-on problems from fan-out and singleflight to batch collectors and CAS — to run **with zero backend** on static hosting.

Live demo: **https://go-ce.vercel.app/**  
Source: **https://github.com/loia5tqd001/go-concurrency-exercises**

Here are the four hardest engineering problems that made it work.

---

## 1. Packing `cmd/compile` + `cmd/link` into WebAssembly (and two subtle traps)

Go already compiles itself to `GOOS=js GOARCH=wasm`. The trick is running the same two-step pipeline `go test` uses:

1. Compile the exercise package into `_pkg_.a` with `compile.wasm`.
2. Compile a generated `_testmain.go` into `_testmain.a`.
3. Link both against precompiled stdlib archives into a fresh `.wasm` test binary with `link.wasm`.
4. Run that binary inside a disposable Web Worker so clicking **Stop** kills even an infinite loop.

To avoid dozens of tiny HTTP requests, `goassets` bundles every stdlib `.a` file behind a tiny binary header:

```
"GOPKGS1\n" | uint32 LE headerLen | JSON [{path, size}...] | archive bytes...
```

### Trap #1: Synchronous filesystem callbacks crash Go WASM

Go's `GOOS=js` port calls a Node-style `globalThis.fs` object. If an in-memory filesystem invokes a callback synchronously, it re-enters the Go runtime before the current JS call unwinds. Another goroutine can then exit the program and tear down the instance while `wasm_exec.js` is still on the stack.

The fix is one line in `MemFS`:

```ts
function reply<T>(cb: Callback<T>, err: Error | null, result?: T): void {
  queueMicrotask(() => cb(err, result));
}
```

### Trap #2: Web Workers never exit, so Go never detects deadlocks

Under Node, Go prints `fatal error: all goroutines are asleep - deadlock!` when the event loop empties. Inside a Web Worker, the event loop stays open forever.

Our runner watches `go._scheduledTimeouts.size` on an interval. When Go has yielded to the event loop with zero scheduled timers for two consecutive ticks, we trigger `go._pendingEvent = { id: 0 }; go._resume()`, and the Go runtime prints its real deadlock report.

---

## 2. Parsing Go 1.25 `runtime/trace` in pure TypeScript (0 extra WASM bytes)

Because the test binary runs real Go, passing `-test.trace=/tmp/trace.out` already works!
Building `cmd/trace` for `js/wasm` would have added ~5 MB gzipped just to view a goroutine timeline.

Instead, I wrote a ~400-line pure-TypeScript decoder for Go 1.25's `tracev2` wire format (`web/src/runner/traceParser.ts`):

- Matches every opcode in Go 1.25's `src/internal/trace/tracev2/events.go` (including `EvSync`, `EvClockSnapshot`, `EvExperimentalBatch`, and AllocFree experimental events) so nothing desyncs.
- Handles partial/truncated traces gracefully when a test panics, deadlocks, or gets stopped mid-run.
- Preserves causal ordering under browser timer clamping: without COOP/COEP headers, `performance.now()` rounds to 100 µs, so sorting purely by timestamp can flip `GoCreate` after `GoStart`. Sorting by `(generation, seq, ts)` keeps every timeline causally sound.

Click **Trace** on any exercise to inspect real goroutine swimlanes, wait reasons (`chan receive`, `sleep`, `sync.WaitGroup.Wait`), and jump straight to the source line in Monaco.

---

## 3. Why I threw away v1 of the concurrency visualiser

My first visualiser let authors hand-script animation keyframes. That made authors act as the Go scheduler — and bugs kept sneaking in (a channel showing the wrong state for its timestamp, or a lock released a step too late).

In v2, every exercise spec is a small Go program written with JavaScript generators:

```ts
worker: goroutine({
  label: "worker",
  pos: [1, 1],
  count: 10,
  spawned: true,
  program: function* ({ i }) {
    yield work(150, "ProcessImage");
    yield put("thumbnails", i, `t${i + 1}`);
    yield done("wg");
  },
})
```

A virtual-clock scheduler (`sim.ts`) executes those generators under Go's rules for channels, `select`, `sync.Mutex`, `sync.Cond`, `sync.WaitGroup`, `time.Timer`, and `context.Context`. Where Go guarantees no order, a seeded RNG picks one — and CI verifies **all 43 specs across 12 random seeds** plus every knob setting.

---

## 4. Proving both broken scaffolds AND worked solutions never rot

Educational repos quietly break all the time: a test gets tightened and breaks a solution doc, or someone accidentally commits a solved `main.go`.

CI runs two symmetric Go gates on every push:

- `go run ./tools/check scaffolds -src=head -runs=3` proves **all 43 committed scaffolds build and fail their tests fast**.
- `go run ./tools/check solutions -src=head` extracts **all 43 reference solutions** directly from `solutions/*.md` (splicing snippets via `go/ast` and reconciling imports) and runs **`go test -race`**.

Add in WASM smoke tests (43 scaffolds + `-benchmem` probe + `runtime/trace` probe) and headless Chrome pixel checks across light/dark modes, and every commit stays honest.

---

## Try it yourself

- Live site: https://go-ce.vercel.app/
- Source & architecture docs: https://github.com/loia5tqd001/go-concurrency-exercises/blob/main/docs/architecture.md
- If you want to practice Go 1.25 concurrency without installing anything, give `35-singleflight` or `36-batch-collector` a try!
