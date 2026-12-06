# Limit your crawler

The crawler asks for many pages at the same time. This puts too much
load on the web server. Change the code so it starts at most one page
request each second. Keep the crawler concurrent.

Right now every `go Crawl(...)` goroutine calls `fetcher.Fetch` as
soon as it starts. A group of URLs becomes a burst of requests:

```
today: goroutine A ─▶ Fetch (t=0.00s)
       goroutine B ─▶ Fetch (t=0.00s)
       goroutine C ─▶ Fetch (t=0.01s)  ← hammers the server
       goroutine D ─▶ Fetch (t=0.01s)

goal:  goroutine A ─▶ Fetch (t=0s) ─┐
       goroutine B ─▶ Fetch ········┼─▶ one shared gate,
       goroutine C ─▶ Fetch ········┤   at most 1 Fetch/sec
       goroutine D ─▶ Fetch ········┘   while crawls run cleanly
```

The goroutines can still run together. Only the `Fetch` call waits for
its turn.

## Your task

Update [main.go](./main.go) so the crawler starts at most one
`fetcher.Fetch` per second across all goroutines. Keep this signature:

```go
func Crawl(url string, depth int, wg *sync.WaitGroup)
```

- Keep `go Crawl(...)` concurrent. Do not drop goroutines or run the
  crawl sequentially.
- Gate `fetcher.Fetch` after the `depth <= 0` return check. See
  [mockfetcher.go](./mockfetcher.go) for the mock fetcher.
- [check_test.go](./check_test.go) runs `main()` and times every `Fetch`.
  Expect a valid run to take about 13 seconds.

## Hint

Three lines can solve this. See the
[Go rate-limiting guide](https://go.dev/wiki/RateLimiting).

## Test your solution

```
go test
go test -race
```

A passing run takes about 13 seconds:

```
PASS
ok  	.../00-limit-crawler	13.009s
```

An unmodified scaffold fails at once:

```
    check_test.go:49: There exists a two crawls that were
        executed less than 1 second apart.
    check_test.go:50: Solution is incorrect.
--- FAIL: TestMain (0.00s)
FAIL
FAIL	.../00-limit-crawler	0.17s
```
