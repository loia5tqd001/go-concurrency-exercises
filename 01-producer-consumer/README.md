# Producer-Consumer Scenario

A producer reads tweets from a mock stream. A consumer checks each
tweet for Go content. Right now the producer finishes first. Only then
does the consumer start. The two parts do not overlap.

```
today (serial): ~3.58s total
  producer  [read][read][read][read][read]
  consumer                                [check]...[check]
            └────────── ~1.92s ──────────┴──── ~1.65s ────┘

goal (pipelined): ~1.98s total
  producer  [read][read][read][read][read]
  consumer         [check][check][check][check][check]
            └320ms┴─── overlapped, paced by consumer ───┘
```

## Your task

Update [main.go](./main.go) so the producer and consumer run together.
The producer must pass each tweet to the consumer as soon as it arrives.

- Read each tweet from `Stream` in [mockstream.go](./mockstream.go) with
  only one goroutine. `Stream` is not thread-safe.
- Keep the tweet results in exact stream order.
- Overlap both stages so `main()` finishes well within the 2.5 second
  budget in [check_test.go](./check_test.go).
- Changing the unexported `producer` and `consumer` signatures is
  expected here.

## Expected results

Before:
```
davecheney      tweets about golang
beertocode      does not tweet about golang
ironzeb         tweets about golang
beertocode      tweets about golang
vampirewalk666  tweets about golang
Process took 3.580866005s
```

After:
```
davecheney      tweets about golang
beertocode      does not tweet about golang
ironzeb         tweets about golang
beertocode      tweets about golang
vampirewalk666  tweets about golang
Process took 1.977756255s
```

## Test your solution

```
go test
go test -race
```
