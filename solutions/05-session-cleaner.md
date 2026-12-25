# Clean Inactive Sessions to Prevent Memory Overflow — Suggested Solutions

> **Spoiler warning.** This file contains full worked solutions for `05-session-cleaner/`. Try solving it yourself first. Come back if you are stuck or want to compare approaches.

## The problem

`SessionManager` stores sessions in `map[string]Session`. It has no lock
and no expiry. You must fix two issues:

1. **Memory growth.** Sessions are never removed. A long process will run
   out of memory. Remove a session 5 to 7 seconds after its last create or
   update. It does not need to be instant, but it must not wait forever.
2. **Races.** `CreateSession`, `GetSessionData`, and `UpdateSessionData`
   read and write `sessions` without a lock. `TestSessionManagerConcurrentAccess`
   calls all three methods from many goroutines under `-race`. This causes
   a data race. A background cleaner would add a third writer.

## Why the naive version is wrong

The starting `main.go` fails the current `check_test.go`:

- `TestSessionManagersCleaner` and
  `TestSessionManagersCleanerAfterUpdate` fail. Nothing removes an old
  session, so `GetSessionData` never returns `ErrSessionNotFound`.
- `TestSessionManagerConcurrentAccess` fails under `go test -race`.
  `CreateSession` and `UpdateSessionData` both change
  `m.sessions[id] = ...` without a lock.

## A constraint you can't design around: `testing/synctest`

`check_test.go` uses Go's `testing/synctest` package. It runs
`TestSessionManagersCreationAndUpdate`, `TestSessionManagersCleaner`, and
`TestSessionManagersCleanerAfterUpdate` on a fake clock. A call to
`time.Sleep(7 * time.Second)` finishes at once.

`synctest.Test` has a strict rule. Every goroutine in the test bubble
must exit before the test function returns. A goroutine still blocked on
a channel or ticker causes a panic:

```
panic: deadlock: main bubble goroutine has exited but blocked goroutines remain
```

This matters here. A `time.Ticker` loop in `NewSessionManager` starts a
long-lived goroutine. The committed tests never call `Close` or `Stop`.

Use no persistent goroutine for this suite. Approach 1 uses one-shot
timers. Approach 2 shows why a ticker sweeper does not fit.

## Approach 1: per-session `time.AfterFunc` timer (recommended)

Give each session its own one-shot timer. It fires 5 seconds after the
last update. `UpdateSessionData` resets that same timer. It does not
replace it. Each session then has at most one pending callback. The
callback goroutine lives only for the `AfterFunc` duration.

<!-- check:solution -->
```go {53,73,109}
package main

import (
	"errors"
	"log"
	"sync"
	"time"
)

// sessionTTL is how long a session may go without being updated
// before it is reclaimed.
const sessionTTL = 5 * time.Second

// SessionManager keeps track of all sessions from creation, updating
// to destroying.
type SessionManager struct {
	mu       sync.Mutex
	sessions map[string]Session
}

// Session stores the session's data
type Session struct {
	Data        map[string]interface{}
	lastUpdated time.Time
	timer       *time.Timer
}

// NewSessionManager creates a new sessionManager
func NewSessionManager() *SessionManager {
	m := &SessionManager{
		sessions: make(map[string]Session),
	}
	return m
}

// expire is scheduled via time.AfterFunc to fire sessionTTL after the
// most recent (Create|Update)SessionData call for sessionID. Because
// UpdateSessionData resets the same timer instead of creating a new
// one, at most one of these callbacks is ever pending per session.
func (m *SessionManager) expire(sessionID string) {
	m.mu.Lock()
	defer m.mu.Unlock()

	session, ok := m.sessions[sessionID]
	if !ok {
		return
	}

	// Guard against a callback that lost the race with a concurrent
	// update: if the session was touched again after this timer was
	// scheduled, leave it alone (Reset in UpdateSessionData already
	// pushed the deadline out further).
	if time.Since(session.lastUpdated) < sessionTTL {
		return
	}

	delete(m.sessions, sessionID)
}

// CreateSession creates a new session and returns the sessionID
func (m *SessionManager) CreateSession() (string, error) {
	sessionID, err := MakeSessionID()
	if err != nil {
		return "", err
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	m.sessions[sessionID] = Session{
		Data:        make(map[string]interface{}),
		lastUpdated: time.Now(),
		timer:       time.AfterFunc(sessionTTL, func() { m.expire(sessionID) }),
	}

	return sessionID, nil
}

// ErrSessionNotFound returned when sessionID not listed in
// SessionManager
var ErrSessionNotFound = errors.New("SessionID does not exists")

// GetSessionData returns data related to session if sessionID is
// found, errors otherwise
func (m *SessionManager) GetSessionData(sessionID string) (map[string]interface{}, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	session, ok := m.sessions[sessionID]
	if !ok {
		return nil, ErrSessionNotFound
	}
	return session.Data, nil
}

// UpdateSessionData overwrites the old session data with the new one
func (m *SessionManager) UpdateSessionData(sessionID string, data map[string]interface{}) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	session, ok := m.sessions[sessionID]
	if !ok {
		return ErrSessionNotFound
	}

	// Renew expiry: push the *same* timer out instead of leaking a
	// fresh one, so exactly one AfterFunc callback is ever in flight
	// per session.
	session.timer.Reset(sessionTTL)

	m.sessions[sessionID] = Session{
		Data:        data,
		lastUpdated: time.Now(),
		timer:       session.timer,
	}

	return nil
}

func main() {
	m := NewSessionManager()
	sID, err := m.CreateSession()
	if err != nil {
		log.Fatal(err)
	}
	log.Println("Created new session with ID", sID)

	data := make(map[string]interface{})
	data["website"] = "longhoang.de"

	if err := m.UpdateSessionData(sID, data); err != nil {
		log.Fatal(err)
	}
	log.Println("Update session data, set website to longhoang.de")

	updatedData, err := m.GetSessionData(sID)
	if err != nil {
		log.Fatal(err)
	}
	log.Println("Get session data:", updatedData)
}
```

