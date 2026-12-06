# Serve Timeout Race: First-Wins Response Under a Deadline

`Serve` in [main.go](./main.go) acts as a server wrapper around a
synchronous `handler` (`func() (string, error)`). `handler` accepts no
`ctx`, just like legacy or CPU-bound code, so `Serve` cannot interrupt
it once started.

`Serve` can still stop waiting when `ctx` ends and return `ctx.Err()`
instead of stalling until the handler finishes:

```
today (broken):                   goal:
Serve(ctx, handler)               Serve(ctx, handler)
  │                                 ├──▶ handler() runs alone
  ▼                                 ▼
handler() blocks Serve            first event wins:
  │                                 ctx already done ─▶ ctx.Err()
  ▼                                 handler first    ─▶ value, err
ignores ctx completely              deadline first   ─▶ ctx.Err()
                                    (loser exits unattended)
```

## Your task

Fix `Serve` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass (`mockhandler.go` is
[mockhandler.go](./mockhandler.go)):

```go
func Serve(ctx context.Context, handler func() (string, error)) (string, error)
```

- If `ctx` is already done at entry, return `"", ctx.Err()` right away.
  Do not race an already-cancelled `ctx` against an instant handler
  (`TestServeAlreadyExpiredContextWinsEvenWhenHandlerIsInstant`).
- If `handler` finishes before `ctx`, return its `(value, error)`.
- If `ctx` ends first, return `"", ctx.Err()` immediately.
- Never leak the background handler goroutine if `ctx` wins (`synctest`
  fails if a send blocks forever with no receiver).

## Test your solution

```
go test
go test -race
```
