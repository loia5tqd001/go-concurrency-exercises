# Bounded Pipeline with Backpressure

`RunPipeline` moves items from a fast producer to a slow consumer using
a bounded channel. When the consumer falls behind, the producer must wait
instead of filling memory with unconsumed work.

Today in [main.go](./main.go), it buffers every item into a slice first:

```
Today: producer finishes all 20 items before consume(0) starts
  produce(0) .. produce(19) ─▶ []T{all 20} ─▶ consume(...)
```

Memory grows with `itemCount`, and the slow consumer never throttles the
producer. Here the caller defines `consume` using `SlowConsume` in
[mockslowconsumer.go](./mockslowconsumer.go) (50ms per item).

## Your task

Update `RunPipeline` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

```go
func RunPipeline[T any](itemCount int, produce func(i int) T, consume func(item T))
```

- Connect one producer goroutine and the consumer with a small bounded
  channel (e.g. size 2). `maxAllowedGap` is `5`.
- Keep `produce` and `consume` running concurrently. Do not buffer all
  items in a slice first.
- Close the channel after `produce` finishes item `itemCount - 1`, then
  wait until `consume` finishes every item before returning.
- Call `produce(i)` once for each `0..itemCount-1` and pass its result to
  `consume` once.

```
Goal: a bounded channel throttles the producer
  produce(i) ─▶ ch (fixed small cap) ─▶ consume(item)
   goroutine     buffered channel         range loop
  once ch is full, next ch <- blocks until consume drains one
```

## Test your solution

```
go test
go test -race
```
