# Fan-Out, Fan-In: Concurrent Thumbnail Generation

`GenerateThumbnails` takes a slice of image URLs and calls `ProcessImage`
from [mockimageprocessor.go](./mockimageprocessor.go) on each one. Each
call takes 150ms. Right now the loop in [main.go](./main.go) runs one
image after another, so total time grows linearly with URL count.

```
today: 1 goroutine, 10 images × 150ms = 1.5s

  img1  ──▶ ProcessImage ──▶ thumb1
  ...
  img10 ──▶ ProcessImage ──▶ thumb10  (waits for previous)

goal: 10 goroutines (one per URL), ~150ms total

  img1  ──▶ ProcessImage ─┐
  ...                     ├──▶ fan-in ──▶ []Thumbnail × 10
  img10 ──▶ ProcessImage ─┘
```

## Your task

Update `GenerateThumbnails` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

```go
func GenerateThumbnails(urls []string) []Thumbnail
```

- Run the `ProcessImage` calls concurrently so 10 images finish well under
  the 500ms budget in `TestGenerateThumbnailsConcurrency`.
- Return one `Thumbnail` per input URL with no drops, duplicates, or
  data races.
- Result order does not matter; `check_test.go` checks results by URL.
- One goroutine per URL with `sync.WaitGroup` is enough here. Fixed
  worker pools come later in [10-semaphore](../10-semaphore) and
  [11-worker-pool](../11-worker-pool).

## Test your solution

```
go test
go test -race
```
