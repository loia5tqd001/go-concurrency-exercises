# Settle Once: CompareAndSwap Between a Timeout and a Completion

A request can settle in two ways: work finishes, or its deadline fires
first. `Responder` in [main.go](./main.go) must let only the first
outcome report. `Complete` and `Timeout` both call `notify` once per
request, even when the two paths race closely.

Today, both paths check a plain `bool` with no synchronization:

```go {2,5}
func (r *Responder) Complete(result string) bool {
	if r.settled {
		return false
	}
	r.settled = true
	r.notify("completed: " + result)
	return true
}
```

```
goroutine A (Complete): settled? false ─▶ settled = true ─▶ notify
goroutine B (Timeout):  settled? false ─▶ settled = true ─▶ notify
                         ▲ both read false: notify fires TWICE
```

`Complete` and `Timeout` both read `settled` as `false` before either
writes `true`. Both think they won and both call `notify`. In a real
server, this triggers `http: superfluous response.WriteHeader call` when
work and timeout write to the same response.

## Why this one is a genuine CAS problem

A plain counter (`atomic.AddInt64(&n, -1)` with `+1` undo) works only
when an update has a simple inverse. Once `notify` runs, nothing can
undo it. The state moves one way only: `pending → settled`.
`CompareAndSwap` installs a value only if nothing changed it first.

A result channel and one `select` do not fit here either. Exercises
[31](../31-serve-timeout-race) and [32](../32-fanout-deadline-race) use
one reader selecting between a channel and `ctx.Done()`. Here, `Complete`
and `Timeout` are two independent writers about to call `notify`. They
need one shared atomic claim.

### Why not `sync.Once`?

`once.Do(f)` runs `f` once, yet any losing caller entering `doSlow`
blocks on an internal mutex until the winner's `f` returns. A timeout
path must return fast without waiting behind a slow `notify`.
`CompareAndSwap` returns `false` right away.

## Your task

Fix `Responder` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass:

- Let only the first of `Complete` or `Timeout` invoke `notify`.
- Make the loser return `false` right away without calling `notify` or
  waiting on the winner.
- **No `sync.Mutex`, `sync.RWMutex`, or `sync.Map`.** Use a
  `CompareAndSwap` method from `sync/atomic` (such as `atomic.Bool` with
  `CompareAndSwap(false, true)`); [check_test.go](./check_test.go) AST-checks
  for `CompareAndSwap` specifically (not `Swap` or `Load`/`Store`).

```
won := settled.CompareAndSwap(false, true)
if won:  notify, return true
else:    already settled - return false without waiting
```

Keep these signatures unchanged:

```go
func NewResponder(notify func(outcome string)) *Responder
func (r *Responder) Complete(result string) bool
func (r *Responder) Timeout() bool
```

## A note on testing

Running `main()` in [main.go](./main.go) often prints `0/30 requests
settled more than once` even when broken, because the window is tiny:

- Plain `go test` runs hundreds of simultaneous contenders per round to
  trigger the race cleanly.
- Single-threaded browser runs (`GOMAXPROCS=1`) rarely preempt between
  checking and setting `r.settled`, so run `go test -race` locally too to
  catch data races directly.

## Test your solution

```
go test
go test -race
```
