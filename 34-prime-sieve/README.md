# Concurrent Prime Sieve: A Growing Pipeline That Must Learn to Shut Down

This follows Rob Pike's concurrent prime sieve from his 2012 Go
Concurrency Patterns talk. The pipeline grows one stage for each prime
found:

```
generate ─▶ filter(2) ─▶ filter(3) ─▶ ... ─▶ Primes reads n
2,3,4,...   drops ×2     drops ×3
```

`generate` emits 2, 3, 4, 5, and so on forever. Every value that passes
all stages is prime. Each prime causes `Primes` in [main.go](./main.go)
to add one `filter` stage, reaching `n+1` goroutines in total.

Both `generate` and `filter` take a `done` channel and already watch
`<-done` on every send and receive, as in
[07-or-done-channel](../07-or-done-channel). Do not change either
function. Today, `Primes` passes `nil`, so `<-done` never fires.

## The bug

Every prime `Primes` returns is right, yet all `n+1` goroutines keep
running after `Primes` returns:

```
Primes(3) returns [2, 3, 5] and exits with done == nil
        │
generate:  out <- 14   ⇐ blocks sending downstream
filter(2): out <- 13   ⇐ blocks sending downstream
filter(3): out <- 11   ⇐ blocks sending downstream
filter(5): out <- 7    ⇐ blocks sending downstream (4 leaked)
```

Calling `Primes(50)` in a loop leaks 51 more goroutines per call.

## Your task

Fix `Primes` in [main.go](./main.go) so [check_test.go](./check_test.go)
passes. Once `Primes` collects `n` primes, signal `generate` and every
`filter` stage to stop instead of leaving them leaked. Keep the
signature unchanged:

```go
func Primes(n int) []int
```

## Test your solution

```
go test
go test -race
```
