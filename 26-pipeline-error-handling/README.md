# Pipeline Error Handling: Result Values Instead of Aborting

`ProcessReadings` in [main.go](./main.go) runs a two-stage pipeline.
Stage 1 (`parse`) converts raw sensor strings to integers. Stage 2
(`reciprocal`) validates that each valid integer is nonzero.

A reading can fail in two ways: non-integer text or `0`. `reciprocal`
does not compute `1 / Value` because integers cannot hold fractions.
It only rejects `0` with `ErrDivideByZero`.

Today, one bad reading stops the whole batch. The stage returns early
and closes its output, so later readings disappear:

```
TODAY - 8 readings in, 1 result out

readings: "10" "abc" "5" "0" "-3" "xyz" "0" "7"
     │
     ▼
parse: index 1 "abc" fails Atoi ─▶ return, close(out)
     │ indices 2..7 are skipped
     ▼ unbuffered chan Result
reciprocal: sees index 0 only, then its input closes
     │
     ▼
ProcessReadings: 1 result for 8 readings

GOAL - 8 readings in, 8 results out, in order

readings: "10" "abc" "5" "0" "-3" "xyz" "0" "7"
     │
     ▼
parse: one Result per reading, never aborts
     │ ok ─▶ Value: n, Err: nil  |  bad ─▶ Value: 0, Err: err
     ▼ unbuffered chan Result
reciprocal: Err != nil ─▶ pass through unchanged
     │      Value == 0 ─▶ set ErrDivideByZero, keep going
     ▼ unbuffered chan Result
ProcessReadings: 8 results, in input order
```

## Your task

Update `parse` and `reciprocal` in [main.go](./main.go) so every input
reading produces one `Result` in [check_test.go](./check_test.go):

```go
type Result struct {
	Value int
	Err   error
}
```

- **`parse(done <-chan struct{}, readings []string) <-chan Result`**
  emits one `Result` per reading in input order. On success, send
  `Result{Value: n, Err: nil}`. On error, send `Result{Value: 0, Err:
  <non-nil>}` and continue to the remaining readings.
- **`reciprocal(done <-chan struct{}, in <-chan Result) <-chan Result`**
  forwards any `Result` with `Err != nil` unchanged without inspecting its
  `Value`. Otherwise, keep `Value` unchanged if nonzero, or set `Err` to
  `ErrDivideByZero` when `Value == 0`, and keep reading.
- **`ProcessReadings(done <-chan struct{}, readings []string) []Result`**
  connects `parse -> reciprocal` and drains the output into `[]Result`.

Keep both stage output channels unbuffered and honor `done`, as in the
[pipeline](../08-pipeline) and [cancellation](../09-context-cancellation)
exercises. Keep `Result`, all three function signatures, and
`ErrDivideByZero` unchanged.

## Test your solution

```
go test
go test -race
```
