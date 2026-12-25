# Your Own singleflight: Deduping In-Flight Duplicate Calls — Suggested Solutions

> **Spoiler warning.** Try the exercise first. Come back if you are stuck.

## The problem

`Do` calls `fn` directly. It does not deduplicate or share work:

```go
type Group struct{}

func (g *Group) Do(key string, fn func() (int, error)) (v int, err error, shared bool) {
	v, err = fn()
	return v, err, false
}
```

`shared` is always `false`. That is technically correct for a bad
reason: nothing is shared. `Do` must follow three rules. First, it
makes at most one call to `fn` in flight per key. Second, every other
concurrent caller for that key waits and shares the value **and** the
error. Third, it forgets the key when the call finishes. This differs
from [17](../17-future-promise), whose `Future` is permanent.

Running `go test -race` against the naive `main.go` fails two tests:

```
--- FAIL: TestDoDedupesConcurrentCallers (0.15s)
    check_test.go:88: 20 caller(s) reported shared=false, want exactly 1
    check_test.go:92: Call ran 20 time(s) across 20 concurrent Do("k2") callers, want exactly 1
--- FAIL: TestDoPropagatesErrorToAllWaiters (0.15s)
    check_test.go:127: Call ran 20 time(s) across 20 concurrent Do("err-k3") callers, want exactly 1
```

`TestDoReturnsCorrectResult` and `TestDoForgetsAfterCompletion` pass
trivially. A single uncontended call is correct. "Forgets" is vacuously
true when nothing is stored.

## The fix: a mutex-guarded map and `sync.WaitGroup` as the join point

<!-- check:solution -->
```go {18,20,32,34}
type call struct {
	wg  sync.WaitGroup
	v   int
	err error
}

type Group struct {
	mu sync.Mutex
	m  map[string]*call
}

func (g *Group) Do(key string, fn func() (int, error)) (v int, err error, shared bool) {
	g.mu.Lock()
	if g.m == nil {
		g.m = make(map[string]*call)
	}

	if c, ok := g.m[key]; ok {
		g.mu.Unlock()
		c.wg.Wait()
		return c.v, c.err, true
	}

	c := new(call)
	c.wg.Add(1)
	g.m[key] = c
	g.mu.Unlock()

	c.v, c.err = fn()

	g.mu.Lock()
	delete(g.m, key)
	g.mu.Unlock()
	c.wg.Done()

	return c.v, c.err, false
}
```

```
Do("k")  Do("k")  Do("k")        leader:
   │        │        │             g.mu: insert *call{}, unlock
   ▼        ▼        ▼             fn() runs (mutex not held)
 first ──▶ LEADER                  g.mu: delete key, unlock
 others ─▶ join & wait             c.wg.Done() ◀── frees waiters
   │                                 │
   └── c.wg.Wait() ──────────────────┘
       shared=true                 leader returns shared=false
```

- **Support the zero-value `Group`.** Tests declare `var g Group` directly, so initialize `g.m` lazily under `g.mu` (`if g.m == nil`).
- **The mutex protects only the map.** Lock around lookup, insert, and delete. Never hold `g.mu` while `fn` runs, so distinct keys stay parallel.
- **Delete the key before `c.wg.Done()`:** A woken waiter calling `Do` starts fresh instead of joining a done `*call`.
- **`sync.WaitGroup` joins callers:** `Done()` creates a happens-before edge before `Wait()` returns. Waiters then safely read `c.v` and `c.err`.
- **Leader returns `shared = false`.** This small version returns `shared = false` only for the leader. Real `golang.org/x/sync/singleflight` returns `true` for the leader too whenever waiters join.

All four tests pass under `go test -race`.

## Key takeaways

- **This mirrors `golang.org/x/sync/singleflight`**, minus panic re-propagation and the leader's `shared` flag when callers join.
- **"Dedupe while in flight" is not "cache forever."** The two ideas
  look similar. 17's `Future` never deletes its entry because permanent
  memoization is the point there. Here, deleting on completion is the
  point. A stampede fix that outlives its stampede would serve stale
  results forever.
- **Join primitive:** A `WaitGroup` or `close()`-based `done` channel
  can let many goroutines observe one result. The mechanism does not
  decide how long to keep the result. Lifetime policy sits on top.
- **Errors:** With `call{v, err}`, the result type can hold the error.
  The joiner path needs no special case. It does not care whether `fn`
  succeeded.
