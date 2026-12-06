# Load Balancer: Self-Scheduling Workers That Report Their Own Load

This exercise follows Rob Pike's 2012 Go Concurrency Patterns talk. A
`Pool` in [main.go](./main.go) holds `Worker`s in a min-heap ordered by
`pending`, the current load. `heap.Pop(&pool)` returns the least-loaded
`Worker` at that moment.

```
                dispatch: heap.Pop → least-loaded Worker
       ┌──────────────────────────────────────────────┐
       ▼                                              │
work ─▶ Balance ◀──────────── done ◀──── Worker.work ─┘
         (pool: min-heap by pending)      (runs req, then
                                           reports itself
                                           back on done)
```

`Worker.work` is already correct. Do not change it. It runs one request
at a time from its inbox. Then it sends itself on `done` to report that
it is free.

## The bug

`Balance` reads `work` only. It never reads `b.done`:

```go
func (b *Balancer) Balance(work <-chan Request) {
	for {
		req := <-work
		b.dispatch(req)
	}
}
```

At first, up to `numWorkers` requests finish one job each. Then every
`Worker` tries to send `done <- w` and blocks forever because nothing
reads `b.done`.

```
Worker finishes 1st job ─▶ done <- w blocks (no done reader)
                             │
Requests 2..17 ─▶ sit unread inside w.requests (buffer cap 16)
                             │
18th request to same Worker ─▶ w.requests <- req blocks Balance!
every later request in work stalls behind Balance forever
```

Because each `w.requests` starts with buffer capacity `16`, requests
2 through 17 enter the buffer without blocking `Balance`. Yet none ever
completes, and once a worker's 16-slot buffer fills, `w.requests <- req`
blocks `Balance`'s only goroutine too.

## Your task

> **Heads up:** [check_test.go](./check_test.go) checks `container/heap`
> usage directly. Call `heap.Fix` on the `Worker` whose load changed.
> Do not use `Pop`+`Push`, and keep `Pool`'s methods unchanged. See
> [`container/heap`'s docs](https://pkg.go.dev/container/heap).

Fix `Balance` in [main.go](./main.go) so it also reads `b.done` and
updates the pool (`heap.Fix`), passing all tests in
[check_test.go](./check_test.go). Keep the exported API unchanged:

```go
func NewBalancer(numWorkers int) *Balancer
func (b *Balancer) Balance(work <-chan Request)
```

You should not need to change `Request`, `Worker`, or `Pool`.

## A note on `requestBacklogPerWorker`

`requestBacklogPerWorker` (`16`) is required for correctness here, not
cosmetic. It absorbs bursts larger than `numWorkers`.

Make the buffer smaller than one `Worker`'s burst, and even a fixed
`Balance` wedges again. `Balance` sends with `w.requests <- req` inside
its single goroutine. If one `Worker`'s buffer fills, that send blocks,
stopping `Balance` from reading `done` for every `Worker`.

At `requestBacklogPerWorker = 0`, any request to a busy `Worker` wedges
the pool. See [33b](../33b-load-balancer-nonblocking-dispatch) for the
sequel that solves `Balance` with an unbuffered worker inbox.

## Test your solution

```
go test
go test -race
```
