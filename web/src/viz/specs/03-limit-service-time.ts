// 03 shows per-user lifetime quota enforcement and why concurrent requests
// must share one mutex so two 6s calls cannot both see 10s remaining.

import {
  add,
  context,
  defineViz,
  done,
  fact,
  fail,
  go,
  goroutine,
  inc,
  lock,
  mutex,
  pass,
  set,
  sleep,
  unlock,
  wait,
  waitgroup,
  work,
} from "../engine/ops.ts";
import type { RunSummary, TestDef } from "../engine/model.ts";

const K = {
  quotaSec: { value: 10, file: "README.md", text: "Each free user gets 10 seconds of processing time total" },
  slowSec: { value: 11, file: "check_test.go", text: "time.Sleep(11 * time.Second)" },
  fourSec: { value: 4, file: "check_test.go", text: "time.Sleep(4 * time.Second)" },
  sixSec: { value: 6, file: "check_test.go", text: "time.Sleep(6 * time.Second)" },
  concurrent: { value: 2, file: "check_test.go", text: "const concurrentRequests = 2" },
} as const;

const QUOTA = K.quotaSec.value * 1000;
const SLOW = K.slowSec.value * 1000;
const FOUR = K.fourSec.value * 1000;
const SIX = K.sixSec.value * 1000;

const tests = {
  slow: { name: "TestHandleRequest_FreeUser_SlowProcessKilled", short: "stops at 10s" },
  accum: { name: "TestHandleRequest_FreeUser_AccumulatedTimeExceeded", short: "4+4+2 cutoff" },
  nodouble: {
    name: "TestHandleRequest_FreeUser_ConcurrentRequestsDoNotDoubleSpendQuota",
    short: "no double spend",
    judge: (run: RunSummary) => (run.vars.okCount ?? 0) <= 1,
  },
} satisfies Record<string, TestDef>;

