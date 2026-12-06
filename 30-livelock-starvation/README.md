# Livelock & Starvation: Two Failure Modes Beyond Deadlock

Livelock and starvation differ from deadlock in
[21-dining-philosophers](../21-dining-philosophers):

- **Livelock** — goroutines keep running and reacting to each other, yet
  make no forward progress. A healthy CPU graph hides the stall.
- **Starvation** — overall throughput stays healthy, yet an unfair
  policy denies service to one participant forever.

## Part 1 — Livelock: `RunLivelockDemo`

```go
func RunLivelockDemo(attempts int) (aProgress, bProgress int)
```

Two workers, A and B, share one resource in [main.go](./main.go). Each
tries to acquire and release it up to `attempts` times. Keep this exact
protocol and `probeWindow` value, because [check_test.go](./check_test.go)
checks timing:

1. Announce as a contender for this round.
2. Sleep `probeWindow` so every contender announces before any read.
3. Snapshot the contender count.
4. Sleep `probeWindow` again so every contender reads before withdrawing.
5. Withdraw, then inspect the snapshot. `1` contender wins; `> 1` means
   a collision, so sleep a backoff duration before retrying.

```
PART 1 - LIVELOCK (2 workers, probeWindow 1ms twice per round)

  today (fixed 10ms backoff)        goal (per-worker seeded RNG)
  A: read=2 ─▶ sleep 10ms           A: read=2 ─▶ sleep 10ms+randA
  B: read=2 ─▶ sleep 10ms           B: read=2 ─▶ sleep 10ms+randB
       │                                 │
       ▼                                 ▼
  wake together, collide again      wakes drift apart: a=5  b=5
```

**The bug:** both workers sleep the same fixed backoff, so they wake
together and collide every round (`aProgress=0`, `bProgress=0`). Running
`main.go` (`go run .` locally) prints zero progress for seconds.

**The fix:** give each worker its own seeded RNG (`*rand.Rand`) for
step 5's randomized backoff, and change nothing else. Never share one
unlocked RNG across goroutines. Deterministic seeds keep `synctest` runs
reproducible.

## Part 2 — Starvation: `Dispatcher`

```go
func NewDispatcher() *Dispatcher
func (d *Dispatcher) SubmitHighPriority(job int)
func (d *Dispatcher) SubmitLowPriority(job int)
func (d *Dispatcher) RunDispatchCycles(n int) (highCompleted, lowCompleted int)
```

Each cycle of `RunDispatchCycles(n)` completes one waiting job. Calls to
`SubmitHighPriority` and `SubmitLowPriority` may happen before or
between cycles. Tests call `RunDispatchCycles(1)` repeatedly in a loop,
so aging counters must persist on `Dispatcher`, not as a local loop
variable.

```
PART 2 - STARVATION (20 high queued, 1 low, 10 cycles)

  today (strict priority)           goal (age every 5th cycle)
  high non-empty ─▶ take high       cycle 5      ─▶ take low
  high empty     ─▶ take low        other cycles ─▶ take high
       │                                 │
       ▼                                 ▼
  high=10  low=0 (starved)          high=9 low=1 (wait <= 10)
                                    both busy: high 80% >= 2/3
```

**The fix — make scheduling fair:**

- Service the oldest waiting low-priority job within **10 cycles**, even
  under an unbounded high-priority backlog. Serve queued low-priority
  jobs in FIFO order on their aging turns.
- Keep high-priority jobs at **at least two-thirds** of completed cycles
  when both queues stay busy.

## Test your solution

```
go test
go test -race
```
