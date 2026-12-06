# Replicated Requests: Racing Redundant Calls for Lower Tail Latency

`FetchFastest` in [main.go](./main.go) sends one request to several
`Replica` handlers in [mockreplica.go](./mockreplica.go) at once. It
returns the first response so one slow replica never stalls the caller.

Today, `FetchFastest` returns the first answer, but it leaks every
loser:

```
                  ┌─▶ replica-A r(nil) ─▶ sleeps full delay
FetchFastest ─────┼─▶ replica-B r(nil) ─▶ wins ─▶ returns value
                  └─▶ replica-C r(nil) ─▶ sleeps full delay
```

Each replica receives a `nil` `done` channel, which never closes. Losing
replicas keep sleeping for their full delay instead of stopping early.

Goal: every losing replica stops as soon as one replica wins, or when
the caller's `done` closes:

```
                  ┌─▶ replica-A r(stop) ─▶ exits early
FetchFastest ─────┼─▶ replica-B r(stop) ─▶ wins ─▶ returns value
                  └─▶ replica-C r(stop) ─▶ exits early
                       (winner or caller done closes stop)
```

## Your task

Fix `FetchFastest` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass. Give every replica a stop
channel, and close it when a winner responds or the caller's `done`
closes.

Keep these signatures unchanged:

```go
type Replica func(done <-chan struct{}) (string, error)

func FetchFastest(done <-chan struct{}, replicas ...Replica) (string, error)
```

- Return an error when `len(replicas) == 0`.
- Call every replica concurrently, return the first `(value, error)`
  result, and ignore later results.
- Launch every replica even when `done` is already closed at entry.
  Closing `stop` cancels each replica
  (`TestFetchFastestClosedDoneCancelsEarly` checks every replica).
- Cancel all replicas when either a winner responds or caller `done`
  closes.

## Test your solution

```
go test
go test -race
```
