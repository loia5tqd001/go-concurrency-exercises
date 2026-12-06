# Clean Inactive Sessions to Prevent Memory Overflow

`SessionManager` in [main.go](./main.go) stores sessions in a plain map.
It uses no lock and never removes old sessions. The map keeps growing
until the process runs out of memory:

```
today: Create/Update ─▶ sessions[id] = {data}
                             │
                nothing ever deletes it
                             │
                             ▼
                map only grows ──▶ OOM

goal:  Create/Update ─▶ sessions[id] = {data, timer}
                             │
                5-7s pass with no create/update
                             │
                             ▼
                session is reclaimed
```

Right now `SessionManager` has two problems:

- `CreateSession`, `GetSessionData`, and `UpdateSessionData` read and
  write `sessions` without a lock.
- A session stays in the map forever.

## Your task

Fix `SessionManager` in [main.go](./main.go) to pass all tests in
[check_test.go](./check_test.go) using [helper.go](./helper.go):

- Make `CreateSession`, `GetSessionData`, and `UpdateSessionData` safe
  for concurrent callers.
- Remove a session 5 to 7 seconds after its last create or update.
- Return `ErrSessionNotFound` from `GetSessionData` and
  `UpdateSessionData` when a session is missing or expired.
- Keep `GetSessionData` read-only for expiry: reading a session must
  not extend its lifetime.

Keep these exported names and signatures:

```go
var ErrSessionNotFound = errors.New("SessionID does not exists")
func NewSessionManager() *SessionManager
func (m *SessionManager) CreateSession() (string, error)
func (m *SessionManager) GetSessionData(sessionID string) (map[string]interface{}, error)
func (m *SessionManager) UpdateSessionData(sessionID string, data map[string]interface{}) error
```

## A constraint the tests hold you to

[check_test.go](./check_test.go) runs expiry tests inside `synctest`. A
`time.Sleep(7 * time.Second)` advances fake time immediately. Every
goroutine must exit before each test returns.

The tests never call `Close` or `Stop`. A background `time.Ticker`
goroutine therefore stays blocked and fails `synctest`. Use self-expiring
timers such as per-session `time.AfterFunc` with `Reset` instead.

## Test your solution

```
go test
go test -race
```

The browser runner has no race detector, so run `go test -race` locally
to catch map races under `TestSessionManagerConcurrentAccess`.
