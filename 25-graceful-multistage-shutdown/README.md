# Graceful Multi-Stage Shutdown: Knowing When a Worker Pool Has REALLY Finished

`Start` in [main.go](./main.go) launches a small fixed-size pool of
worker goroutines. Each worker reads items from `jobs` and calls
`process` on each item until `jobs` closes.

Shutdown happens in two stages. First, the producer closes `jobs`. Then
all four workers finish active `process` calls before the pool signals
completion. This matters when a caller closes a file, database, or
socket right after waiting on `done`. Closing too early cuts off
in-flight work.

```
jobs producer ──▶ jobs (chan int) ──▶ closed after last send
                        │
        ┌───────────────┼───────────────┬───────────────┐
        ▼               ▼               ▼               ▼
    worker 1         worker 2        worker 3        worker 4
    range jobs {     range jobs {    range jobs {    range jobs {
      process(i)       process(i)      process(i)      process(i)
    }                }               }               }

TODAY: Start closes done right away, while workers still run
GOAL:  done closes after every worker finishes its last process
```

## Your task

Fix `Start` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass. `Start` must still return `done`
immediately, while waiting concurrently until every worker leaves
`range jobs` and closes `done`.

Keep this signature unchanged:

```go
func Start(jobs <-chan int, process func(item int)) <-chan struct{}
```

## Test your solution

```
go test
go test -race
```
