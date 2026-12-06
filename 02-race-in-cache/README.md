# Race in an LRU Cache

`KeyStoreCache` has two parts: `cache` and `pages`. `cache` is a map
for fast lookup. `pages` is a `container/list.List` that tracks recent
use. `Get` changes both parts and uses no lock. Even a cache hit moves
the entry to the front of the list. Many goroutines can call `Get` at
the same time.

```
goroutine A: Get("x") hit  ──▶ MoveToFront(e) ─┐
goroutine B: Get("x") hit  ──▶ MoveToFront(e) ─┼─▶ same list node,
goroutine C: Get("y") miss ──▶ cache["y"] = e ─┘   no lock → race
```

Right now `Get` in [main.go](./main.go) has no synchronization:

- **The map.** A miss writes `cache[key] = ...`. Another goroutine may
  read `cache[key]`. This can crash the program.
- **The list.** Hits and misses both change the same list. A miss calls
  `PushFront` and `Remove`. A hit calls `MoveToFront`.
- An `RWMutex` with `RLock` on a hit is unsafe. The hit still writes to
  the list.

## Your task

Make `Get` safe for many goroutines. Do not change what callers see.
Keep the exported surface intact:

```go
const CacheSize = 100
type KeyStoreCacheLoader interface { Load(string) string }
type Loader struct { DB *MockDB }
func New(load KeyStoreCacheLoader) *KeyStoreCache
func (k *KeyStoreCache) Get(key string) string
```

- [check_test.go](./check_test.go) inspects `cache.cache` and
  `cache.pages.Len()` directly. Keep those fields (`cache` and `pages`),
  `CacheSize`, and `Loader` intact.
- Remove every data race on the map and list. Hold the lock cleanly or
  deduplicate concurrent misses on the same key.
- Keep at most `CacheSize` entries and evict the least recently used
  key when full.
- Load each key from [mockdb.go](./mockdb.go) at most once under
  [mockserver.go](./mockserver.go).
- Finish the tests in under 30 seconds (under 5 seconds is better).

Hint: the database call is the slow part of `Get`.

## Test your solution

```
go test
go test -race
```

The browser runner has no race detector. Run `go test -race` locally to
verify there are no data races. A passing run prints `ok`, while a data
race prints a warning like this:

```
==================
WARNING: DATA RACE
Write by goroutine 7:
...
==================
Found 3 data race(s)
```

## Further reading

* [A Tour of Go: Mutexes](https://go.dev/tour/concurrency/9)
* [The Go Memory Model](https://go.dev/ref/mem)
* [`sync` package docs](https://pkg.go.dev/sync)
* Real-world shape: [Mailgun's Go cache](https://www.mailgun.com/blog/golangs-superior-cache-solution-memcached-redis/), [Allegro's fast cache service](https://allegro.tech/2016/03/writing-fast-cache-service-in-go.html)
