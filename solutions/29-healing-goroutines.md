# Healing Unhealthy Goroutines: A Steward That Restarts a Wedged Ward — Suggested Solutions

> **Spoiler warning.** This file has full solutions for `29-healing-goroutines/`. Try the exercise first. Come back if you are stuck or want to compare approaches.

## The problem

The starting `NewSteward` should watch a "ward" goroutine. It should restart the ward if it wedges. A wedged ward hangs, stops pulsing, and stops honoring `done`. `mockward.go`'s `MockWard` simulates this:

```go
func NewSteward(timeout time.Duration, ward StartGoroutineFn) StartGoroutineFn {
	return func(done <-chan struct{}, pulseInterval time.Duration) <-chan struct{} {
		return ward(done, pulseInterval)
	}
}
```

Keep the exact signature. `NewSteward` returns a `StartGoroutineFn`, so stewards can watch other stewards:

```go
type StartGoroutineFn func(done <-chan struct{}, pulseInterval time.Duration) (heartbeat <-chan struct{})
func NewSteward(timeout time.Duration, ward StartGoroutineFn) StartGoroutineFn
```

The returned function receives `(done, pulseInterval)`. It must:

- Start `ward(wardDone, pulseInterval)` with a fresh **steward-owned** `wardDone`.
- Forward each pulse from the current heartbeat to the steward's heartbeat.
- Track time since the last forwarded pulse.
- If `timeout` passes with no pulse, close the current `wardDone`. Do not wait for a wedged ward.
- Start a new generation with a new `wardDone`. Keep forwarding pulses.
- When the steward's `done` closes, close the current `wardDone` and stop.
- Do not send on the steward's heartbeat after `done` closes.

## Why the naive version is wrong

The returned function only passes values through. It gives the ward its own incoming `done`. It also returns the ward's heartbeat directly.

There is no timeout tracking and no restart logic. When the first ward wedges, the returned heartbeat stays silent forever. That is the single point of failure the steward should remove.

Running `go test -race` against the starter `main.go` fails all three restart/monitoring tests, while `TestStewardStopsOnDone` passes on a healthy ward:

```
=== RUN   TestStewardRestartsWedgedWard
    check_test.go:44: timed out after only 5 pulse(s); an unsupervised ward would already have gone silent for good after 5 pulses (~500ms) - the steward does not appear to be restarting it
--- FAIL: TestStewardRestartsWedgedWard (0.00s)
=== RUN   TestStewardUsesFreshPerGenerationDone
    check_test.go:95: timed out waiting for 3 ward generations to start; only 1 started
--- FAIL: TestStewardUsesFreshPerGenerationDone (0.00s)
=== RUN   TestStewardKeepsMonitoringWithoutAReader
    check_test.go:157: steward started 1 ward generation(s) with no heartbeat reader, want at least 2 - forwarding a heartbeat appears to block the monitor loop
--- FAIL: TestStewardKeepsMonitoringWithoutAReader (0.00s)
=== RUN   TestStewardStopsOnDone
--- PASS: TestStewardStopsOnDone (0.00s)
FAIL
```

The starter code passes caller `done` and the ward heartbeat straight
through. It never restarts a stalled ward or creates a fresh `wardDone`.

## Approach: one monitoring goroutine, per-generation steward-owned `wardDone`

