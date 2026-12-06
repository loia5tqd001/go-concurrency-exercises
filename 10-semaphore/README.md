# Semaphore: Bounding Parallelism Against a Rate-Limited API

`FetchAll` sends each request to `FlakyAPI.Call` in
[mockapi.go](./mockapi.go). The mock API allows only a few concurrent
calls. When more run at once, extra calls fail with
`ErrTooManyConcurrentRequests`.

```
today (broken):                   goal:
12 calls, fired all at once       12 calls, gated to 2 slots
  │   │   │   │   │                 │   │   │   │   │
  ▼   ▼   ▼   ▼   ▼                 ▼   ▼   ▼   ▼   ▼
api.Call ×12 at once ─▶ ERROR     [ 2 slots ] ─▶ queue here
                                      │
                                      ▼
                                  api.Call (<= 2 in flight)
```

Today, `FetchAll` in [main.go](./main.go) starts every request at once,
so most calls fail.

## Your task

Update `FetchAll` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- Build your own counting semaphore with a buffered `chan struct{}`. Do
  not import `golang.org/x/sync/semaphore` or any semaphore package.
- Pick a fixed cap below `NewFlakyAPI(3)`. `check_test.go` checks that
  max concurrency is at most `2` and finishes 10×100ms calls under 600ms,
  so a cap of `2` passes both checks.
- Keep `FetchAll` concurrent. Do not serialize calls one by one.
- Keep results in the same slice order as `reqs`.

Keep this signature:

```go
func FetchAll(api *FlakyAPI, reqs []string) []string
```

## Test your solution

```
go test
go test -race
```
