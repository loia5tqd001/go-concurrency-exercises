// 05 shows why SessionManager must reclaim expired sessions without a
// background Ticker goroutine (tests run inside synctest without Close).

import {
  defineViz,
  fact,
  fail,
  go,
  goroutine,
  lock,
  mutex,
  pass,
  recv,
  reset,
  set,
  sleep,
  start,
  timer,
  unlock,
  work,
} from "../engine/ops.ts";
import type { TestDef } from "../engine/model.ts";

const K = {
  ttlSec: { value: 5, file: "check_test.go", text: "// The cleaner runs every 5s." },
  cleanWaitSec: { value: 7, file: "check_test.go", text: "time.Sleep(7 * time.Second)" },
  firstWaitSec: { value: 3, file: "check_test.go", text: "time.Sleep(3 * time.Second)" },
  lastWaitSec: { value: 4, file: "check_test.go", text: "time.Sleep(4 * time.Second)" },
} as const;

const TTL = K.ttlSec.value * 1000;
const CLEAN_WAIT = K.cleanWaitSec.value * 1000;
const FIRST_WAIT = K.firstWaitSec.value * 1000;
const LAST_WAIT = K.lastWaitSec.value * 1000;

const tests = {
  cleaner: { name: "TestSessionManagersCleaner", short: "expires at 5s" },
  update: { name: "TestSessionManagersCleanerAfterUpdate", short: "update resets" },
} satisfies Record<string, TestDef>;

