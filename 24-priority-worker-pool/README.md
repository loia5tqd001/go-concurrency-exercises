# Priority Worker Pool: Urgent Jobs Shouldn't Wait Behind a Backlog

`Scheduler` in [main.go](./main.go) runs submitted jobs on one worker
goroutine. One worker makes completion order deterministic because
workers never race to pick the next job.

When the worker finishes a job, it must pick the highest-`Priority`
waiting job next. An urgent job must not wait behind a low-priority
backlog.

This builds on the [worker-pool exercise](../11-worker-pool), which
drains a shared queue in FIFO order. Today `Scheduler` still uses a plain
buffered channel that cannot reorder queued jobs:

```
submit order:   1(p1)  2(p1)  3(p1)  4(p1)  5(p1)  6(p1)  7(p10)

today - jobs chan Job (FIFO, buffered):
  [1][2][3][4][5][6][7] ──▶ worker drains strictly in send order
                            job 7 (p10) finishes dead last

goal - priority queue, ties broken by arrival order:
  [7][1][2][3][4][5][6] ──▶ worker always pops highest-Priority
   ▲                        job currently waiting
   └─ job 7 jumps ahead of queued low-priority jobs
```

## Your task

Replace the waiting queue in [main.go](./main.go) so all tests in
[check_test.go](./check_test.go) pass:

- Always pick the highest-`Priority` waiting job when ready.
- Break equal-priority ties by earliest submission order (FIFO).
- Block without busy polling when the queue is empty, and wake safely on
  `Submit`.
- Keep the `time.Sleep(20 * time.Millisecond)` simulated work inside the
  worker loop so waiting jobs queue while job 1 runs.

Keep these types and methods unchanged:

```go
type Job struct {
	ID       int
	Priority int
}

func NewScheduler() *Scheduler
func (s *Scheduler) Submit(job Job)
func (s *Scheduler) Completed() <-chan int
```

## Test your solution

```
go test
go test -race
```
