// 17 shows returning a channel immediately, deduplicating callers per key,
// caching the result, and releasing the map lock before ComputeExpensive.

import {
  add,
  channel,
  close,
  defineViz,
  done,
  fact,
  go,
  goroutine,
  inc,
  lock,
  mutex,
  pass,
  recv,
  send,
  set,
  unlock,
  wait,
  waitgroup,
  work,
} from "../engine/ops.ts";
import type { RunSummary, TestDef } from "../engine/model.ts";

const K = {
  latency: { value: 150, file: "mockcompute.go", text: "const ComputeLatency = 150 * time.Millisecond" },
  instantLimit: { value: 10, file: "check_test.go", text: "if elapsed >= 10*time.Millisecond {" },
} as const;

const LAT = K.latency.value;
const FAST_LIMIT = K.instantLimit.value;
// concurrency_test.go: threshold := ComputeLatency + ComputeLatency/2
const PAR_LIMIT = LAT + LAT / 2;

const tests = {
  instant: {
    name: "TestFutureReturnsImmediately",
    short: "returns < 10ms",
    judge: (run: RunSummary) => (run.vars.returned ?? Infinity) < FAST_LIMIT,
  },
  cached: { name: "TestFutureCachesAfterCompletion", short: "caches result" },
  parallel: {
    name: "TestFutureRunsDifferentKeysConcurrently",
    short: "2 keys overlap",
    judge: (run: RunSummary) => run.t < PAR_LIMIT,
  },
} satisfies Record<string, TestDef>;

