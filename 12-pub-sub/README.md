# Pub-Sub: In-Memory Event Bus

`EventBus` lets subscribers receive published events. Many goroutines
may call `Subscribe`, `Unsubscribe`, and `Publish` at the same time.

Right now [main.go](./main.go) has two bugs:

1. `Unsubscribe` is an empty stub. Unsubscribed channels stay registered
   forever, and the bus keeps receiving or holding them.
2. `Publish` holds `b.mu` and blocks sending to each unbuffered channel
   one by one. One slow subscriber stalls `Publish` and every other call.

```
today (scaffold): Publish holds b.mu, blocks on unbuffered send

  caller ──▶ Publish [b.mu held] ─┬──▶ subA (cap 0)  ← stalls!
                                  └──▶ subB (cap 0)  ← starved
  Unsubscribe(ch) is a no-op; ch stays registered forever

goal (fix): buffered cap 8 per sub, non-blocking select/default

  Unsubscribe(ch) ──▶ delete ch from set (do NOT close ch)
  caller ──▶ Publish [b.mu] ─▶ non-blocking ─┬──▶ subA [cap 8]
                                             └──▶ subB [cap 8]
  full buffer drops that event for that slow subscriber only
```

## Your task

Fix `EventBus` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go):

- Make `Subscribe`, `Unsubscribe`, and `Publish` safe to call at the same
  time.
- Implement `Unsubscribe(ch)` so the bus removes `ch` and holds no
  reference to it. Do not close subscriber channels in `Unsubscribe`;
  only stop future sends to `ch`. Buffered events remain readable.
- Give each subscriber channel a buffer of `8` events.
- Use a non-blocking `select`/`default` send in `Publish`. A stalled
  subscriber must drop events for itself without slowing `Publish` or
  other subscribers.

Keep these exported signatures:

```go
func NewEventBus() *EventBus
func (b *EventBus) Subscribe() <-chan Event
func (b *EventBus) Unsubscribe(ch <-chan Event)
func (b *EventBus) Publish(e Event)
```

## Test your solution

```
go test
go test -race
```
