# Context Cancellation & Propagation: A Request Chain That Ignores Its Deadline

`HandleRequest` in [main.go](./main.go) calls `CallLayerA`,
`CallLayerB`, and `CallLayerC` in order. Each layer in
[mocklayers.go](./mocklayers.go) takes 300 ms. It checks its context
and returns `ctx.Err()` if canceled.

The current code ignores `ctx`. It passes `context.Background()` to
every layer, so a caller timeout or cancel never reaches them:

```
today (broken):                   goal (fixed):
layers get Background()           layers get caller's ctx (200ms)
  ├─ A: full 300ms                  ├─ A: ctx.Done() at 200ms
  ├─ B: full 300ms                  ├─ B: skipped
  └─ C: full 300ms                  └─ C: skipped
  ▼                                 ▼
900ms, "ABC", no error            ~200ms, DeadlineExceeded
                                  (cancel at 350ms mid-B gives
                                   Canceled, C skipped)
```

## Your task

Update `HandleRequest` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- Pass the caller's `ctx` to `CallLayerA`, `CallLayerB`, and
  `CallLayerC` instead of `context.Background()`.
- Keep the three layer calls sequential. `TestHandleRequestCancelledMidway`
  cancels during layer B at 350ms and expects layer B to catch it.

Keep this signature:

```go
func HandleRequest(ctx context.Context) (string, error)
```

## Test your solution

```
go test
go test -race
```
