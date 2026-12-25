# Graceful SIGINT Killing — Suggested Solutions

> **Spoiler warning.** This file contains full worked solutions for `04-graceful-sigint/`. Try solving it yourself first. Come back if you are stuck or want to compare approaches.

## The problem

`MockProcess.Run()` blocks forever and prints a dot every second. Ctrl-C
normally stops the process at once. The exercise adds two behaviors:

1. On the first SIGINT, call `proc.Stop()` and try a graceful shutdown.
2. On a second SIGINT, stop the program at once.

The mock's `Stop()` never returns. The comment says it will not succeed.
A solution that waits only for `Stop()` will hang. It must also listen
for a second signal or a timeout.

```go
func main() {
	proc := MockProcess{}
	proc.Run() // blocks forever
}
```

There is no `signal.Notify` call. The default SIGINT behavior applies. The
first Ctrl-C stops the process. `proc.Stop()` never runs.

`check_test.go` starts this scaffold as a subprocess. It sends real
`os.Interrupt` signals. The starting version fails:

```
$ go test -v ./04-graceful-sigint/...
=== RUN   TestFirstSigintTriesGracefulStopWithoutExiting
    check_test.go:116: timed out after 5s waiting for output containing "Stopping process"; got:
        Process running...
--- FAIL: TestFirstSigintTriesGracefulStopWithoutExiting (5.12s)
=== RUN   TestSecondSigintForcesPromptExit
    check_test.go:138: timed out after 5s waiting for output containing "Stopping process"; got:
        Process running...
--- FAIL: TestSecondSigintForcesPromptExit (5.13s)
FAIL
```

## Approach 1: buffered signal channel + `select` (recommended)

The common Go pattern has three parts. Listen for `os.Interrupt` on a
buffered channel. Run the process in its own goroutine. Run `Stop()` in
another goroutine. Then `main` can still listen for a second signal.

<!-- check:solution -->
```go {15,16,25-28,33-38}
package main

import (
	"fmt"
	"os"
	"os/signal"
)

func main() {
	// Create a process
	proc := MockProcess{}

	// Register interest in SIGINT before starting the process. Buffer
	// capacity 2 holds both the first and a forced second signal.
	sigChan := make(chan os.Signal, 2)
	signal.Notify(sigChan, os.Interrupt)

	// Run the process (blocking) in the background
	go proc.Run()

	// Block until the first signal is received
	<-sigChan
	fmt.Println("\nFirst signal received, stopping process gracefully...")

	// Try to stop the process gracefully in its own goroutine, so main
	// stays free to keep listening for a second signal.
	stopped := make(chan struct{})
	go func() {
		proc.Stop()
		close(stopped)
	}()

	// Wait for the graceful stop or a second signal to kill it at once.
	select {
	case <-stopped:
		fmt.Println("Process gracefully stopped")
	case <-sigChan:
		fmt.Println("Second signal received, killing process")
		os.Exit(1)
	}
}
```

### Why this works

- Calling `signal.Notify` before `go proc.Run()` registers SIGINT handling
  right away.
- The buffered channel holds both signals. A capacity of 2 ensures the
  runtime does not drop signals while `Stop()` runs.
- `go func() { proc.Stop(); close(stopped) }()` keeps `main` free. A direct
  `proc.Stop()` call would never return, so `main` could not read a second
  `<-sigChan`. The goroutine lets `select` wait for both outcomes.
- `os.Exit(1)` on the second signal stops at once without waiting.

`check_test.go` sends real `os.Interrupt` signals and passes both
`TestFirstSigintTriesGracefulStopWithoutExiting` and
`TestSecondSigintForcesPromptExit` under `go test -race`.

## Approach 2: bound the wait with a `context.Context` timeout (alternative)

Approach 1 waits for a second signal or a clean stop. This variant adds a
timeout as a third exit path. The program can stop after a grace period
even if nobody sends another Ctrl-C:

```go {20,35}
package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"time"
)

func main() {
	proc := MockProcess{}
	sigChan := make(chan os.Signal, 2)
	signal.Notify(sigChan, os.Interrupt)
	go proc.Run()

	<-sigChan
	fmt.Println("\nShutting down gracefully (Ctrl-C again to force)...")

	// Bound how long we wait for a graceful stop.
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	stopped := make(chan struct{})
	go func() {
		proc.Stop()
		close(stopped)
	}()

	select {
	case <-stopped:
		fmt.Println("Stopped gracefully")
	case <-sigChan:
		fmt.Println("Second interrupt - killing now")
		os.Exit(1)
	case <-ctx.Done():
		fmt.Println("Graceful shutdown timed out - killing now")
		os.Exit(1)
	}
}
```

This keeps the second-signal exit. It adds `ctx.Done()` as a third
`select` case. The program also gives up after 10 seconds. This helps in
systemd or containers, where nobody may send a second signal.

This variant passes `check_test.go` unchanged. The first SIGINT reaches
`proc.Stop()`. The second SIGINT forces a fast exit before the timeout.

## Key takeaways

- A call may never return. Do not block `main` inside it if `main` must
  keep listening. Use a goroutine and a `select`.
- `signal.Notify` needs a buffered channel. An unbuffered channel can drop
  signals if the runtime cannot deliver without blocking.
- Use `select` to wait for work, a signal, and maybe a timeout. This
  pattern fits any graceful shutdown with a forced fallback.
- `os.Exit()` skips deferred calls and cleanup. Use it only as a last
  resort.
