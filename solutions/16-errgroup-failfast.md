# Your Own errgroup: Concurrent Tasks with First-Error Capture — Suggested Solutions

> **Spoiler warning.** This file has full solutions for `16-errgroup-failfast/`. Try the exercise first. Come back if you get stuck.

## The problem

The starter `Group` copies the shape of `errgroup` in `golang.org/x/sync/errgroup`. Do not import that package. Use only the standard library.

```go {6}
type Group struct {
	firstErr error
}

func (g *Group) Go(f func() error) {
	if err := f(); err != nil && g.firstErr == nil {
		g.firstErr = err
	}
}

func (g *Group) Wait() error {
	return g.firstErr
}
```

`Group` must:

- `Go(f func() error)` must start `f` in its own goroutine. It must return without blocking.
- `Wait() error` must wait for every task from `Go`. Then it returns the first error.
- The first error must stay safe when many tasks fail at once.
- Track running tasks with a `sync.WaitGroup`.
- Skip `context` and cancellation. This is the base `Group`, not `WithContext`.
- Keep `func (g *Group) Go(f func() error)` and `func (g *Group) Wait() error` unchanged.

## Why the naive version is wrong

`Go` calls `f()` directly on the caller's goroutine. It blocks until `f` returns.

- Tasks run sequentially. Running 5 demo tasks (`main.go`) takes 500ms,
  while `TestGroupRunsConcurrently` runs 10 tasks in `1s` instead of
  under `300ms`.
- `Wait` only works by accident. Each call to `Go` already waited for its task.
- `firstErr` has no synchronization. It is safe today only because no tasks run at the same time.
- If `Go` starts a real goroutine, writes to `firstErr` can race. A read from `Wait` can race too.

`check_test.go`'s `TestGroupRunsConcurrently` fails with:

`Wait took 1s (sequential would take 1s); want well under 300ms`.

The other two tests pass by accident. The naive code runs tasks one at a time, so it never has a race.

## Approach 1: `sync.WaitGroup` + `sync.Once`

<!-- check:solution -->
```go {17,21,22}
package main

import (
	"sync"
)

// Group runs a collection of tasks, started via Go, and collects the
// first error (if any) returned by them once every task has finished.
type Group struct {
	wg       sync.WaitGroup
	once     sync.Once
	firstErr error
}

// Go launches f in its own goroutine and returns immediately.
func (g *Group) Go(f func() error) {
	g.wg.Add(1)
	go func() {
		defer g.wg.Done()
		if err := f(); err != nil {
			g.once.Do(func() {
				g.firstErr = err
			})
		}
	}()
}

// Wait blocks until every task started via Go has finished, and
// returns the first error encountered, if any.
func (g *Group) Wait() error {
	g.wg.Wait()
	return g.firstErr
}
```

Design notes:

- Call `wg.Add(1)` on the caller before `go func() {...}()` starts. This is the safe order.
- If the new goroutine calls `Add`, `Wait` can see a zero counter too early.
- `sync.Once` guards `firstErr`: only the first failing task writes it,
  and later `Do` calls are no-ops.
- `sync.Once` provides the needed happens-before edge. The write needs no separate mutex.
- `Wait` needs no lock to read `firstErr`. `wg.Wait()` returns only after every task calls `Done()`.
- A task writes `firstErr` before `defer g.wg.Done()` runs. `Done` then signals the group.
- The `WaitGroup` synchronization makes every earlier write visible to `Wait`.
- The tests use `Group` as a zero value, `var g Group`. They have no `NewGroup()` call.
- `sync.WaitGroup` and `sync.Once` work in their zero form. No constructor is needed.
- This fit is better than a channel, which would need explicit setup.

`go vet` and `go test -race` pass all tests, including
`TestGroupFirstErrorRaceSafe` with 50 concurrent failures.

## Approach 2: `sync.WaitGroup` + buffered `chan error` (non-blocking send)

This version uses a different primitive to capture the first error. It does not use `sync.Once` to guard a plain field.

It uses a `chan error` with capacity 1. The send uses `select` and `default`.

Only the first send fills the one buffer slot. Every later send reaches `default` and is dropped.

```go {33,34,35,44}
package main

import (
	"sync"
)

// Group runs a collection of tasks, started via Go, and collects the
// first error (if any) returned by them once every task has finished.
type Group struct {
	wg       sync.WaitGroup
	errCh    chan error
	initOnce sync.Once
}

// init lazily creates errCh. It's called from both Go and Wait - not
// just Go - because Group has no constructor (callers use the zero
// value, var g Group), so every method that touches errCh must go
// through the same sync.Once to avoid an unsynchronized read/write
// race on the field itself the very first time either method runs.
func (g *Group) init() {
	g.initOnce.Do(func() {
		g.errCh = make(chan error, 1)
	})
}

// Go launches f in its own goroutine and returns immediately.
func (g *Group) Go(f func() error) {
	g.init()
	g.wg.Add(1)
	go func() {
		defer g.wg.Done()
		if err := f(); err != nil {
			select {
			case g.errCh <- err: // first failing task claims the one buffer slot
			default: // slot already taken - drop this error, keep the first
			}
		}
	}()
}

// Wait blocks until every task started via Go has finished, and
// returns the first error encountered, if any.
func (g *Group) Wait() error {
	g.init()
	g.wg.Wait()
	select {
	case err := <-g.errCh:
		return err
	default:
		return nil
	}
}
```

Design notes and tradeoffs:

- `errCh` needs lazy setup. Every method that touches it must call `init()`, including `Wait`.
- `Group` has no constructor, and the tests use `var g Group`. The channel does not exist until `init()` creates it.
- Calling `init()` only from `Go` is not enough. `Wait()` also reads the `errCh` field.
- If `Wait()` and the first `Go` call run together, that field access can race.
- Routing both methods through the same `sync.Once` closes that gap.
- The non-blocking `select` send works like `sync.Once.Do`. The one buffer slot can be claimed only once.
- One error gets through. Later errors reach `default` and are dropped.
- `Wait()` here is single-use, unlike Approach 1. Calling `Wait()` a
  second time returns `nil` after draining `<-g.errCh`.
- Approach 1 reads `firstErr` without consuming it, so repeated `Wait()`
  calls return the same error.
- Both pass `check_test.go` and `go test -race` cleanly when `Wait()` runs
  once. Prefer Approach 1 if `Wait()` may be called more than once.

Calling `init()` at the start of both `Go()` and `Wait()` stops any
zero-value field race if both run concurrently. Approach 1 needs no
`init()` because zero-value `sync.WaitGroup` and `sync.Once` work
directly.

## Key takeaways

- Call `sync.WaitGroup.Add(1)` on the caller before `go func(){...}()`. Never call it inside the new goroutine.
- If `Add` runs late, `Wait()` can pass a counter that is still zero.
- `sync.Once` makes only the first failure count. It needs no separate mutex.
- `sync.Once` gives its guarded closure the needed happens-before edge.
- A buffered `chan error` of capacity 1 can also capture the first error.
- Use a non-blocking `select` and `default` send. The first value fills the one slot.
- Reading with `<-ch` consumes the value. That makes `Wait` single-use unless you add more state.
- A zero-value type has no constructor. Every method that touches a lazy field must use the same `sync.Once`.
- Missing that guard is a real data race. Happy-path tests can miss it, even with `-race`.
- Sequential code does not trigger the race detector. A synchronous `Go` can look safe by accident.
- That stub still fails the concurrency and throughput test.
