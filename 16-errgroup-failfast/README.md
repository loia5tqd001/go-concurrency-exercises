# Your Own errgroup: Concurrent Tasks with First-Error Capture

`Group` mirrors `golang.org/x/sync/errgroup`'s core type. Build it
with the standard library only. `Go` schedules a task, and `Wait` waits
for every task and returns the first error, if any.

Today in [main.go](./main.go), `Go` runs `f()` synchronously on the
caller's goroutine and shares `firstErr` without protection. Tasks run
one after another instead of concurrently.

```
TODAY (1 goroutine, ~100ms × 10 = 1s)
  caller  Go(t1) ─▶ Go(t2) ─▶ ... ─▶ Go(t10) ─▶ Wait()

GOAL (1 caller + 10 workers, ~100ms total)
                   ┌─▶ t1  (100ms) ─┐
  caller Go(t1..10)┼─▶ t2  (100ms) ─┼─▶ Wait() joins all
                   └─▶ t10 (100ms) ─┘   keeps firstErr safely
```

## Your task

Update `Group` in [main.go](./main.go) to pass [check_test.go](./check_test.go):

- Make zero-value `var g Group` usable without a constructor.
- `Go(f func() error)` starts `f` in its own goroutine and returns right
  away. Track it with `sync.WaitGroup` (`Add(1)` before `go func()`).
- `Wait() error` waits for every started task and returns the first
  non-nil error.
- Protect first-error capture with `sync.Once` or a mutex so concurrent
  failures never race.
- Keep `context` and cancellation out; those come in
  [16b-errgroup-withcontext](../16b-errgroup-withcontext).

Keep these signatures:

```go
func (g *Group) Go(f func() error)
func (g *Group) Wait() error
```

## Test your solution

```
go test
go test -race
```

Run `go test -race` locally too, since the browser runner has no race
detector for concurrent error writes.
