# Limit Service Time for Free-Tier Users

A mock server ([mockserver.go](./mockserver.go)) simulates users sending
video jobs. Each free user gets 10 seconds of processing time total
across all requests. Premium users have no limit.

`HandleRequest` runs `process` for a `*User`. It returns `true` if
`process` finishes within quota, and `false` if the quota runs out. Go
cannot forcibly kill a running goroutine, so `HandleRequest` stops
waiting once the timer fires:

```
HandleRequest(process, u)
        │
        ▼
  premium user? ──yes──▶ process() finishes, ok=true
        │no
        ▼
  free user: remaining quota (10s total across all calls)
        │
        ├──▶ finishes in time ──▶ ok=true, charges used time
        └──▶ hits quota limit ──▶ returns ok=false at once,
                                  charges remaining time
                                  (process finishes in background)
```

Right now `HandleRequest` in [main.go](./main.go) ignores both user type
and quota. It runs `process()` inline and always returns `true`.

## The double-spend trap

Requests for one user can overlap. Checking the quota and recording
used time must happen safely together:

```
request A: sees 10s left ──▶ ... sleeps 6s ...
request B: sees 10s left ──▶ ... sleeps 6s ...
           both saw room ─▶ 12s spent on a 10s quota
```

Two 6-second requests must not both pass a 10-second quota. Yet a 1s call
and an overlapping 2s call both succeed. Together they use only 3s.

## Your task

Update `User` and `HandleRequest` in [main.go](./main.go) to pass all
tests in [check_test.go](./check_test.go):

```go
func HandleRequest(process func(), u *User) bool
```

- Keep `ID`, `IsPremium`, and exported `TimeUsed` on `User` so keyed
  literals like `&User{ID: 1, IsPremium: false}` keep compiling. You may
  change `TimeUsed` from `int64` to `time.Duration` for sub-second
  accuracy, and add unexported fields.
- Premium users (`u.IsPremium == true`) always run `process` to
  completion and return `true`.
- Free users share a 10-second lifetime quota across all requests. Return
  `true` when `process` finishes in time, and `false` when killed or
  rejected.
- Once quota reaches zero, return `false` right away (under 500ms)
  without waiting for `process`.
- Serialize or coordinate calls per user based on actual elapsed time,
  not worst-case guesses.

## Test your solution

```
go test
go test -race
```

The browser runner has no race detector, so run `go test -race` locally
too.
