# Tee Channel, Independent Closing: Racing a Fast Consumer Past a Silent One

This exercise follows [14](../14-tee-channel). `StartSensor(done, count)`
in [mocksensor.go](./mocksensor.go) sends `count` readings, one every
5ms, and then closes. `Tee` duplicates the stream so two readers get
every reading in order.

Exercise 14 already delivers values to `out1` and `out2` without fixed
send ordering. However, today in [main.go](./main.go), a single goroutine
holds each value until both outputs receive it. If `out2` never reads,
that goroutine stalls forever and `out1` never closes.

```
today: in ─▶ [1 loop waits on BOTH] ─┬─▶ out1
                                      └─▶ out2 (unread)
       stalled out2 blocks next read ─▶ out1 never closes

goal:  in ─┬─▶ [out1 queue & closer] ─▶ out1 closes once drained
           └─▶ [out2 queue & closer] ─▶ out2 closes once drained
       a silent consumer never delays closing the fast output
```

## Your task

Update `Tee` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- Let each output advance and close on its own. Once `in` closes and all
  values reach `out1`, close `out1` right away even if `out2` is unread
  (and the reverse).
- Keep all tests from Exercise 14 passing: both consumers receive every
  value in order regardless of speed.
- If `done` closes, stop reading and close both outputs promptly.

Keep this signature:

```go
func Tee(done <-chan struct{}, in <-chan int) (<-chan int, <-chan int)
```

## Test your solution

```
go test
go test -race
```