export default defineViz({
  schema: 3,
  exercise: "03-limit-service-time",
  diagrams: { today: "fnv1a:08943c9a", goal: "fnv1a:08943c9a" },
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: "HandleRequest runs an 11s free job inline and returns true.",
      model: {
        nodes: {
          caller: goroutine({
            label: "HandleRequest",
            pos: [0, 0],
            main: true,
            program: function* () {
              yield work(SLOW, "process()", { at: "process()" });
              yield set("used", K.slowSec.value);
              yield fail("slow");
            },
          }),
          used: fact({ label: "used", pos: [1, 0], value: 0, limit: K.quotaSec.value, unit: "s" }),
        },
        insight: "HandleRequest ignores user type and quota. The 11s free job runs to completion and returns true, failing the limit check.",
        stops: [
          {
            when: { op: "set", node: "used" },
            say: "The free user used 11s on a 10s quota and got ok=true.",
          },
        ],
        tests: { slow: tests.slow },
        clock: { unit: "ms", budget: { at: QUOTA, label: "10s quota" } },
        code: {
          file: "main.go",
          text: `
@caller func HandleRequest(process func(), u *User) bool {
@caller \tprocess()
@caller \treturn true
@caller }`,
        },
        expect: { outcome: "ok", t: SLOW, tests: { slow: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: "HandleRequest stops waiting at 10s and returns false while process finishes.",
      model: {
        nodes: {
          caller: goroutine({
            label: "request",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield go("job");
              yield sleep(QUOTA);
              yield set("used", K.quotaSec.value);
              yield pass("slow");
            },
          }),
          job: goroutine({
            label: "process",
            pos: [1, 0],
            spawned: true,
            program: function* () {
              yield work(SLOW, "process()");
            },
          }),
          limit: context({ label: "quota", pos: [1, 2], deadline: QUOTA }),
          used: fact({ label: "used", pos: [2, 1], value: 0, limit: K.quotaSec.value, unit: "s" }),
        },
        insight: "Go cannot kill a goroutine directly. HandleRequest stops waiting at 10s and returns false while process finishes in the background.",
        stops: [
          {
            when: { op: "set", node: "used" },
            say: "The 10s quota fires. HandleRequest returns false right away.",
          },
        ],
        tests: { slow: tests.slow },
        clock: { unit: "ms", budget: { at: QUOTA, label: "10s quota" } },
        expect: { outcome: "ok", t: SLOW, tests: { slow: "pass" } },
      },
    },
    {
      id: "double",
      chip: "Trap",
      tier: "inside",
      summary: "Without u.mu, two 6s requests both see 10s left and both succeed.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", K.concurrent.value);
              yield go("req[*]");
              yield wait("wg");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          req: goroutine({
            label: "req",
            pos: [1, 1],
            count: K.concurrent.value,
            base: 1,
            spawned: true,
            program: function* ({ vars }) {
              // Both read TimeUsed = 0 before either charges it.
              yield work(SIX, "process()");
              vars.okCount = (vars.okCount ?? 0) + 1;
              yield inc("used", K.sixSec.value);
              yield done("wg");
            },
          }),
          used: fact({ label: "used", pos: [2, 1], value: 0, limit: K.quotaSec.value, unit: "s" }),
        },
        insight: "Both 6s requests read 10s left before either updates TimeUsed. Together they spend 12s on a 10s quota.",
        stops: [
          {
            when: { op: "inc", node: "used", nth: 2 },
            say: "Both calls returned true, spending 12s out of 10s.",
          },
        ],
        tests: { nodouble: tests.nodouble },
        clock: { unit: "ms", budget: { at: QUOTA, label: "10s quota" } },
        expect: { outcome: "ok", t: SIX, tests: { nodouble: "fail" } },
      },
    },
    {
      id: "serial",
      chip: "Serial",
      tier: "inside",
      summary: "u.mu runs A first (6s used), then B hits the remaining 4s limit.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", K.concurrent.value);
              yield go("req[*]");
              yield wait("wg");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          mu: mutex({ label: "u.mu", pos: [1, 0] }),
          req: goroutine({
            label: "req",
            pos: [1, 1],
            count: K.concurrent.value,
            base: 1,
            spawned: true,
            program: function* ({ vars }) {
              yield lock("mu", { at: "u.mu.Lock()" });
              const used = vars.used ?? 0;
              const rem = K.quotaSec.value - used;
              if (rem >= K.sixSec.value) {
                yield work(SIX, "process()");
                vars.used = used + K.sixSec.value;
                vars.okCount = (vars.okCount ?? 0) + 1;
                yield inc("used", K.sixSec.value, { at: "u.TimeUsed += time.Since(start)" });
              } else {
                yield sleep(rem * 1000);
                vars.used = K.quotaSec.value;
                yield set("used", K.quotaSec.value, { at: "u.TimeUsed += remaining" });
              }
              yield unlock("mu", { at: "defer u.mu.Unlock()" });
              yield done("wg");
            },
          }),
          used: fact({ label: "used", pos: [2, 1], value: 0, limit: K.quotaSec.value, unit: "s" }),
        },
        insight: "u.mu serializes calls for one user. The first 6s call succeeds. The second sees 4s left, times out, and returns false.",
        stops: [
          {
            when: { op: "block", g: "req" },
            say: "The second call waits on u.mu until the first updates TimeUsed.",
          },
        ],
        tests: { nodouble: tests.nodouble },
        clock: { unit: "ms", budget: { at: QUOTA, label: "10s quota" } },
        code: {
          file: "solution",
          text: `
@req \tu.mu.Lock()
@req \tdefer u.mu.Unlock()
@req
@req \tremaining := freeQuota - u.TimeUsed
…
@req \tcase <-done:
@req \t\tu.TimeUsed += time.Since(start)
@req \t\treturn true
@req \tcase <-ctx.Done():
@req \t\tu.TimeUsed += remaining
@req \t\treturn false`,
        },
        expect: { outcome: "ok", t: QUOTA, tests: { nodouble: "pass" } },
      },
    },
    {
      id: "quota",
      chip: "Quota",
      tier: "inside",
      summary: "Two 4s calls succeed, a third stops at 2s, and the next fails fast.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 0],
            main: true,
            program: function* () {
              yield work(FOUR, "call 1 (4s)");
              yield set("used", K.fourSec.value, { at: "u.TimeUsed += time.Since(start)" });
              yield work(FOUR, "call 2 (4s)");
              yield set("used", K.fourSec.value * 2, { at: "u.TimeUsed += time.Since(start)" });
              yield sleep((K.quotaSec.value - K.fourSec.value * 2) * 1000);
              yield set("used", K.quotaSec.value, { at: "u.TimeUsed += remaining" });
              yield work(0, "call 4 (0s)", { at: "if remaining <= 0 {" });
              yield pass("accum");
            },
          }),
          used: fact({ label: "used", pos: [1, 0], value: 0, limit: K.quotaSec.value, unit: "s" }),
        },
        insight: "Each call adds its used time to u.TimeUsed. Call 3 stops at 2s when quota hits 10s. Call 4 sees zero left and returns false at once.",
        stops: [
          {
            when: { op: "set", node: "used", nth: 3 },
            say: "After 4s + 4s + 2s, remaining drops to zero.",
          },
        ],
        tests: { accum: tests.accum },
        clock: { unit: "ms", budget: { at: QUOTA, label: "10s quota" } },
        code: {
          file: "solution",
          text: `
@test \tremaining := freeQuota - u.TimeUsed
@test \tif remaining <= 0 {
@test \t\treturn false
@test \t}
…
@test \tcase <-done:
@test \t\tu.TimeUsed += time.Since(start)
@test \t\treturn true
@test \tcase <-ctx.Done():
@test \t\tu.TimeUsed += remaining
@test \t\treturn false`,
        },
        expect: { outcome: "ok", t: QUOTA, tests: { accum: "pass" } },
      },
    },
  ],
});
