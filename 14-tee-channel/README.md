# Tee Channel: Duplicating a Sensor Stream to Two Consumers

`StartSensor` in [mocksensor.go](./mocksensor.go) sends `count`
readings, one every 5ms, then closes its channel. Two consumers need
every reading in order, even if one reads slowly.

`Tee` in [main.go](./main.go) should copy every value from `in` to two
separate outputs. Today it returns `in, in`, so both consumers compete
for each value and lose half the stream.

```
TODAY - returns in twice; Tee starts no goroutine

  in (5ms) ══▶ same channel ──┬──▶ out1 (gets half)
                              └──▶ out2 (gets other half)

GOAL - one tee goroutine forwards each value to both outputs

  in (5ms) ──▶ tee goroutine ──┬──▶ out1 ──▶ reader 1 (0..9)
                               └──▶ out2 ──▶ reader 2 (0..9)
  close(done) ──▶ stops tee, closes both outputs at once
```

## Your task

Update `Tee` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- Create two unbuffered output channels (`out1`, `out2`) and return
  them. Do not return buffered channels to queue past `done`.
- Copy every value from `in` to both outputs in order. Use an inner
  `select` with local copies so a slow consumer never stalls the other.
- Watch `done` on both reading from `in` and sending to `out1`/`out2`.
- Close both outputs when `in` closes or `done` closes. No extra values
  may appear after `done` closes.

Keep this signature:

```go
func Tee(done <-chan struct{}, in <-chan int) (<-chan int, <-chan int)
```

## Test your solution

```
go test
go test -race
```
