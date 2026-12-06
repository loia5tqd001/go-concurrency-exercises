# Sharded Concurrent Cache: Reducing Lock Contention

`Cache` in [main.go](./main.go) is a key-value cache. It is already
race-free because one mutex protects one map.

Every `Do` call holds that single mutex for the entire call, including
the time spent inside the caller's `work` function. A slow call for
`"a"` therefore blocks an unrelated call for `"b"`.

```
today:  Do("a", slow) ──▶ mu ──────▶ held during work ──▶ unlock
        Do("b", fast) ──────────────▶ blocked on the SAME mu

goal:   Do("a", slow) ──▶ shard[a] ─▶ held only by shard[a]
        Do("b", fast) ──▶ shard[b] ─▶ runs immediately
```

## Your task

Split `Cache` in [main.go](./main.go) into 16 independent shards (`const
numShards = 16`). Give each shard its own mutex and map so all tests in
[check_test.go](./check_test.go) pass. Calls for different shards run
in parallel, while same-key calls stay serialized by that shard's lock.

Use the deterministic first-byte shard formula expected by the tests:

```go
shardIndex := int(key[0]) % numShards
```

An empty key has no first byte. Map `""` to shard `0` instead of
panicking.

Keep these exported signatures unchanged:

```go
func NewCache() *Cache
func (c *Cache) Do(key string, work func(cur int) int) int
```

## Test your solution

```
go test
go test -race
```
