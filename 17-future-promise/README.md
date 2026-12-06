# Future/Promise Pattern: Async, Memoized Computation

`Future(key)` starts `ComputeExpensive(key)` in [mockcompute.go](./mockcompute.go)
in the background and returns a channel immediately. Receiving from that
channel waits for the result. Calling `Future` again for the same key
reuses the in-flight or cached computation without running
`ComputeExpensive` a second time.

Today in [main.go](./main.go), `Future` computes synchronously on the
caller for 150ms and runs a fresh calculation on every call:

```
Today: Future runs inline on caller, 150ms per call
  caller 1 ─▶ Future(key) ─▶ ComputeExpensive 150ms ─▶ ch
  caller 2 ─▶ Future(key) ─▶ ComputeExpensive 150ms ─▶ ch

Goal: returns each channel at once; one computation per key
  caller 1 ┐                      ┌─▶ ch1 (cap 1, one int)
  caller 2 ┼─▶ Future(key) ───────┼─▶ ch2 (cap 1, one int)
  caller 3 ┘   (returns at once)  └─▶ ch3 (cap 1, one int)
                    ▼
          one ComputeExpensive (150ms), shared & cached
```

## Your task

Update `Future` in [main.go](./main.go) to pass [check_test.go](./check_test.go)
and [concurrency_test.go](./concurrency_test.go):

- Return a `<-chan int` almost at once (under 10ms) while
  `ComputeExpensive(key)` runs in a background goroutine.
- Deliver the computed result once per returned channel.
- Deduplicate by key across concurrent callers and later calls so
  `ComputeExpensive` runs once per distinct key.
- Run distinct keys in parallel: never hold a shared lock across
  `ComputeExpensive(key)`. `concurrency_test.go` verifies two keys
  finish together in ~150ms instead of ~300ms.
- Tests use `synctest`, so make sure every spawned goroutine delivers
  and exits cleanly.

Keep this signature:

```go
func Future(key string) <-chan int
```

## Why a channel, not a `Future` struct with `Get()`?

An earlier version used a `Future` struct with `NewFuture(key)` and
`Get() int`. In Go, returning a `<-chan int` composes naturally with
`select`, fan-in stages, and cancellation.

## Test your solution

```
go test
go test -race
```
