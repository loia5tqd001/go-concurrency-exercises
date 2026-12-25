# Fan-Out, Fan-In: Concurrent Thumbnail Generation — Suggested Solutions

> **Spoiler warning.** This file contains full worked solutions for `06-fan-out-fan-in/`. Try solving it yourself first. Come back if you are stuck or want to compare approaches.

## The problem

`GenerateThumbnails` receives image URLs. It calls `ProcessImage` for each
URL and builds a `Thumbnail`. `ProcessImage` takes `ProcessingLatency`,
which is 150ms. Each URL is independent.

The given implementation is a plain sequential loop:

```go
func GenerateThumbnails(urls []string) []Thumbnail {
	thumbnails := make([]Thumbnail, 0, len(urls))

	for _, url := range urls {
		thumbnails = append(thumbnails, ProcessImage(url))
	}

	return thumbnails
}
```

Your task is to run the work across several goroutines. Then collect the
results into one slice. Do not drop or repeat a URL. Do not create a data
race. Keep the signature
`func GenerateThumbnails(urls []string) []Thumbnail`.

## Why the naive version is wrong

The starting code is correct. It does not produce bad output. It passes
`TestGenerateThumbnailsCorrectness` and
`TestGenerateThumbnailsConcurrentCorrectness`. It never drops or repeats
a URL. One goroutine cannot race on the result slice.

It fails `TestGenerateThumbnailsConcurrency`. This test uses
`synctest.Test` and a fake clock. It requires the call to finish well
under 500ms. Ten URLs at 150ms each take 1.5s:

```
--- FAIL: TestGenerateThumbnailsConcurrency (0.00s)
    check_test.go:86: GenerateThumbnails took 1.5s (sequential would take 1.5s);
    want well under 500ms - looks like URLs are being processed one at a time
    instead of concurrently
```

The defect is speed, not correctness. The function does the right work.
It runs the work one item at a time. The independent calls should overlap.

## Approach 1: One goroutine per URL (channel fan-in)

Start one goroutine per URL and collect thumbnails over a channel. Wait
for all goroutines with a `sync.WaitGroup` and close `results` once they
finish:

<!-- check:solution -->
```go {2,5-14}
func GenerateThumbnails(urls []string) []Thumbnail {
	results := make(chan Thumbnail)

	var wg sync.WaitGroup
	for _, url := range urls {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- ProcessImage(url)
		}()
	}

	go func() {
		wg.Wait()
		close(results)
	}()

	thumbnails := make([]Thumbnail, 0, len(urls))
	for th := range results {
		thumbnails = append(thumbnails, th)
	}

	return thumbnails
}
```

How it works:

- **Fan-out:** each URL gets its own goroutine calling `ProcessImage`. Since
  Go 1.22, loop variables like `url` are scoped per iteration.
- **Fan-in:** every worker sends to `results`, and one collector appends
  to `thumbnails` without needing a mutex.
- **Close signal:** a waiter goroutine calls `wg.Wait()` and closes
  `results`, letting `for th := range results` exit cleanly.

Results arrive in completion order, not input order. That passes
`check_test.go`, because the tests look up results by URL. One goroutine
per URL fits small batches. Use a fixed worker pool when inputs grow.

## Approach 1b: Indexed slice fan-in with `wg.Go` (simpler variant)

When the result count is known upfront, write each thumbnail into its
own slice index. Wait with `sync.WaitGroup`:

```go {2,5-9}
func GenerateThumbnails(urls []string) []Thumbnail {
	thumbnails := make([]Thumbnail, len(urls))

	var wg sync.WaitGroup
	for idx, url := range urls {
		wg.Go(func() {
			thumbnails[idx] = ProcessImage(url)
		})
	}
	wg.Wait()

	return thumbnails
}
```

Each goroutine writes only to its own `thumbnails[idx]` slot, so writes do
not race. `wg.Go` (added in Go 1.25) handles `Add(1)` and `Done()`
automatically. This also keeps input order without extra channels.

## Approach 2: Fixed worker pool (bounded alternative)

If `urls` has thousands of links, use a fixed worker pool. Workers read
from one shared `jobs` channel:

```go {2,4-14,17-22}
func GenerateThumbnails(urls []string) []Thumbnail {
	const numWorkers = 8

	jobs := make(chan string)
	results := make(chan Thumbnail)

	var wg sync.WaitGroup
	wg.Add(numWorkers)
	for range numWorkers {
		go func() {
			defer wg.Done()
			for url := range jobs {
				results <- ProcessImage(url)
			}
		}()
	}

	go func() {
		for _, url := range urls {
			jobs <- url
		}
		close(jobs)
	}()

	go func() {
		wg.Wait()
		close(results)
	}()

	thumbnails := make([]Thumbnail, 0, len(urls))
	for th := range results {
		thumbnails = append(thumbnails, th)
	}

	return thumbnails
}
```

At most `numWorkers` image calls run at the same time. `for range jobs`
distributes URLs across workers without repeats or drops.

## Key takeaways

- The starting loop is correct but slow. `TestGenerateThumbnailsCorrectness`
  passes, while `TestGenerateThumbnailsConcurrency` fails.
- Fan-out starts concurrent work. Fan-in collects results safely in one
  place (a single channel reader or distinct slice slots).
- Close a shared results channel in a dedicated waiter after `wg.Wait()`. A
  worker must never close it.
- Pick one goroutine per item for small inputs, or a worker pool when you
  must limit concurrent work.
