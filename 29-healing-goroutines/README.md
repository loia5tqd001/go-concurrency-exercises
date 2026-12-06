# Healing Unhealthy Goroutines: A Steward That Restarts a Wedged Ward

`NewSteward` in [main.go](./main.go) watches a long-running ward
goroutine using heartbeats. If the ward stops pulsing for longer than
`timeout`, the steward restarts it. Today, it does not monitor or
restart the ward. See [mockward.go](./mockward.go) for the test double.

A ward has this shape:

```go
type StartGoroutineFn func(done <-chan struct{}, pulseInterval time.Duration) (heartbeat <-chan struct{})
```

Starting a ward gives it a `done` channel and a `pulseInterval`. The
ward sends heartbeats on its returned channel at that interval.

A broken ward can hang, stop responding, and ignore `done`. Today, when
the ward goes silent, the steward's heartbeats stop forever too:

```
TODAY: 1 ward generation, no monitor goroutine, no timer

  caller ──done──▶ steward ──same done──▶ ward gen 1
                     ◀──── heartbeat ──────┘  (returned as-is)

  pulses: 1 2 3 4 ─▶ wedge ─▶ silent forever

GOAL: monitor goroutine, fresh wardDone per generation

  caller ──done──▶ steward ──fresh done──▶ ward gen 1
                     ◀──── heartbeat ──────┘
                                   │
                    timeout elapsed without a pulse
                                   ▼
                close gen 1's done (no wait), start gen 2
                                   │
                                   ▼
  pulses: 1 2 3 4 5 ─▶ wedge ─▶ silence ─▶ 1 2 3 4 5 ─▶ ...
```

## Your task

Implement `NewSteward` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass:

```go
func NewSteward(timeout time.Duration, ward StartGoroutineFn) StartGoroutineFn
```

`NewSteward` returns a `StartGoroutineFn`, so stewards can wrap other
stewards. When invoked with `(done, pulseInterval)`, it must:

- Start each ward generation with `ward(wardDone, pulseInterval)` using
  a fresh steward-owned `wardDone`. Never pass the steward's `done`
  straight to the ward.
- Forward pulses from the current ward to the steward's output without
  letting a slow or absent reader block monitoring. Merging pending pulses
  is fine.
- Close the current `wardDone` if `timeout` elapses without a pulse, and
  start a new generation immediately without waiting on the stuck ward.
- Close the current `wardDone` and stop sending pulses when the
  steward's own `done` closes.

## The mock ward

[mockward.go](./mockward.go) provides `MockWard` for
[check_test.go](./check_test.go):

```go
func NewMockWard(pulsesBeforeWedge int) *MockWard
func (w *MockWard) Start(done <-chan struct{}, pulseInterval time.Duration) <-chan struct{}
func (w *MockWard) Generations() int
func (w *MockWard) Dones() []<-chan struct{}
```

Each generation pulses `pulsesBeforeWedge` times, then goes silent and
ignores `done`. `Generations()` counts started generations, and
`Dones()` records each generation's `done` channel.

## Test your solution

```
go test
go test -race
```