<!-- check:solution -->
```go {32,33,76,81,97,98,99}
package main

import (
	"fmt"
	"time"
)

// StartGoroutineFn is the shape shared by every goroutine that can be
// launched, monitored and restarted this way: given a done channel to
// signal it should stop, and how often it should pulse, it starts and
// returns a heartbeat channel that it sends on roughly every
// pulseInterval for as long as it's alive.
type StartGoroutineFn func(done <-chan struct{}, pulseInterval time.Duration) (heartbeat <-chan struct{})

// NewSteward wraps ward with monitoring: it returns a StartGoroutineFn
// with the exact same shape as ward itself, so stewards compose. The
// returned function restarts ward with a fresh generation whenever
// more than timeout elapses without a pulse from the current
// generation.
func NewSteward(timeout time.Duration, ward StartGoroutineFn) StartGoroutineFn {
	return func(done <-chan struct{}, pulseInterval time.Duration) <-chan struct{} {
		heartbeat := make(chan struct{}, 1)

		go func() {
			defer close(heartbeat)

			// startGeneration starts a brand-new, steward-owned
			// generation of the ward and returns its wardDone (so it
			// can later be closed to ask this generation to stop) and
			// its heartbeat (so pulses can be forwarded).
			startGeneration := func() (wardDone chan struct{}, wardHeartbeat <-chan struct{}) {
				wardDone = make(chan struct{})
				wardHeartbeat = ward(wardDone, pulseInterval)
				return wardDone, wardHeartbeat
			}

			// newTimeout returns a fresh timer channel armed for
			// `timeout` from now. A fresh timer keeps the deadline
			// tied to one generation with no extra mutable timer
			// state to reset or stop.
			newTimeout := func() <-chan time.Time {
				return time.After(timeout)
			}

			wardDone, wardHeartbeat := startGeneration()
			timeoutC := newTimeout()

			for {
				select {
				case <-done:
					// The steward itself is being asked to stop. Best
					// effort: tell the current generation to stop too.
					// A truly wedged ward may never honor this, but
					// closing a channel never blocks, so we don't wait
					// around to find out - we just stop forwarding and
					// return, which (via the defer above) also closes
					// our own heartbeat.
					close(wardDone)
					return

				case _, ok := <-wardHeartbeat:
					if !ok {
						// The current generation's heartbeat channel
						// was closed rather than just going silent.
						// A closed channel is permanently ready to
						// receive, so if we just `continue`d here
						// this case would fire on every single loop
						// iteration - a hot spin that (under
						// synctest) also starves the timeout case of
						// ever winning a select, since a runnable
						// goroutine holds the fake clock back from
						// advancing. Disable the case instead by
						// nilling the channel (receiving from a nil
						// channel blocks forever) and let the timeout
						// path restart the generation.
						wardHeartbeat = nil
						continue
					}

					select {
					case heartbeat <- struct{}{}:
					case <-done:
						close(wardDone)
						return
					default:
						// Coalesce pulses while preserving monitoring.
					}
					timeoutC = newTimeout()

				case <-timeoutC:
					// No pulse from the current generation within
					// timeout: it's presumed wedged. Ask it to stop
					// (best effort, non-blocking - close never
					// blocks) and immediately start a fresh
					// generation, without waiting to see whether the
					// old one ever actually exits.
					close(wardDone)
					wardDone, wardHeartbeat = startGeneration()
					timeoutC = newTimeout()
				}
			}
		}()

		return heartbeat
	}
}

func main() {
	const (
		pulseInterval     = 50 * time.Millisecond
		timeout           = 200 * time.Millisecond
		pulsesBeforeWedge = 4
	)

	ward := NewMockWard(pulsesBeforeWedge)
	steward := NewSteward(timeout, ward.Start)

	done := make(chan struct{})
	heartbeat := steward(done, pulseInterval)

	for i := 1; i <= 10; i++ {
		select {
		case <-heartbeat:
			fmt.Println("pulse", i)
		case <-time.After(pulseInterval * 4):
			fmt.Println("no pulse this round")
		}
	}

	close(done)
	fmt.Println("ward generations started:", ward.Generations())
}
```

`main` is byte-identical to the scaffold. The fix is entirely inside `NewSteward`.

The `"no pulse this round"` message is neutral. The naive code prints it forever after the first wedge. The fixed code prints it only while it replaces a stalled generation. The fixed loop still gets 10 pulses across at least two generations. The final generation count shows the difference.

### Design notes

- **One monitoring goroutine owns all mutable state.** `wardDone`, `wardHeartbeat`, and `timeoutC` are local variables inside one `for`/`select` loop. It shares no state with the caller, so no mutex is needed.
- **Close the old `wardDone` before starting a new generation.** At each loop point, the variables name one live generation. Reassigning `wardHeartbeat` drops the old heartbeat. The steward abandons the old wedged goroutine and does not wait for it.
- **`close(wardDone)` never blocks.** This asks a possibly wedged ward to stop. Closing a channel returns immediately. A send could block forever.
- **Use `time.After` for each generation deadline.** A fresh `time.After(timeout)` needs no stop or `Reset` state. Unlike a reused `time.Timer`, it needs no reuse logic. Go 1.23 removed the stale-value problem after `Timer.Reset`. The module uses Go 1.25.
- **Set `wardHeartbeat = nil` if the ward closes it.** A closed channel always returns immediately with `ok == false`. A `continue` without nilling would spin in a tight loop and starve `timeoutC` under `synctest`. Setting the channel to `nil` blocks that `select` arm until `timeoutC` restarts the ward.
- **Do not let heartbeat forwarding stall monitoring.** The one-slot buffer and non-blocking `default` coalesce pulses when the consumer is slow. `TestStewardKeepsMonitoringWithoutAReader` checks that monitoring keeps restarting generations even with no heartbeat reader.
- **`Dones()` catches a reused `done`.** `MockWard` calls `return` when it wedges. A steward could restart generations while still reusing caller `done`. `TestStewardUsesFreshPerGenerationDone` checks `Dones()` to ensure each generation receives a new channel.
- **`TestStewardStopsOnDone` catches fixed-interval restarts.** It reads 40 pulses across four `timeout` periods from a healthy ward and asserts `Generations() == 1`. Resetting `timeoutC` on each pulse passes; a fixed `time.Ticker` fails.

### Alternative worth naming: composing `wardDone` with `done` via `or()`

Another pattern passes `or(wardDone, done)` into each ward instead of closing `wardDone` from `case <-done:`. Both close the ward's `done` when the steward stops, and `or()` cleans up nested stewards automatically. Closing `wardDone` directly avoids needing an `or()` helper and passes every test cleanly.

## Key takeaways

All four tests pass under `go test -race`. Two subtle traps to remember:

- Reusing the caller's `done` instead of creating a fresh `wardDone` fails `TestStewardUsesFreshPerGenerationDone`.
- Using a fixed-interval timer instead of resetting on every pulse fails `TestStewardStopsOnDone`.
