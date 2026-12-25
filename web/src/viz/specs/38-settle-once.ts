// 38 shows a one-way atomic CompareAndSwap between Complete and Timeout.
// Unlike sync.Once, the losing caller returns false at 0 ms without waiting.

import {
  add,
  defineViz,
  done,
  fact,
  fail,
  go,
  goroutine,
  inc,
  lock,
  mutex,
  set,
  unlock,
  wait,
  waitgroup,
  work,
} from "../engine/ops.ts";
import type { RunSummary, TestDef } from "../engine/model.ts";

const K = {
  notifyMs: { value: 500, file: "check_test.go", text: "const winnerNotifyDelay = 500 * time.Millisecond" },
  loserLimitMs: { value: 150, file: "check_test.go", text: "const loserMustReturnWithin = 150 * time.Millisecond" },
} as const;

const NOTIFY = K.notifyMs.value;
const LIMIT = K.loserLimitMs.value;

const tests = {
  once: {
    name: "TestSettleRaceExactlyOneWinner",
    short: "one winner",
    judge: (run: RunSummary) => run.vars.notifyCount === 1,
  },
  noblock: {
    name: "TestLoserDoesNotBlockOnWinner",
    short: "loser < 150ms",
    judge: (run: RunSummary) => (run.vars.loserMs ?? Infinity) < LIMIT,
  },
} satisfies Record<string, TestDef>;

