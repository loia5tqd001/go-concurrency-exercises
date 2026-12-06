# Concurrent Map-Reduce: Parallel Word Count

`WordCount` counts words across many text chunks using map-reduce. In
the map phase, goroutines count words per chunk in separate local Go
`map[string]int` values. In the reduce phase, one goroutine merges all
partial counts. Two goroutines must never write to one Go map together.

Today in [main.go](./main.go), `WordCount` scans chunks one by one into a
single shared map, waiting `time.Sleep(ProcessDelay)` from
[mockchunks.go](./mockchunks.go) between chunks:

```
today: 1 goroutine, 10 chunks × 30ms (~300ms)
  chunk0 ─▶ chunk1 ─▶ ... ─▶ chunk9 ─▶ result map

goal: 10 map goroutines + 1 reduce step (~30ms)
  chunk0 ─▶ local map0 ─┐
  ...                   ├─▶ reduce (1 goroutine) ─▶ result map
  chunk9 ─▶ local map9 ─┘
```

## Your task

Rewrite `WordCount` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- Run chunks concurrently in the map phase while keeping
  `time.Sleep(ProcessDelay)` inside each chunk worker (`< 100ms` budget).
- Give each chunk worker its own local Go `map[string]int`. Do not
  share a mutable map across map workers.
- Merge all local partial maps into one result map after all map workers
  finish.

Keep this signature:

```go
func WordCount(chunks []string) map[string]int
```

## Test your solution

```
go test
go test -race
```

Run `go test -race` locally too, since the browser runner has no race
detector for shared map writes.
