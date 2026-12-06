# Heartbeats: Detecting a Stalled Worker Before It's Too Late

`DoWork` in [main.go](./main.go) simulates a long-running worker. It
processes `workUnits` units one at a time, sends each zero-based index
(`0..workUnits-1`) on `results`, and closes `results` when done.

`DoWork` must also send heartbeats on `heartbeat` about every
`pulseInterval`. A heartbeat shows the worker is still alive. A caller
can then tell a slow unit apart from a stalled unit. See
[mockworker.go](./mockworker.go) for the per-unit timing helper.

```
healthy: pulse  pulse  pulse  pulse  result
           │      │      │      │      │
           ▼      ▼      ▼      ▼      ▼
watcher: reset  reset  reset  reset  reset  ─▶ never fires

stalled: pulse  (silent - SimulateUnit blocks for StallDuration)
           │
           ▼
watcher: reset ───── silence ────▶ perPulseTimeout later: FIRES
                                   (last sign of life + timeout)
```

Today, the code has two problems:

- `DoWork` sends only one heartbeat at startup. It never pulses while a
  unit is running.
- `WorkWithTimeout` ignores `heartbeat` and sets one flat timer for the
  whole job. A slow healthy job can time out early, and a real stall is
  not caught within one `perPulseTimeout`.

## Your task

Fix `DoWork` and `WorkWithTimeout` in [main.go](./main.go) so all tests
in [check_test.go](./check_test.go) pass:

- `DoWork` must pulse on `heartbeat` during each unit while honoring
  `done`. Never block forever sending to a receiver that stopped reading.
- `WorkWithTimeout` must listen on `heartbeat`, `results`, and a timer.
  Reset the timer to `perPulseTimeout` after every heartbeat or result,
  and return a non-nil error if the timer fires first.
- Keep `const workerPulseInterval` (used by `check_test.go`) and these
  signatures unchanged:

```go
func DoWork(done <-chan struct{}, pulseInterval time.Duration, workUnits int) (heartbeat <-chan struct{}, results <-chan int)
func WorkWithTimeout(workUnits int, stallAfter int, perPulseTimeout time.Duration) ([]int, error)
```

`stallAfter < 0` or `stallAfter >= workUnits` means no stall. A valid
`stallAfter` makes that zero-based unit stall via `SetStallUnit` and
`SimulateUnit` in [mockworker.go](./mockworker.go).

## Test your solution

```
go test
go test -race
```
