# Or-Channel Combinator: Combining Independent Shutdown Triggers

A service may need to stop when any trigger fires: a failed health
check, an admin shutdown, or a deadline. Each trigger is a
`<-chan struct{}` that closes when it fires. `or` combines any number
of these channels into one signal channel.

```
today (broken):             goal:
channels[0] ─▶ watched      channels[0] ─┐
channels[1] ·· ignored      channels[1] ─┼─▶ combined closes
channels[2] ·· ignored      channels[2] ─┘   on ANY closed input
```

Today in [main.go](./main.go), `or` watches only `channels[0]`. Closing
another input never closes the combined output.

## Your task

Update `or` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- With zero inputs, return a non-nil channel (`make(chan struct{})`)
  that never closes.
- With one input, close or relay cleanly without leaking a goroutine if
  that channel never closes (`return channels[0]` handles both).
- With two or more inputs, close the returned channel promptly once any
  input closes, and let all internal goroutines exit cleanly.

Keep this signature:

```go
func or(channels ...<-chan struct{}) <-chan struct{}
```

## Test your solution

```
go test
go test -race
```
