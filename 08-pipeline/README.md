# Pipeline: Multi-Stage Number Processing

The pipeline in [main.go](./main.go) has three stages. `generator`
emits numbers. `square` calls `SimulateWork()` from [mockwork.go](./mockwork.go)
(10 ms each) and squares them. `keepEven` calls `SimulateWork()` and keeps
only even results.

Right now each stage finishes before the next starts. The stages do not
overlap, and `done` is ignored.

```
TODAY - batch per stage: 2 * 20 * 10ms = 400ms total

  generator         square (20x10ms)      keepEven (20x10ms)
  20 nums ──slice─▶ 20 items ────slice──▶ 20 items ────────▶ evens
  done is ignored; caller waits for the full batch

GOAL - 3 goroutines, unbuffered channels, ~200ms overlapped

  generator ──▶ square (10ms) ──▶ keepEven (10ms) ──▶ Pipeline
  emits nums    squares           keeps evens         collects
  closing done unblocks every stage on its next send or receive
```

## Your task

Update `generator`, `square`, `keepEven`, and `Pipeline` in
[main.go](./main.go) to pass all tests in [check_test.go](./check_test.go):

- Run `generator`, `square`, and `keepEven` as channel stages, each in
  its own goroutine. Keep `SimulateWork()` in `square` and `keepEven`.
- Respect `done` on every blocking read and send. Return and close the
  stage's output channel when `done` closes or its input closes.
- Tests use `testing/synctest`, so no stage goroutine may leak after
  `done` closes.

Use these signatures:

```go
func generator(done <-chan struct{}, nums ...int) <-chan int
func square(done <-chan struct{}, in <-chan int) <-chan int
func keepEven(done <-chan struct{}, in <-chan int) <-chan int
func Pipeline(done <-chan struct{}, nums ...int) []int
```

## Test your solution

```
go test
go test -race
```
