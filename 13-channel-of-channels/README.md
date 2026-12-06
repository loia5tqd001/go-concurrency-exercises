# Channel of Channels (Bridge Pattern)

`StartLogHub` in [mockloghub.go](./mockloghub.go) simulates a log system
where shard channels arrive over time and then close once finished. The
outer channel closes after all shards start, while open shards may
continue sending lines.

`Bridge` merges all shard lines into one stream. Right now in
[main.go](./main.go), `Bridge` reads only the first shard and stops when
it closes. Lines from other shards are dropped, and later hub
goroutines block forever.

```
Today - naive Bridge: 1 goroutine, reads only shard-0

  chanStream ──▶ shard-0 ──▶ [Bridge] ──▶ out (4 of 20 lines)
                 shard-1..4  ✗ never read; hub goroutines hang

Goal - fan-in: shards arrive every 5ms, a line every 10ms

  chanStream ──┬─▶ shard-0 ─▶ fwd-0 ─┐
               ├─▶ shard-1 ─▶ fwd-1 ─┼─▶ out ─▶ main (20 lines)
               └─▶ shard-N ─▶ fwd-N ─┘   closes once all close
  a stuck shard stalls only its own fwd; done stops all
```

## Your task

Fix `Bridge` in [main.go](./main.go) to pass [check_test.go](./check_test.go)
and [starvation_test.go](./starvation_test.go):

- Keep reading `chanStream` until it closes or `done` closes.
- Drain every received shard concurrently so a stuck shard never blocks
  reading later shards.
- Close the returned channel once `chanStream` closes and all shard
  forwarders finish, or promptly if `done` closes.
- Guard both reads and sends with `done`.

Keep this signature:

```go
func Bridge(chanStream <-chan (<-chan string), done <-chan struct{}) <-chan string
```

## Test your solution

```
go test
go test -race
```

`TestBridgeDoesNotStarveOnSlowShard` sends a permanently silent shard
followed by a ready shard. Reading one shard to completion before
pulling the next from `chanStream` fails this test.
