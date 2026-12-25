# errgroup.WithContext: Cancel-on-First-Error — Suggested Solutions

> **Spoiler warning.** This file has a full solution for `16b-errgroup-withcontext/`. Try the exercise first. Come back if you get stuck.

## The problem

This exercise builds on [16](../16-errgroup-failfast). The supplied `Go` and `Wait` code already works. It starts tasks, uses `sync.WaitGroup`, and records the first error with `sync.Once`.

```go {8}
type Group struct {
	wg       sync.WaitGroup
	errOnce  sync.Once
	firstErr error
}

func WithContext(ctx context.Context) (*Group, context.Context) {
	return &Group{}, ctx
}

func (g *Group) Go(f func() error) {
	g.wg.Add(1)
	go func() {
		defer g.wg.Done()
		if err := f(); err != nil {
			g.errOnce.Do(func() {
				g.firstErr = err
			})
		}
	}()
}

func (g *Group) Wait() error {
	g.wg.Wait()
	return g.firstErr
}
```

`WithContext` must:

- Create a child `Context` with `context.WithCancel`. Return it with a new `*Group`.
- Cancel the child when the first task fails so siblings observing
  `ctx.Done()` can stop early.
- Always cancel inside `Wait` before returning, even when every task
  succeeds. This releases resources.
- Stay cooperative. The code cannot kill a task. A task that ignores `ctx.Done()` runs to completion.

## Why the naive version is wrong

`WithContext` returns the same `ctx` it receives. It creates no cancelable child.

- `Go` has no `cancel` field to call when a task fails.
- A task waits on the caller's context. The exercise's `main()` passes `context.Background()`, so `Done()` never fires.
- A task then falls back to its own timeout. It never sees a sibling fail.
- A successful run leaves the returned `ctx` unchanged. No resource exists to release.

`check_test.go` checks three things that fail on the starting code:

- `TestFailFastCancelsSiblingContext` reports `Wait took 1s; want well under 100ms`.
- `TestWaitCancelsContextEvenOnSuccess` reports that `ctx` never cancels.
- `TestFirstErrorAndCancelRaceSafe` fails its `ctx.Err() == nil` check.

`TestGroupRunsAllTasksAndCapturesFirstError` passes because it does not use `ctx`. The bug is only in the context half of the type.

`TestWithContextDerivesFromParent` also passes against the naive code. Returning the same context makes that test trivially true.

The test catches another mistake: creating the child from `context.Background()` instead of the passed `ctx`.

Every other test calls `WithContext(context.Background())`. The parent test passes a value and its own cancellation. Only a real child passes both checks.

## The fix: `context.WithCancel` + calling `cancel` from both `Go` and `Wait`

<!-- check:solution -->
```go {20,32,42}
package main

import (
	"context"
	"sync"
)

// Group runs a collection of tasks, started via Go, and collects the
// first error (if any) returned by them once every task has finished.
type Group struct {
	cancel   context.CancelFunc
	wg       sync.WaitGroup
	errOnce  sync.Once
	firstErr error
}

// WithContext returns a new Group alongside a Context derived from
// ctx, cancelled the moment any task fails or once Wait returns.
func WithContext(ctx context.Context) (*Group, context.Context) {
	ctx, cancel := context.WithCancel(ctx)
	return &Group{cancel: cancel}, ctx
}

// Go launches f in its own goroutine and returns immediately.
func (g *Group) Go(f func() error) {
	g.wg.Add(1)
	go func() {
		defer g.wg.Done()
		if err := f(); err != nil {
			g.errOnce.Do(func() {
				g.firstErr = err
				g.cancel()
			})
		}
	}()
}

// Wait blocks until every task started via Go has finished, cancels
// the derived Context, and returns the first error encountered.
func (g *Group) Wait() error {
	g.wg.Wait()
	g.cancel()
	return g.firstErr
}
```

Design notes:

- Calling `g.cancel()` inside `errOnce.Do` runs both error capture and
  cancellation once on the first failure without another lock.
- If zero-value `var g Group` may also be called directly (without
  `WithContext`), check `if g.cancel != nil` before calling `g.cancel()`.
- `Wait` calls `g.cancel()` unconditionally right after `wg.Wait()`. Since
  `context.CancelFunc` is idempotent, calling it twice is safe.
- Skipping `cancel()` leaks parent-context watchers (`go vet` flags this
  as `lostcancel`).
- Cancellation is cooperative: tasks must check `ctx.Done()` to fail fast.

All tests pass under `go vet` and `go test -race`, including
`TestFailFastCancelsSiblingContext`, `TestWaitCancelsContextEvenOnSuccess`,
and `TestWithContextDerivesFromParent`. Note that calling
`context.WithCancel(context.Background())` fails
`TestWithContextDerivesFromParent`.

## Key takeaways

- `errgroup.WithContext` shares one `context.CancelFunc` triggered by the
  first error inside `sync.Once.Do`, plus unconditional cleanup in `Wait`.
- Cancellation only closes `ctx.Done()`; tasks must select on it to stop
  early.
- Always cancel derived contexts on every exit path to avoid `lostcancel`
  resource leaks.