export default defineViz({
  schema: 3,
  exercise: "38-settle-once",
  diagrams: { today: "fnv1a:21c2dfd0", goal: "fnv1a:21c2dfd0" },
  constants: K,
  spoilerOk: {
    settled: "the README diagram and main.go both name settled",
    notify: "the README diagram and main.go both name notify",
  },
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: "Complete and Timeout both read false before either writes true, so notify runs twice.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", 2);
              yield go("complete");
              yield go("timeout");
              yield wait("wg");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          complete: goroutine({
            label: "Complete",
            pos: [1, 0],
            spawned: true,
            program: function* ({ vars }) {
              const seen = vars.settled ?? 0;
              yield work(1, "check bool", { at: "if r.settled {" });
              if (seen === 0) {
                vars.settled = 1;
                yield set("settled", "settled", { at: "r.settled = true" });
                vars.notifyCount = (vars.notifyCount ?? 0) + 1;
                yield inc("notify", 1, { at: 'r.notify("completed: " + result)' });
              }
              yield done("wg");
            },
          }),
          timeout: goroutine({
            label: "Timeout",
            pos: [1, 2],
            spawned: true,
            program: function* ({ vars }) {
              const seen = vars.settled ?? 0;
              yield work(1, "check bool", { at: "if r.settled {" });
              if (seen === 0) {
                vars.settled = 1;
                yield set("settled", "settled", { at: "r.settled = true" });
                vars.notifyCount = (vars.notifyCount ?? 0) + 1;
                yield inc("notify", 1, { at: 'r.notify("timed out")' });
              }
              yield done("wg");
            },
          }),
          settled: fact({ label: "settled", pos: [2, 0], value: "pending", states: ["pending", "settled"] }),
          notify: fact({ label: "notify", pos: [2, 2], value: 0, limit: 1 }),
        },
        insight: "Both paths read r.settled as false before either sets it true. Both win the check and call notify twice.",
        stops: [
          {
            when: { op: "inc", node: "notify", nth: 2 },
            say: "Both Complete and Timeout called notify for one request.",
          },
        ],
        tests: { once: tests.once },
        code: {
          file: "main.go",
          text: `
@complete func (r *Responder) Complete(result string) bool {
@complete \tif r.settled {
@complete \t\treturn false
@complete \t}
@complete \tr.settled = true
@complete \tr.notify("completed: " + result)
@complete \treturn true
@complete }
…
@timeout func (r *Responder) Timeout() bool {
@timeout \tif r.settled {
@timeout \t\treturn false
@timeout \t}
@timeout \tr.settled = true
@timeout \tr.notify("timed out")
@timeout \treturn true
@timeout }`,
        },
        expect: { outcome: "ok", tests: { once: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: "One atomic check-and-set picks one winner; the loser returns false at once.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", 2);
              yield go("complete");
              yield go("timeout");
              yield wait("wg");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          complete: goroutine({
            label: "Complete",
            pos: [1, 0],
            spawned: true,
            program: function* ({ vars }) {
              // No yield between check and write models atomic CompareAndSwap.
              if (!vars.settled) {
                vars.settled = 1;
                yield set("settled", "settled");
                vars.notifyCount = (vars.notifyCount ?? 0) + 1;
                yield inc("notify");
                yield work(NOTIFY, "notify()");
              } else {
                vars.loserMs = 0;
              }
              yield done("wg");
            },
          }),
          timeout: goroutine({
            label: "Timeout",
            pos: [1, 2],
            spawned: true,
            program: function* ({ vars }) {
              if (!vars.settled) {
                vars.settled = 1;
                yield set("settled", "settled");
                vars.notifyCount = (vars.notifyCount ?? 0) + 1;
                yield inc("notify");
                yield work(NOTIFY, "notify()");
              } else {
                vars.loserMs = 0;
              }
              yield done("wg");
            },
          }),
          settled: fact({ label: "settled", pos: [2, 0], value: "pending", states: ["pending", "settled"] }),
          notify: fact({ label: "notify", pos: [2, 2], value: 0, limit: 1 }),
        },
        insight: "CompareAndSwap checks and sets settled in one step. Only the winner runs notify. The loser returns false at 0 ms without waiting.",
        stops: [
          {
            when: { op: "set", node: "settled" },
            say: "The winner claims settled in one atomic step.",
          },
        ],
        tests: { once: tests.once, noblock: tests.noblock },
        clock: { unit: "ms", budget: { at: LIMIT, label: "150ms limit" } },
        expect: { outcome: "ok", t: NOTIFY, tests: { once: "pass", noblock: "pass" } },
      },
    },
    {
      id: "cas",
      chip: "CAS",
      tier: "inside",
      summary: "atomic.Bool.CompareAndSwap lets the loser return immediately while notify runs.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", 2);
              yield go("complete");
              yield go("timeout");
              yield wait("wg");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          complete: goroutine({
            label: "Complete",
            pos: [1, 0],
            spawned: true,
            program: function* ({ vars }) {
              if (!vars.settled) {
                vars.settled = 1;
                yield set("settled", "settled", { at: "if !r.settled.CompareAndSwap(false, true) {" });
                vars.notifyCount = (vars.notifyCount ?? 0) + 1;
                yield inc("notify", 1, { at: 'r.notify("completed: " + result)' });
                yield work(NOTIFY, "notify()", { at: 'r.notify("completed: " + result)' });
              } else {
                vars.loserMs = 0;
              }
              yield done("wg");
            },
          }),
          timeout: goroutine({
            label: "Timeout",
            pos: [1, 2],
            spawned: true,
            program: function* ({ vars }) {
              if (!vars.settled) {
                vars.settled = 1;
                yield set("settled", "settled", { at: "if !r.settled.CompareAndSwap(false, true) {" });
                vars.notifyCount = (vars.notifyCount ?? 0) + 1;
                yield inc("notify", 1, { at: 'r.notify("timed out")' });
                yield work(NOTIFY, "notify()", { at: 'r.notify("timed out")' });
              } else {
                vars.loserMs = 0;
              }
              yield done("wg");
            },
          }),
          settled: fact({ label: "settled", pos: [2, 0], value: "pending", states: ["pending", "settled"] }),
          notify: fact({ label: "notify", pos: [2, 2], value: 0, limit: 1 }),
        },
        insight: "No lock and no retry loop are needed. One-way false-to-true transitions let the loser return false at 0 ms.",
        stops: [
          {
            when: { op: "done", node: "wg", nth: 1 },
            say: "The loser returns at 0 ms while the winner runs notify.",
          },
        ],
        tests: { once: tests.once, noblock: tests.noblock },
        clock: { unit: "ms", budget: { at: LIMIT, label: "150ms limit" } },
        code: {
          file: "solution",
          text: `
@complete func (r *Responder) Complete(result string) bool {
@complete \tif !r.settled.CompareAndSwap(false, true) {
@complete \t\treturn false
@complete \t}
@complete \tr.notify("completed: " + result)
@complete \treturn true
@complete }
@timeout func (r *Responder) Timeout() bool {
@timeout \tif !r.settled.CompareAndSwap(false, true) {
@timeout \t\treturn false
@timeout \t}
@timeout \tr.notify("timed out")
@timeout \treturn true
@timeout }`,
        },
        expect: { outcome: "ok", t: NOTIFY, tests: { once: "pass", noblock: "pass" } },
      },
    },
    {
      id: "once-trap",
      chip: "Once",
      tier: "inside",
      summary: "sync.Once makes the losing caller wait 500 ms behind the winner's notify.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", 2);
              yield go("complete");
              yield go("timeout");
              yield wait("wg");
              yield fail("noblock");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          complete: goroutine({
            label: "Complete",
            pos: [1, 0],
            spawned: true,
            program: function* ({ vars }) {
              yield lock("onceMu");
              if (!vars.settled) {
                vars.settled = 1;
                yield set("settled", "settled");
                vars.notifyCount = 1;
                yield inc("notify");
                yield work(NOTIFY, "notify()");
              } else {
                vars.loserMs = NOTIFY;
              }
              yield unlock("onceMu");
              yield done("wg");
            },
          }),
          timeout: goroutine({
            label: "Timeout",
            pos: [1, 2],
            spawned: true,
            program: function* ({ vars }) {
              yield lock("onceMu");
              if (!vars.settled) {
                vars.settled = 1;
                yield set("settled", "settled");
                vars.notifyCount = 1;
                yield inc("notify");
                yield work(NOTIFY, "notify()");
              } else {
                vars.loserMs = NOTIFY;
              }
              yield unlock("onceMu");
              yield done("wg");
            },
          }),
          onceMu: mutex({ label: "once", pos: [2, 0] }),
          settled: fact({ label: "settled", pos: [2, 1], value: "pending", states: ["pending", "settled"] }),
          notify: fact({ label: "notify", pos: [2, 2], value: 0, limit: 1 }),
        },
        insight: "sync.Once guarantees one notify call, yet its internal lock blocks the loser for the full 500 ms. That fails the 150 ms budget.",
        stops: [
          {
            when: { op: "block" },
            say: "The loser waits behind the winner on sync.Once's lock.",
          },
        ],
        tests: { once: tests.once, noblock: tests.noblock },
        clock: { unit: "ms", budget: { at: LIMIT, label: "150ms limit" } },
        expect: { outcome: "ok", t: NOTIFY, tests: { once: "pass", noblock: "fail" } },
      },
    },
  ],
});
