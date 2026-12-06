# errgroup.WithContext: Cancel-on-First-Error

This exercise follows [16](../16-errgroup-failfast). Its `Group` already
runs tasks concurrently with `Go` and `Wait`, and keeps the first error
with `sync.Once`.

Now add `WithContext`. It mirrors `golang.org/x/sync/errgroup.WithContext`:
when any task fails, cancel the returned `Context` so siblings checking
`ctx.Done()` stop early. Always cancel the context when `Wait` returns,
even on full success, so resources are released.

Today in [main.go](./main.go), `WithContext` returns `ctx` unchanged:

```
today: WithContext(ctx) ─▶ ctx unchanged; failures never cancel it

goal:  WithContext ─▶ child, cancel := context.WithCancel(ctx)
       first error ─▶ firstErr = err; cancel() ─▶ siblings stop
       Wait() done ─▶ cancel() unconditionally
```

## Your task

Update `WithContext`, `Go`, and `Wait` in [main.go](./main.go) to pass all
tests in [check_test.go](./check_test.go):

- `WithContext(ctx context.Context) (*Group, context.Context)` creates a
  child context derived from `ctx` with `context.WithCancel(ctx)` (not
  `context.Background()`) and stores `cancel` on `Group`.
- When `Go` records the first error inside `errOnce.Do`, also invoke
  `cancel()`.
- Inside `Wait`, call `cancel()` unconditionally after `wg.Wait()` and
  before returning, even when every task succeeds.
- Guard `cancel` (e.g. `if g.cancel != nil`) if zero-value `var g Group`
  may also be used directly.

Keep these signatures:

```go
func WithContext(ctx context.Context) (*Group, context.Context)
func (g *Group) Go(f func() error)
func (g *Group) Wait() error
```

## Test your solution

```
go test
go test -race
```

Run `go test -race` locally too to verify error capture and cancellation
without races.
