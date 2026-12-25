# Producer-Consumer — Suggested Solutions

> **Spoiler warning.** This file contains full worked solutions for `01-producer-consumer/`. Try solving it yourself first. Come back if you are stuck or want to compare approaches.

## The problem

A producer reads tweets from a mock stream. Each read takes about 320ms.
A consumer checks each tweet for Go content. Each check takes about
330ms. The starting code runs each stage in full before the next starts:

```go
func producer(stream Stream) (tweets []*Tweet) {
	for {
		tweet, err := stream.Next()
		if err == ErrEOF {
			return tweets
		}
		tweets = append(tweets, tweet)
	}
}

func consumer(tweets []*Tweet) {
	for _, t := range tweets {
		if t.IsTalkingAboutGo() {
			fmt.Println(t.Username, "\ttweets about golang")
		} else {
			fmt.Println(t.Username, "\tdoes not tweet about golang")
		}
	}
}

func main() {
	stream := GetMockStream()
	tweets := producer(stream)
	consumer(tweets)
}
```

Your task is to overlap the producer and consumer. The total time should
approach the slower stage. It should not equal the sum of both stages.

## Why the naive version is wrong

The code is correct. It produces the right output. But it runs the stages
one at a time. `producer` reads all 5 tweets and checks for `ErrEOF`
before `consumer` starts. The costs add up:

- Producer: 6 calls to `stream.Next()` (5 tweets + 1 EOF) × 320ms ≈ 1.92s
- Consumer: 5 calls to `IsTalkingAboutGo()` × 330ms ≈ 1.65s
- Total: ≈ 3.57s

`Stream` is not thread-safe, and `Next()` changes `s.pos` through a
pointer receiver. Only one goroutine may call `stream.Next()`. Both
designs keep the producer single-threaded, so neither needs a mutex.

## Approach 1: producer returns a channel, consumer ranges over it

This is the common Go fix. Make the producer stream results. Do not wait
for a full slice.

<!-- check:solution -->
```go {1,2,3,4,10,17}
func producer(stream Stream) <-chan *Tweet {
	out := make(chan *Tweet)
	go func() {
		defer close(out)
		for {
			tweet, err := stream.Next()
			if err == ErrEOF {
				return
			}
			out <- tweet
		}
	}()
	return out
}

func consumer(tweets <-chan *Tweet) {
	for t := range tweets {
		if t.IsTalkingAboutGo() {
			fmt.Println(t.Username, "\ttweets about golang")
		} else {
			fmt.Println(t.Username, "\tdoes not tweet about golang")
		}
	}
}

func main() {
	start := time.Now()
	stream := GetMockStream()

	tweets := producer(stream)
	consumer(tweets)

	fmt.Printf("Process took %s\n", time.Since(start))
}
```

Why this works:

- `producer` starts one goroutine. That goroutine owns the `Stream`
  value. It sends each tweet on an unbuffered channel as soon as it reads
  it. It calls `close` on the channel when the stream ends. The return
  type is `<-chan *Tweet`, so callers can only receive.
- `consumer` uses `for t := range tweets`. It waits for a value and stops
  when the channel closes. It needs no separate done signal.
- The unbuffered channel keeps both stages in step. The producer waits on
  `out <- tweet` until the consumer is ready. The consumer waits for the
  next item. They run at the same time, but the slower stage controls
  throughput.

Running `producer` and `consumer` at the same time lowers the runtime from
3.58s to about 1.98s. The slower stage sets the pace: one initial 320ms
read plus five overlapping steps. `check_test.go` verifies both exact
output order and the 2.5s time budget.

A buffered channel does not help here. The consumer is slower, at 330ms
against 320ms. A buffer can let the producer submit a little sooner. The
last tweet still finishes at about 1.97s. Buffering helps when the
producer is faster than a bursty consumer.

## Approach 2: fan-out to multiple consumer workers (unordered contrast)

This design keeps one producer because `Stream` is not thread-safe. It
starts several consumer goroutines reading from one channel. That makes
it unsuitable for `check_test.go` because multiple consumers lose tweet
order. It still shows when fan-out helps:

```go {17,35,37,39}
func producer(stream Stream) <-chan *Tweet {
	out := make(chan *Tweet)
	go func() {
		defer close(out)
		for {
			tweet, err := stream.Next()
			if err == ErrEOF {
				return
			}
			out <- tweet
		}
	}()
	return out
}

func consumer(tweets <-chan *Tweet, wg *sync.WaitGroup) {
	defer wg.Done()
	for t := range tweets {
		if t.IsTalkingAboutGo() {
			fmt.Println(t.Username, "\ttweets about golang")
		} else {
			fmt.Println(t.Username, "\tdoes not tweet about golang")
		}
	}
}

func main() {
	start := time.Now()
	stream := GetMockStream()

	tweets := producer(stream)

	const numWorkers = 3
	var wg sync.WaitGroup
	wg.Add(numWorkers)
	for i := 0; i < numWorkers; i++ {
		go consumer(tweets, &wg)
	}
	wg.Wait()

	fmt.Printf("Process took %s\n", time.Since(start))
}
```

Many goroutines can range over one channel. Each value goes to only one
goroutine. No two workers process the same tweet. `wg.Wait()` in `main`
waits until all workers finish.

Two caveats make this a poor fit here:

- **It barely helps here.** The runtime stays near 1.94s, compared to
  1.98s for one consumer. The producer still needs 320ms per read, so it
  remains the bottleneck. Fan-out helps when the consumer is much slower.
- **It breaks output order.** Concurrent consumers finish in any timing
  order. A run that prints out of order fails
  `TestMainProducesCorrectOutput` in `check_test.go`. Keep one consumer
  here, or tag and reorder results after processing.

## Key takeaways

- The starting version is correct but slow. Its total time is the sum of
  both stages. Overlap brings 3.58s down to about 1.98s.
- The common pattern returns a `<-chan T` from the producer. Close it in
  the goroutine that sends. The consumer uses `for range`. One consumer
  needs no done flag, mutex, or extra coordination.
- `Stream` is not thread-safe. Only one goroutine may call `stream.Next()`.
  You can add consumers, but not producers.
- Approach 2 is a worker pool with `sync.WaitGroup`. It helps only when
  the consumer is the bottleneck. Here it saves little and loses order.
