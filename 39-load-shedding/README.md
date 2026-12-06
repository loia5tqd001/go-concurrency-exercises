# Load Shedding: Reject Fast Instead of Blocking the Hot Path

`Queue` in [main.go](./main.go) is a fixed-size worker pool processing
`Job`s sent via `Submit`. Think of a telemetry client where requests call
`Submit` to record metrics. Meanwhile, a background pool batches and ships
metrics asynchronously. Recording a metric must never slow down a
request.

```
today: Submit(job) ─▶ jobs <- job ─▶ waits for room if full

goal:  Submit(job) ─▶ room right now? ─▶ yes ─▶ queued at once
                          │
                         no ─▶ return ErrOverloaded at once
```

Today, `Submit` sends synchronously on a bounded channel. When the buffer
and workers are full, the next `Submit` blocks waiting for room, stalling
the caller's hot path.

## Your task

Fix `Submit` in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass. When `jobs` has no room right
now, return `ErrOverloaded` immediately instead of waiting.

Keep these signatures unchanged:

```go
func NewQueue(workers, capacity int) *Queue
func (q *Queue) Submit(job Job) error
```

You should not need to change `Job` or `worker`.

## Contrast with 18's backpressure

[18](../18-bounded-pipeline-backpressure) is the mirror image. Both
exercises use a bounded channel feeding workers, yet answer saturation
in opposite ways. In 18, the producer exists to feed the pipeline, so
slowing it is healthy backpressure. Here, hot-path callers must drop
telemetry or degrade instead of waiting on a full queue.

<details>
<summary>Hint, if you're stuck</summary>

`select` with a `default` branch tries a channel send once without
waiting:

```go
select {
case ch <- v:
	// sent
default:
	// nobody ready right now
}
```

</details>

## Test your solution

```
go test
go test -race
```
