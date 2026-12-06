# Batch Collector: A Reusable Batcher With a Deadline and a Real Shutdown

`Collector` in [main.go](./main.go) combines requests from many
concurrent callers. Each caller gets its own result, while the batch
API (`fn`) runs once per batch. Real batching clients work this way, such
as Kafka's `linger.ms`, Google Pub/Sub thresholds, and Segment's client:

```
Add(0) ─┐
Add(1) ─┼─▶ open batch ─▶ MaxBatchSize OR MaxWait ─▶ fn(batch)
Add(2) ─┘                                              │
            each caller gets its own Result ◀──────────┘
            fresh batch opens immediately for new Adds
```

Picture 30 goroutines that each need a shipping quote. The quoting API
accepts a slice and charges one full round trip per batch.

Grouping callers into one round trip cuts API overhead. When traffic
goes quiet, waiting callers still need answers within `MaxWait`, so a
batch fires on whichever limit hits first.

At shutdown, `Collector` stops new orders, flushes any queued partial
batch, and waits for active batches until `ctx` expires.

Today, `Collector` does not batch at all:

- `Add` calls `fn` inline with one request.
- `Config` fields (`MaxBatchSize`, `MaxWait`) are ignored.
- `Close` returns `nil` at once without flushing or stopping `Add`.

## Your task

Fix `Collector` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass:

- `Add(request int) <-chan Result` adds `request` to the open batch and
  returns its result channel immediately. Never run `fn` inline inside
  `Add` (`TestCollectorCloseRespectsContextDeadline` checks that `Add`
  never blocks on `fn`).
- `Add` is safe for concurrent callers until `Collector` closes.
- Fire a batch when it reaches `MaxBatchSize`, or when `MaxWait > 0`
  elapses since its first request (`MaxWait == 0` disables the deadline
  timer). Call `fn` once per batch with requests in arrival order, and
  deliver each caller's matching `Result` (or shared `err`).
- Open a fresh batch right when the previous batch fires, continuing
  across any number of batches.
- `Close(ctx) error` marks the collector closed so later `Add` calls
  immediately return a channel holding `Result{Err: ErrCollectorClosed}`.
  It flushes any queued requests as a final partial batch and waits for
  all started `fn` calls.
- If `ctx` expires before active `fn` calls finish, `Close` returns
  `ctx.Err()`. Keep those active `fn` calls running so waiting callers
  still receive their results (matching
  [`http.Server.Shutdown`](https://pkg.go.dev/net/http#Server.Shutdown)).
- Make `Close` safe for repeated calls and concurrent `Add` / `Close`.

Keep the signatures unchanged:

```go
func NewCollector(cfg Config, fn BatchFunc) *Collector
func (c *Collector) Add(request int) <-chan Result
func (c *Collector) Close(ctx context.Context) error
```

## The double-fire trap

A batch can fire from count, deadline timer, or `Close`. Only one
trigger may run `fn` for that batch. Here three paths race, not two:

```
Add hits MaxBatchSize ──┐
MaxWait timer fires   ──┼──▶ EXACTLY ONE fires fn for this batch
Close is called       ──┘
```

`time.Timer.Stop()` returns `false` if the callback already started, and
even returning `true` does not serialize against a running timer
callback. Guard "already fired" under the collector lock.

## Rolling to the next batch

Once a batch fires, new `Add` calls must fill a new batch right away.
Detach the fired batch from the collector so a slow stale timer can
never clear or fire a newer batch.

## Close under load

`Close` must know when every started batch has finished. Never let `Close`
observe zero in-flight batches while a newly detached batch has not yet
incremented `WaitGroup`. `TestCollectorCloseConcurrentWithAdd` forces
this race under `go test -race`.

## Test your solution

```
go test
go test -race
```
