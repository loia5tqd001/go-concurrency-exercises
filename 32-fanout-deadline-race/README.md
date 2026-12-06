# Racing a Fan-Out Against a Deadline

`Construct` in [main.go](./main.go) builds a `Result` from four
independent components (`basic`, `shipping`, `refund`, `history`) in
[mockcomponent.go](./mockcomponent.go). They run together, each writing
to its own field of `Result`.

Like `handler` in [31](../31-serve-timeout-race), each component takes no
`ctx` and runs to completion once started:

```
today:
  basic/shipping/refund/history ─▶ wg.Wait() ─▶ &result, nil
                                   (ignores ctx)

goal:
  ctx already done ─▶ return nil, ctx.Err() immediately
  otherwise spawn 4 writers ─▶ race wg.Wait() vs ctx.Done():
    wg wins first  ─▶ &result, nil
    ctx wins first ─▶ nil, ctx.Err() (never read result early)
```

Today, `Construct` fans out across four goroutines, then calls
`wg.Wait()` and ignores `ctx`. If one component outlasts the deadline,
`Construct` still blocks until every writer finishes.

## Your task

Fix `Construct` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass:

```go
func Construct(ctx context.Context, basic, shipping, refund, history Component) (*Result, error)
```

- Check `ctx.Err()` up front so an already-cancelled `ctx` always returns
  `nil, ctx.Err()`, even when all four components return instantly
  (`TestConstructAlreadyExpiredContextWins`).
- When all four writers finish before `ctx`, return `&result, nil`.
- When `ctx` ends first, return `nil, ctx.Err()` immediately. Never read
  `result` or return its address while background writers still run.
- Never leak component or waiter goroutines when `ctx` wins (`synctest`
  fails if any goroutine blocks forever after `Construct` returns).

## Test your solution

```
go test
go test -race
```
