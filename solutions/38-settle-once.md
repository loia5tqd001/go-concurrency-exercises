# Settle Once: CompareAndSwap Between a Timeout and a Completion — Suggested Solutions

> **Spoiler warning.** Try the exercise first. Come back if you are stuck.

## The problem

`Complete` and `Timeout` both guard `notify` with a plain `bool`:

```go {2,5,11,14}
func (r *Responder) Complete(result string) bool {
	if r.settled {
		return false
	}
	r.settled = true
	r.notify("completed: " + result)
	return true
}

func (r *Responder) Timeout() bool {
	if r.settled {
		return false
	}
	r.settled = true
	r.notify("timed out")
	return true
}
```

```
goroutine A (Complete): settled? false ─▶ settled = true ─▶ notify
goroutine B (Timeout):  settled? false ─▶ settled = true ─▶ notify
                         ▲ both read false: notify fires TWICE
```

`TestSettleRaceExactlyOneWinner` fails within the first few dozen rounds
because it starts 200 concurrent callers per `Responder`:

```
=== RUN   TestSettleRaceExactlyOneWinner
    check_test.go:99: round 21: notify fired 2 time(s) out of 200 concurrent Complete/Timeout calls, want exactly 1
--- FAIL: TestSettleRaceExactlyOneWinner (0.00s)
```

With `-race`, Go reports the unsynchronized read and write on `r.settled`
on the very first concurrent `Complete`/`Timeout` pair.

## The fix: `atomic.Bool` `CompareAndSwap`, no retry loop needed

<!-- check:solution -->
```go {7,15}
type Responder struct {
	notify  func(outcome string)
	settled atomic.Bool
}

func (r *Responder) Complete(result string) bool {
	if !r.settled.CompareAndSwap(false, true) {
		return false
	}
	r.notify("completed: " + result)
	return true
}

func (r *Responder) Timeout() bool {
	if !r.settled.CompareAndSwap(false, true) {
		return false
	}
	r.notify("timed out")
	return true
}
```

`settled` is an `atomic.Bool` starting at `false` (pending).
`r.settled.CompareAndSwap(false, true)` checks whether it is `false` and
writes `true` in one atomic step. No second caller can slip in between.

Whichever of `Complete` or `Timeout` wins invokes `notify`. The loser
sees `CompareAndSwap` return `false` and returns at once. It never waits
behind the winner's `notify` call (unlike `sync.Once`, which blocks on a
mutex).

Because the state moves once (`false` → `true`), no CAS retry loop is
needed. Unlike counters or running maximums, a lost swap always means
another caller already won. (On Go 1.18 and older, `atomic.CompareAndSwapInt32`
on `int32` does the same job.)

All four tests pass under `go test -race`.

## Key takeaways

- Use `atomic.Bool.CompareAndSwap(false, true)` for a one-way transition
  where losing callers must return immediately without blocking.
- Unlike `sync.Once`, CAS lets losing callers fail fast instead of
  waiting behind a slow `notify`.
- Non-atomic check-then-set races can hide under `GOMAXPROCS=1` or tiny
  demos; always test concurrency fixes with `go test -race`.