export default defineViz({
  schema: 3,
  exercise: "05-session-cleaner",
  diagrams: { today: "fnv1a:6b8f3dd9", goal: "fnv1a:6b8f3dd9" },
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: "CreateSession adds a session and nothing removes it after 7 seconds.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield work(0, "CreateSession", { at: "m.sessions[sessionID] = Session{" });
              yield set("sessions", 1, { at: "m.sessions[sessionID] = Session{" });
              yield sleep(CLEAN_WAIT);
              yield work(0, "GetSessionData", { at: "session, ok := m.sessions[sessionID]" });
              yield fail("cleaner");
            },
          }),
          sessions: fact({ label: "sessions", pos: [1, 1], value: 0, limit: 0 }),
        },
        insight: "Nothing deletes old sessions. After 7 seconds, GetSessionData still finds the entry. The map keeps growing forever.",
        stops: [
          {
            when: { op: "work", g: "test", nth: 2 },
            say: "7 seconds passed, yet sessions still holds 1 entry.",
          },
        ],
        tests: { cleaner: tests.cleaner },
        clock: { unit: "ms" },
        code: {
          file: "main.go",
          text: `
@test \tm.sessions[sessionID] = Session{
@test \t\tData: make(map[string]interface{}),
@test \t}
…
@test func (m *SessionManager) GetSessionData(sessionID string) (map[string]interface{}, error) {
@test \tsession, ok := m.sessions[sessionID]`,
        },
        expect: { outcome: "ok", t: CLEAN_WAIT, tests: { cleaner: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: "A 5 second timer removes the session before the 7 second check.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield work(0, "CreateSession");
              yield set("sessions", 1);
              yield start("t");
              yield go("reclaim");
              yield sleep(CLEAN_WAIT);
              yield work(0, "GetSessionData");
              yield pass("cleaner");
            },
          }),
          t: timer({ label: "timer", pos: [1, 0], after: TTL }),
          reclaim: goroutine({
            label: "cleaner",
            pos: [1, 1],
            spawned: true,
            program: function* () {
              yield recv("t");
              yield set("sessions", 0);
            },
          }),
          sessions: fact({ label: "sessions", pos: [2, 1], value: 0 }),
        },
        insight: "Each session arms a 5 second timer. When it fires, the session leaves the map. At 7 seconds, lookup returns ErrSessionNotFound.",
        stops: [
          {
            when: { op: "set", node: "sessions", nth: 2 },
            say: "At 5s the timer fires and clears the session.",
          },
        ],
        tests: { cleaner: tests.cleaner },
        clock: { unit: "ms" },
        expect: { outcome: "ok", t: CLEAN_WAIT, tests: { cleaner: "pass" } },
      },
    },
    {
      id: "update",
      chip: "Update",
      tier: "inside",
      summary: "Updating at 3 seconds resets the same timer so it expires at 8 seconds.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield lock("mu", { at: "m.mu.Lock()" });
              yield set("sessions", 1);
              yield start("t", { at: "timer:       time.AfterFunc(sessionTTL, func() { m.expire(sessionID) })," });
              yield unlock("mu", { at: "defer m.mu.Unlock()" });
              yield go("expire");
              yield sleep(FIRST_WAIT);
              yield lock("mu", { at: "m.mu.Lock()" });
              yield reset("t", { at: "session.timer.Reset(sessionTTL)" });
              yield unlock("mu", { at: "defer m.mu.Unlock()" });
              yield sleep(FIRST_WAIT);
              yield lock("mu", { at: "m.mu.Lock()" });
              yield work(0, "GetSessionData");
              yield unlock("mu", { at: "defer m.mu.Unlock()" });
              yield sleep(LAST_WAIT);
              yield lock("mu", { at: "m.mu.Lock()" });
              yield work(0, "GetSessionData");
              yield unlock("mu", { at: "defer m.mu.Unlock()" });
              yield pass("update");
            },
          }),
          mu: mutex({ label: "m.mu", pos: [1, 0] }),
          t: timer({ label: "timer", pos: [1, 2], after: TTL }),
          expire: goroutine({
            label: "expire",
            pos: [2, 1],
            spawned: true,
            program: function* () {
              yield recv("t");
              yield lock("mu", { at: "m.mu.Lock()" });
              yield set("sessions", 0);
              yield unlock("mu", { at: "defer m.mu.Unlock()" });
            },
          }),
          sessions: fact({ label: "sessions", pos: [2, 2], value: 0 }),
        },
        insight: "UpdateSessionData reuses the same timer with Reset. At 6s the session is still alive. At 8s it expires, so the 10s check misses.",
        stops: [
          {
            when: { op: "reset", node: "t" },
            say: "Update at 3s pushes expiry out to 8s.",
          },
          {
            when: { op: "set", node: "sessions" },
            say: "At 8s the single timer fires and deletes the entry.",
          },
        ],
        tests: { update: tests.update },
        clock: { unit: "ms" },
        code: {
          file: "solution",
          text: `
@test,expire \tm.mu.Lock()
@test,expire \tdefer m.mu.Unlock()
…
@test \t\ttimer:       time.AfterFunc(sessionTTL, func() { m.expire(sessionID) }),
…
@test \tsession.timer.Reset(sessionTTL)`,
        },
        expect: { outcome: "ok", t: FIRST_WAIT + FIRST_WAIT + LAST_WAIT, tests: { update: "pass" } },
      },
    },
    {
      id: "ticker",
      chip: "Leak",
      tier: "inside",
      summary: "A background Ticker goroutine has no Close and stays blocked in synctest.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield go("sweeper");
              yield set("sessions", 1);
              yield sleep(CLEAN_WAIT);
              yield set("sessions", 0);
            },
          }),
          sweeper: goroutine({
            label: "sweeper",
            pos: [1, 1],
            spawned: true,
            program: function* () {
              yield recv("tick");
            },
          }),
          tick: timer({ label: "ticker", pos: [1, 0], after: CLEAN_WAIT + TTL }),
          sessions: fact({ label: "sessions", pos: [2, 1], value: 0 }),
        },
        insight: "The tests never call Close. A Ticker loop stays parked when the test returns. That goroutine leaks and fails synctest.",
        stops: [
          {
            when: { op: "return", g: "test" },
            say: "The test returned while sweeper stayed blocked on ticker.",
          },
        ],
        clock: { unit: "ms" },
        expect: { outcome: "leak", t: CLEAN_WAIT },
      },
    },
  ],
});