**Why this works:**

- It frees memory even if nobody calls `GetSessionData`.
- One mutex, `m.mu`, protects every use of `m.sessions`. It also protects
  `expire`. A timer cannot race with `Create`, `Update`, or `Get`.
- Reuse the same `*time.Timer` with `session.timer.Reset(...)` on update.
  Creating a new timer without calling `Stop()` on the old one leaves an
  extra timer running. Resetting keeps one active timer per session.
- The timer fires at `lastUpdated + 5s`, which is within `[5s, 7s]`.
- `GetSessionData` reads `Data` without calling `Reset`. That satisfies
  `TestSessionManagersCleanerAfterUpdate`.
- Each `time.AfterFunc` callback only spawns a short-lived goroutine when
  it fires, so nothing stays blocked in `synctest`.

All four tests pass under `go test -race`. They are
`TestSessionManagersCreationAndUpdate`, `TestSessionManagersCleaner`,
`TestSessionManagersCleanerAfterUpdate`, and
`TestSessionManagerConcurrentAccess`. The stress test creates 20 initial
sessions plus 40,000 in `CreateSession` loops.

## Approach 2: `time.Ticker`-driven background sweeper

This is the common textbook design. Start one goroutine in
`NewSessionManager`. It wakes on a ticker every few seconds. It takes the
lock and removes old sessions:

```go {4-9,22,42,45}
const sessionTTL = 5 * time.Second
const cleanupInterval = 2 * time.Second

type SessionManager struct {
	mu        sync.Mutex
	sessions  map[string]Session
	stop      chan struct{}
	done      chan struct{}
	closeOnce sync.Once
}

func NewSessionManager() *SessionManager {
	m := &SessionManager{
		sessions: make(map[string]Session),
		stop:     make(chan struct{}),
		done:     make(chan struct{}),
	}
	go m.cleanupLoop()
	return m
}

func (m *SessionManager) cleanupLoop() {
	ticker := time.NewTicker(cleanupInterval)
	defer ticker.Stop()
	defer close(m.done)
	for {
		select {
		case <-ticker.C:
			now := time.Now()
			m.mu.Lock()
			for id, s := range m.sessions {
				if now.Sub(s.lastUpdated) > sessionTTL {
					delete(m.sessions, id)
				}
			}
			m.mu.Unlock()
		case <-m.stop:
			return
		}
	}
}

// Close stops the sweeper and waits for cleanupLoop to exit.
func (m *SessionManager) Close() {
	m.closeOnce.Do(func() {
		close(m.stop)
		<-m.done
	})
}
```

This uses one goroutine per manager and a 2 second sweep. It is simpler
than many timers. `Close` can stop the sweeper and wait for it to exit.

The real tradeoff is timer count versus cleanup delay. Approach 1 keeps
one live `*time.Timer` per active session. The stress test creates 20
initial sessions plus 40,000 more in `CreateSession` loops. Up to
40,020 timers can exist at once.

Approach 2 uses one goroutine and one ticker. It can keep a stale
session for up to `cleanupInterval` (2s) past TTL. It fits large session
counts when callers can stop the manager with `Close`.

Approach 2 does not fit the committed tests because they never call
`Close`. The ticker goroutine keeps running when `synctest` returns,
which panics.

`check_test.go` has this comment inside `TestSessionManagersCleaner`:
`// The cleaner runs every 5s.`
That comment dates from before the `synctest` conversion and a ticker
design. One-shot timers pass the current suite cleanly because no test
calls `Close`.

## Key takeaways

- Do not remove sessions only on read. A lazy check in `GetSessionData`
  fails whenever nobody reads old keys again.
- Protect every map access (`CreateSession`, `GetSessionData`,
  `UpdateSessionData`, and cleanup) with one mutex.
- Reuse a session's `*time.Timer` with `Reset` on update. Creating a new
  timer without stopping the old one leaks timers.
- `testing/synctest` panics if any goroutine remains blocked after a test
  returns:
  `deadlock: main bubble goroutine has exited but blocked goroutines remain`.
  Use one-shot `time.AfterFunc` timers unless the API provides and calls
  `Close`.
