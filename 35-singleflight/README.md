# Your Own singleflight: Deduping In-Flight Duplicate Calls

This is a small version of
[`golang.org/x/sync/singleflight`](https://pkg.go.dev/golang.org/x/sync/singleflight)'s
`Group`. N concurrent `Do` calls for the same key share one `fn` call
(implemented as `Call` in [mockbackend.go](./mockbackend.go)). Duplicates
do not invoke `fn` again.

```
today (broken):                    goal:
3 concurrent Do("k", fn)           3 concurrent Do("k", fn)
   │      │      │                    │      │      │
   ▼      ▼      ▼                    └──┬───┴──────┘
  fn()   fn()   fn()  ← 3 calls     first caller runs fn() ONCE
                                                 │
                                    other 2 wait, share (v, err),
                                    report shared = true
```

Today, `Do` in [main.go](./main.go) calls `fn` directly on the calling
goroutine, so `shared` is always `false` and nothing is deduplicated.

**This is not exercise 17 again.** `Future` in [17](../17-future-promise)
caches one result forever per key. This `Group` also uses keys, but it
never caches. Once a call for `key` finishes, `Group` deletes the entry:

```
no "k" ─Do("k")─▶ insert entry, leader runs fn ─▶ delete entry
  ▲                                                    │
  └──────────── next Do("k") starts fresh ─────────────┘
```

Only callers that overlap with an in-flight call share its `(v, err)`
result, including **errors**.

## Your task

Fix `Group` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass:

- The zero-value `var g Group` must work without a constructor.
- `Do(key string, fn func() (int, error)) (v int, err error, shared bool)`
  allows at most one active `fn` call per key.
- Later callers arriving while the same key runs wait for that call and
  return its `(v, err)` with `shared = true`.
- The leader caller that ran `fn` returns `shared = false` (unlike
  `x/sync/singleflight`, which returns `shared = true` for the leader
  too when waiters joined).
- Once the call finishes, forget `key` so the next `Do(key, ...)` starts
  a fresh call.
- Safe for concurrent calls across any number of goroutines and keys.

Keep the signature unchanged:

```go
func (g *Group) Do(key string, fn func() (int, error)) (v int, err error, shared bool)
```

## Why this pattern matters

This pattern prevents a **cache stampede** (or **thundering herd**)
when a popular key expires and many callers miss at once. One request
fetches the data while overlapping callers share its result.

For production code, use `golang.org/x/sync/singleflight`, which adds
panic recovery across waiters.

## Test your solution

```
go test
go test -race
```
