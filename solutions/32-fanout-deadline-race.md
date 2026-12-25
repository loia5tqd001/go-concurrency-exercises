# Racing a Fan-Out Against a Deadline — Suggested Solutions

> **Spoiler warning.** This file has full solutions for `32-fanout-deadline-race/`. Try the exercise first. Come back if you are stuck.

## The problem

`Construct` launches four components (`basic`, `shipping`, `refund`, and `history`) concurrently. Each writes its own field of `Result`, and none takes a `ctx`:

```go
func Construct(ctx context.Context, basic, shipping, refund, history Component) (*Result, error) {
	var result Result
	var wg sync.WaitGroup

	wg.Add(4)
	go func() { defer wg.Done(); result.Basic = basic() }()
	go func() { defer wg.Done(); result.Shipping = shipping() }()
	go func() { defer wg.Done(); result.Refund = refund() }()
	go func() { defer wg.Done(); result.History = history() }()

	wg.Wait()
	return &result, nil
}
```

Return `&result, nil` when every writer finishes before `ctx`, or `nil, ctx.Err()` without touching `result` if `ctx` ends first.

## Why the naive version is wrong

`wg.Wait()` ignores `ctx`. In the stall test, `history` takes 500ms while `ctx` expires at 100ms, yet `Construct` waits 500ms:

```
--- FAIL: TestConstructRespectsDeadlineWhenAComponentStalls (0.00s)
    check_test.go:81: Construct returned no error; want an error from the 100ms deadline expiring (took 500ms)
```

`TestConstructAlreadyExpiredContextWins` fails for the same reason. `TestConstructReturnsAllFieldsWithAmpleDeadline` passes on the 20ms happy path.

## Approach 1: Check `ctx.Err()` first, then race `wg.Wait()` against `ctx.Done()`

<!-- check:solution -->
```go {2,3,15,17,18,26}
func Construct(ctx context.Context, basic, shipping, refund, history Component) (*Result, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	var result Result
	var wg sync.WaitGroup

	wg.Add(4)
	go func() { defer wg.Done(); result.Basic = basic() }()
	go func() { defer wg.Done(); result.Shipping = shipping() }()
	go func() { defer wg.Done(); result.Refund = refund() }()
	go func() { defer wg.Done(); result.History = history() }()

	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()

	select {
	case <-done:
		return &result, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
```

How it works:

- **Check `ctx.Err()` up front.** When `ctx` is already cancelled and components return instantly, both `done` and `ctx.Done()` become ready together. Without an early return, `select` picks randomly under parallel execution (`GOMAXPROCS > 1`), even though single-core browser runs can mask it.
- **Bridge `wg.Wait()` with one goroutine.** You cannot `select` on `wg.Wait()`, so wait on `wg` and call `close(done)`.
- **Return `nil` when `ctx.Done()` wins.** Background writers may still mutate `result`. Returning `&result` would expose a data race.
- **Disjoint-field writes never race.** Writers only touch `.Basic`, `.Shipping`, `.Refund`, and `.History`, and `wg.Wait()` finishes before any read.

## Approach 2: Skip the `WaitGroup` with a 4-slot buffered channel

```go {2,3,7,14,16,17,18}
func Construct(ctx context.Context, basic, shipping, refund, history Component) (*Result, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	var result Result
	done := make(chan struct{}, 4)

	go func() { result.Basic = basic(); done <- struct{}{} }()
	go func() { result.Shipping = shipping(); done <- struct{}{} }()
	go func() { result.Refund = refund(); done <- struct{}{} }()
	go func() { result.History = history(); done <- struct{}{} }()

	for i := 0; i < 4; i++ {
		select {
		case <-done:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return &result, nil
}
```

Notice two details:

- **Buffer `done` to 4.** Each background writer still sends once after `Construct` leaves on a timeout. An unbuffered channel would leak blocked writers under `synctest`.
- **Check `ctx.Err()` before the loop**. Across four `select` iterations against fast workers, skipping that check fails `TestConstructAlreadyExpiredContextWins` almost every run.
- **Tradeoff:** Approach 1 keeps the count in `sync.WaitGroup` and works well when component counts change. Approach 2 drops `sync` and the waiter goroutine, though the `4` buffer and loop bound must stay in sync.

All tests pass under `go test -race` for both approaches.

## Why still-writing goroutines don't leak, and why `result` outlives `Construct`

**Does returning early leak the component goroutines?** No. In Approach 1, each writer calls `wg.Done()` and exits, and the waiter closes `done` cleanly. In Approach 2, each writer drops its token into the size-4 buffer and exits.

**Why does `result` stay valid after `Construct` returns?** Go moves captured variables to the heap. Any live goroutine keeping an address reachable triggers heap allocation:

```
$ go build -gcflags="-m" -o /dev/null ./32-fanout-deadline-race/ 2>&1 | grep "moved to heap"
32-fanout-deadline-race/main.go:45:6: moved to heap: result
32-fanout-deadline-race/main.go:46:6: moved to heap: wg
```

In Approach 1, both `result` and `wg` escape to the heap because background goroutines capture their addresses. In Approach 2, `result` escapes for the same reason, while no `WaitGroup` exists to allocate.

## Key takeaways

- Check `ctx.Err()` before racing when an already-cancelled `ctx` must deterministically win over fast work.
- You cannot `select` on `wg.Wait()` directly; close a `done` channel or count exact sends on a buffered channel.
- Returning early stops waiting, not the background writers, so return `nil` on the timeout path.
- Escape analysis keeps `&result` alive on the heap until every writer finishes.
