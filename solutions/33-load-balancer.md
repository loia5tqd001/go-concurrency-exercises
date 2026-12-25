# Load Balancer: Self-Scheduling Workers That Report Their Own Load — Suggested Solutions

> **Spoiler warning.** Try the exercise first. Come back if you are stuck.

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

For the first `numWorkers` requests, every `Worker` starts idle and completes one job. Right after that first job, `Worker.work` blocks forever on `done <- w` because nothing reads `b.done`:

```
Worker finishes 1st job ─▶ done <- w blocks (no done reader)
                             │
Requests 2..17 ─▶ sit unread inside w.requests (buffer cap 16)
                             │
18th request to same Worker ─▶ w.requests <- req blocks Balance!
every later request in work stalls behind Balance forever
```

Each `w.requests` channel has capacity `16` (`requestBacklogPerWorker`), so requests 2 through 17 sit buffered and never finish. Any larger burst to that worker fills its buffer and blocks `Balance` too:

```
--- FAIL: TestBalancerSurvivesMoreRequestsThanWorkers (2.00s)
    check_test.go:93: request 6 never completed
```

## The fix

Drain `b.done` in the same `select` as `work`:

<!-- check:solution -->
```go {6,7,8}
func (b *Balancer) Balance(work <-chan Request) {
	for {
		select {
		case req := <-work:
			b.dispatch(req)
		case w := <-b.done:
			w.pending--
			heap.Fix(&b.pool, w.index)
		}
	}
}
```

Both cases run in one goroutine, so `b.pool` needs no mutex and `dispatch` cannot race with `done`. Call `heap.Fix` rather than `Pop`+`Push`. Since `w.pending--` only lowers an item inside the heap, `Fix` repairs order via `Pool.Swap`'s index:

```
work ─▶ Balance ─▶ dispatch (pending++, Push) ─▶ Worker.work
           ▲                                           │
           └─────── done (pending--, Fix) ◀────────────┘
```

## Why `requestBacklogPerWorker` is required

Because `dispatch` sends inside `Balance`'s only goroutine, a full buffer blocks everything. `Balance` stops reading `done` for every worker. With capacity `0`, a worker on `done <- w` and `Balance` on `w.requests <- req` deadlock immediately.

`requestBacklogPerWorker = 16` absorbs bursts up to each worker's buffer size, just as Pike's original example buffers worker channels. Even capacity `1` deadlocks if a single worker receives back-to-back traffic faster than it drains. Exercise [33b](../33b-load-balancer-nonblocking-dispatch) sets `requestBacklogPerWorker` to `0` and shows how to queue inside `Balance` without blocking.

All tests pass under `go test -race`.

## Key takeaways

- The same loop that dispatches load-balanced work must drain `done`, or worker state becomes stale immediately.
- Use `heap.Fix` when a heap element's priority changes in place; it takes `O(log n)` without removing and reinserting the node.
- Buffered worker channels only absorb bursts up to their capacity; removing the buffer requires non-blocking dispatch inside `Balance`.
