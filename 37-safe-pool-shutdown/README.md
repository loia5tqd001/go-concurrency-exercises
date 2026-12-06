# Safe Pool Shutdown: Closing a Multi-Producer Job Queue Without Panicking

`Pool` in [main.go](./main.go) is a fixed-size worker pool. Any number of
unrelated goroutines can call `Submit`, while shutdown calls `Close`.
Picture HTTP request handlers calling `Submit` at the same time graceful
shutdown calls `Close`.

Today, the two methods do not coordinate:

```go
func (p *Pool) Submit(job func()) (accepted bool) {
	p.jobs <- job
	return true
}

func (p *Pool) Close() {
	close(p.jobs)
}
```

```
goroutine A: Submit(job) ─▶ p.jobs <- job ─┐
                                           ├─▶ race!
goroutine B: Close()     ─▶ close(p.jobs) ─┘
send on a closed channel ─▶ PANIC
```

`Close` closes `jobs` without checking for active senders. `Submit`
sends without a guard, so concurrent calls race and panic on a closed
channel.

## Your task

Fix `Pool` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass:

- Call `Submit` safely from any number of goroutines at the same time as
  `Close`, without panicking.
- Return `accepted = true` when `Submit` admits a job before `Close`
  marks the pool closed (that job **will** run). Return
  `accepted = false` once closed (never run the job).
- `Close` stops new jobs and waits until every accepted job has **fully
  finished running** (assume `Close` is called once).

Keep these signatures unchanged:

```go
func NewPool(workers int) *Pool
func (p *Pool) Submit(job func()) (accepted bool)
func (p *Pool) Close()
```

## Why "wrap the send in `recover`" isn't enough

Say you add a `sync.WaitGroup` to track accepted jobs. A tempting
near-miss then looks like this:

```go {7,8}
func (p *Pool) Submit(job func()) (accepted bool) {
	defer func() {
		if recover() != nil {
			accepted = false
		}
	}()
	p.wg.Add(1)
	p.jobs <- job
	return true
}
```

```
p.wg.Add(1) ─▶ p.jobs <- job ─▶ PANIC ─▶ recover() returns false
     │                                       (no matching Done())
     ▼
Close's wg.Wait() waits for zero forever: deadlock
```

`recover` catches the panic after `p.wg.Add(1)` ran, yet the job never
reached a worker. `Done()` never runs, so `Close` hangs forever.
Prevent the race instead of recovering after it.

## Test your solution

```
go test
go test -race
```
