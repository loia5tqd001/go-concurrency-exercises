# Or-Done Channel: Stopping a Monitoring Feed Cleanly

`StartMetricStream` in [mockmonitor.go](./mockmonitor.go) sends a metric
reading every 20 ms and never closes its channel. It cannot tell when
the reader stops.

`orDone(done, c)` wraps `c` in a new unbuffered channel `out`. Do not
use `return c`. Closing `done` stops the forwarder goroutine and closes
`out` without leaking.

Right now `orDone` in [main.go](./main.go) returns `c` unchanged:

```
Today:  c ───────────────────────▶ out   (out IS c, literally)
        close(done) ✗ ignored; no forwarder goroutine runs

Goal:   c ──▶ [forwarder] ──▶ out (unbuffered)
                 │          │
             <-done or   out<-v or
               <-c        <-done
        close(done) ──▶ forwarder exits ──▶ close(out)
```

## See the bug by running it

`main.go` reads five values, closes `done`, and waits 200 ms:

```
go run .
metric: 1
...
metric: 5
done reading, done closed - checking whether orDone stopped...
unexpected: got a value after done closed: 6
```

When `orDone` works, the final read sees `ok == false`.

## Your task

Update `orDone` in [main.go](./main.go) to pass [check_test.go](./check_test.go):

- Allocate a new unbuffered output channel (`make(chan int)`).
- Start a goroutine that forwards values from `c` to `out` until
  either `c` closes (`!ok`) or `done` closes.
- Check `<-done` in `select` on both the read from `c` and the send to
  `out`. Either side can block forever.
- Close `out` with `defer` so every exit closes it once.

Keep this signature:

```go
func orDone(done <-chan struct{}, c <-chan int) <-chan int
```

## Test your solution

```
go test
go test -race
```
