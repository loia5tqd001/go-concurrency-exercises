# Dining Philosophers: Deadlock Avoidance

Five philosophers sit around a round table with one shared fork between
each pair. A philosopher needs both the left and right fork to eat, then
returns both forks.

Today in [main.go](./main.go), every philosopher picks up the left fork
first, pauses `time.Sleep(time.Millisecond)`, and then tries the right
fork. Everyone can grab one fork and block waiting for a neighbor's fork
around the circle forever:

```
P0 holds F0, wants F1 ──▶ held by P1
P1 holds F1, wants F2 ──▶ held by P2
P2 holds F2, wants F3 ──▶ held by P3
P3 holds F3, wants F4 ──▶ held by P4
P4 holds F4, wants F0 ──▶ held by P0  ◀── circular wait deadlock
```

## Your task

Fix `Dine` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- Let every philosopher finish all `mealsToEat` meals without deadlocking
  for any `numPhilosophers >= 2` and any schedule.
- Break the cycle with a standard deadlock-avoidance method (such as
  lower-index-first fork order or an arbitrator limit). The 1ms pause in
  the starter only exposes the circular wait; remove it once ordered,
  rather than relying on timing.
- Keep `numPhilosophers >= 2` (`1` philosopher has only one fork).

Keep this signature:

```go
func Dine(numPhilosophers, mealsToEat int) (totalMealsEaten int32)
```

Running `main()` on the starter usually deadlocks because of the
fork-order bug, while the tests catch hangs with a timeout.

## Test your solution

```
go test
go test -race
```
