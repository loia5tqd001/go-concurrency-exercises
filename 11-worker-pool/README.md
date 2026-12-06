# Worker Pool: Batch Job Processor with Partial Failures

`ProcessJobs` takes a slice of `Job` values and runs each with `RunJob`
in [mockjobs.go](./mockjobs.go). `RunJob` sleeps, then returns
`ErrJobFailed` or `nil`. `ShouldFail` controls whether it fails.

Today, `ProcessJobs` in [main.go](./main.go) runs jobs one at a time, so
total time grows with job count:

```
today (sequential):
  job0 ──▶ RunJob ──▶ job1 ──▶ RunJob ──▶ job2 ──▶ ...
                      (1 goroutine, 1 job at a time)

goal (fixed-size worker pool):
  job0 ┐
  job1 ├──▶ jobs chan ──▶ worker 1 ─┐
  ...  ┘                  worker N ─┴──▶ results chan ──▶ []Result
                     (N is small and FIXED)
```

## Your task

Update `ProcessJobs` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- Start a small fixed worker pool (for example `4` workers;
  `TestProcessJobsIsBounded` fails above `20`).
- Feed every `Job` through a channel so workers call `RunJob` concurrently.
- Send each `Result` to a results channel and close it in a separate
  goroutine once all workers finish.
- Run every job once without drops, duplicates, or races. Order does not
  matter.

Keep this signature:

```go
func ProcessJobs(jobs []Job) []Result
```

## Test your solution

```
go test
go test -race
```
