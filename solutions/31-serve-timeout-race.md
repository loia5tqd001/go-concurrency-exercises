# Serve Timeout Race: First-Wins Response Under a Deadline — Suggested Solutions

> **Spoiler warning.** This file has the full solution for `31-serve-timeout-race/`. Try the exercise first. Come back if you are stuck.

## The problem

`Serve` wraps a synchronous `handler` that accepts no `ctx`. Because `handler` ignores cancellation, `Serve` cannot stop it, only stop waiting past the caller's deadline:

```go
func Serve(ctx context.Context, handler func() (string, error)) (string, error) {
	return handler()
}
```

Keep this exact signature: `func Serve(ctx context.Context, handler func() (string, error)) (string, error)`.

## Why the naive version is wrong

The starter code ignores `ctx` and always blocks until `handler` returns:

```
--- FAIL: TestServeRespectsDeadlineWhenHandlerIgnoresCtx (0.00s)
    check_test.go:51: Serve returned no error; want an error from the 100ms deadline expiring (took 500ms)
```

`TestServeAlreadyExpiredContextWinsEvenWhenHandlerIsInstant` fails for the same reason. `TestServeReturnsHandlerResultWithAmpleDeadline` passes on the happy path (50ms work under a 2s deadline).

## Approach 1: Check `ctx.Err()` first, then race `handler` against `ctx.Done()`

<!-- check:solution -->
```go {2,3,10,18,20}
func Serve(ctx context.Context, handler func() (string, error)) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}

	type result struct {
		value string
		err   error
	}
	resCh := make(chan result, 1)

	go func() {
		value, err := handler()
		resCh <- result{value, err}
	}()

	select {
	case res := <-resCh:
		return res.value, res.err
	case <-ctx.Done():
		return "", ctx.Err()
	}
}
```

How it works:

- **Check `ctx.Err()` before starting**. When `ctx` is already cancelled and `handler` finishes fast, both cases become ready together. Go's `select` picks randomly between ready cases, which single-core (`GOMAXPROCS=1`) runs can hide. Returning early makes cancellation deterministic.
- **Run `handler` in its own goroutine.** That lets `Serve` stop waiting when `ctx.Done()` closes.
- **Buffer `resCh` with capacity 1.** `handler` sends once. If `ctx` wins, no receiver remains, so the buffer prevents a blocked-send goroutine leak under `synctest`.
- **Discard late results.** `Serve` cannot abort `handler`, so the worker exits after buffering its unused result.

All tests pass under `go test -race`.

## Key takeaways

- Check `ctx.Err()` before entering a race when an already-cancelled `ctx` must win over fast work.
- You cannot cancel synchronous code with no `ctx`; you can only stop waiting on it.
- Size a one-shot result channel to `1` when the sender ignores cancellation. Otherwise, early returns leak goroutines.