export default defineViz({
  schema: 3,
  exercise: "17-future-promise",
  diagrams: { today: "fnv1a:f6ae6684", goal: "fnv1a:f6ae6684" },
  constants: K,
  anchors: [{ file: "concurrency_test.go", text: "threshold := ComputeLatency + ComputeLatency/2" }],
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: "Future runs ComputeExpensive inline and blocks for 150 ms before returning.",
      model: {
        nodes: {
          caller: goroutine({
            label: "caller",
            pos: [0, 1],
            main: true,
            program: function* ({ vars }) {
              yield work(LAT, "Compute", { at: "ch <- ComputeExpensive(key)" });
              yield send("ch", 42, { at: "ch <- ComputeExpensive(key)" });
              yield close("ch", { at: "close(ch)" });
              vars.returned = LAT;
              yield set("elapsed", LAT);
              yield recv("ch");
            },
          }),
          ch: channel({ label: "ch", pos: [1, 1], cap: 1 }),
          elapsed: fact({ label: "elapsed", pos: [2, 1], value: 0, limit: FAST_LIMIT, unit: "ms" }),
        },
        insight: "Future computes inline on the caller. It takes 150 ms just to return the channel, over the 10 ms limit.",
        stops: [
          {
            when: { op: "set", node: "elapsed" },
            say: "Future returned at 150 ms instead of right away.",
          },
        ],
        tests: { instant: tests.instant },
        clock: { unit: "ms", budget: { at: FAST_LIMIT, label: "10ms limit" } },
        code: {
          file: "main.go",
          text: `
@caller func Future(key string) <-chan int {
@caller \tch := make(chan int, 1)
@caller \tch <- ComputeExpensive(key)
@caller \tclose(ch)
@caller
@caller \treturn ch
@caller }`,
        },
        expect: { outcome: "ok", t: LAT, tests: { instant: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: "Future returns each channel at once while one worker computes for 150 ms.",
      model: {
        nodes: {
          caller: goroutine({
            label: "caller",
            pos: [0, 1],
            main: true,
            program: function* ({ vars }) {
              yield go("worker");
              vars.returned = 0;
              yield set("elapsed", 0);
              yield recv("ch");
            },
          }),
          worker: goroutine({
            label: "goroutine",
            pos: [1, 0],
            spawned: true,
            program: function* () {
              yield work(LAT, "Compute");
              yield send("ch", 42);
              yield close("ch");
            },
          }),
          ch: channel({ label: "ch", pos: [1, 2], cap: 1 }),
          elapsed: fact({ label: "elapsed", pos: [2, 1], value: 0, limit: FAST_LIMIT, unit: "ms" }),
        },
        insight: "Future starts the slow work in the background and returns ch at 0 ms. The caller waits only when it reads ch.",
        stops: [
          {
            when: { op: "set", node: "elapsed" },
            say: "Future returns at 0 ms while worker runs.",
          },
        ],
        tests: { instant: tests.instant },
        clock: { unit: "ms", budget: { at: FAST_LIMIT, label: "10ms limit" } },
        expect: { outcome: "ok", t: LAT, tests: { instant: "pass" } },
      },
    },
    {
      id: "cached",
      chip: "Cached",
      tier: "inside",
      summary: "sync.OnceValue runs ComputeExpensive once and serves the second call from cache.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield lock("mu", { at: "mu.Lock()" });
              yield unlock("mu", { at: "mu.Unlock()" });
              yield go("w1");
              yield recv("ch1");
              yield lock("mu", { at: "mu.Lock()" });
              yield unlock("mu", { at: "mu.Unlock()" });
              yield go("w2");
              yield recv("ch2");
              yield pass("cached");
            },
          }),
          mu: mutex({ label: "mu", pos: [1, 0] }),
          w1: goroutine({
            label: "call-1",
            pos: [1, 1],
            spawned: true,
            program: function* () {
              yield work(LAT, "Compute");
              yield inc("calls");
              yield send("ch1", 42, { at: "ch <- compute()" });
              yield close("ch1", { at: "close(ch)" });
            },
          }),
          w2: goroutine({
            label: "call-2",
            pos: [1, 2],
            spawned: true,
            program: function* () {
              yield send("ch2", 42, { at: "ch <- compute()" });
              yield close("ch2", { at: "close(ch)" });
            },
          }),
          ch1: channel({ label: "ch1", pos: [2, 1], cap: 1 }),
          ch2: channel({ label: "ch2", pos: [2, 2], cap: 1 }),
          calls: fact({ label: "calls", pos: [2, 0], value: 0, limit: 1 }),
        },
        insight: "The map stores a sync.OnceValue closure per key. Call 2 reuses the saved result in 0 ms, so ComputeExpensive runs once.",
        stops: [
          {
            when: { op: "send", g: "w2", node: "ch2" },
            say: "Call 2 returns the cached result with no extra work.",
          },
        ],
        tests: { cached: tests.cached },
        clock: { unit: "ms" },
        code: {
          file: "solution",
          text: `
@test \tmu.Lock()
@test \tcompute, ok := cache[key]
@test \tif !ok {
@test \t\tcompute = sync.OnceValue(func() int { return ComputeExpensive(key) })
@test \t\tcache[key] = compute
@test \t}
@test \tmu.Unlock()
…
@w1,w2 \t\tch <- compute()
@w1,w2 \t\tclose(ch)`,
        },
        expect: { outcome: "ok", t: LAT, tests: { cached: "pass" } },
      },
    },
    {
      id: "parallel",
      chip: "2 keys",
      tier: "inside",
      summary: "Releasing mu before compute lets two distinct keys finish together in 150 ms.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", 2);
              yield go("key[*]");
              yield wait("wg");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          mu: mutex({ label: "mu", pos: [1, 0] }),
          key: goroutine({
            label: "key",
            pos: [1, 1],
            count: 2,
            base: 1,
            spawned: true,
            program: function* () {
              yield lock("mu", { at: "mu.Lock()" });
              yield unlock("mu", { at: "mu.Unlock()" });
              yield work(LAT, "Compute", { at: "ch <- compute()" });
              yield done("wg");
            },
          }),
          calls: fact({ label: "calls", pos: [2, 1], value: 2 }),
        },
        insight: "mu protects only the map lookup and insert. Both keys compute outside mu, so they finish at 150 ms under the 225 ms limit.",
        stops: [
          {
            when: { op: "work", g: "key", nth: 2 },
            say: "Both distinct keys compute at the same time.",
          },
        ],
        tests: { parallel: tests.parallel },
        clock: { unit: "ms", budget: { at: PAR_LIMIT, label: "225ms limit" } },
        code: {
          file: "solution",
          text: `
@key \tmu.Lock()
@key \tcompute, ok := cache[key]
…
@key \tmu.Unlock()
…
@key \t\tch <- compute()`,
        },
        expect: { outcome: "ok", t: LAT, tests: { parallel: "pass" } },
      },
    },
  ],
});
