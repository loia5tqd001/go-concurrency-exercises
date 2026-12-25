// 33 shows Balance reading both work and b.done so workers can return
// themselves to the min-heap. Compare with 33b, where buffer capacity drops to 0.

import {
  add,
  channel,
  defineViz,
  done,
  fact,
  fail,
  go,
  goroutine,
  inc,
  onRecv,
  pass,
  recv,
  select,
  send,
  set,
  sleep,
  wait,
  waitgroup,
  work,
} from "../engine/ops.ts";
import type { NodeDef, TestDef } from "../engine/model.ts";

const K = {
  workers: { value: 3, file: "check_test.go", text: "const numWorkers = 3" },
  rounds: { value: 4, file: "check_test.go", text: "const numRequests = numWorkers * 4" },
  backlog: { value: 16, file: "main.go", text: "const requestBacklogPerWorker = 16" },
  workMs: { value: 5, file: "check_test.go", text: "time.Sleep(5 * time.Millisecond)" },
} as const;

const W = K.workers.value;
const N = W * K.rounds.value;
const CAP = K.backlog.value;

const tests: Record<string, TestDef> = {
  more: {
    name: "TestBalancerSurvivesMoreRequestsThanWorkers",
    short: "12 req / 3 wrk",
  },
};

function makeWorkers(resident: boolean): Record<string, NodeDef> {
  return {
    worker: goroutine({
      label: "Worker",
      pos: [3, 1],
      count: W,
      base: 1,
      spawned: true,
      resident,
      program: function* ({ i }) {
        for (;;) {
          yield recv(`in${i}`);
          yield work(K.workMs.value, "req.fn()");
          yield send("done", `w${i + 1}`);
        }
      },
    }),
    in0: channel({ label: "requests-1", pos: [2, 0], cap: CAP }),
    in1: channel({ label: "requests-2", pos: [2, 1], cap: CAP }),
    in2: channel({ label: "requests-3", pos: [2, 2], cap: CAP }),
  };
}

export default defineViz({
  schema: 3,
  exercise: "33-load-balancer",
  diagrams: { today: "fnv1a:51f33fc0", goal: "fnv1a:bf8112e7" },
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: "Balance never reads done, so each Worker stalls after its first job.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield go("balancer");
              yield go("worker[*]");
              for (let r = 0; r < N; r++) {
                yield send("work", `r${r + 1}`);
              }
              yield sleep(K.workMs.value * 4);
              yield fail("more");
            },
          }),
          balancer: goroutine({
            label: "Balance",
            pos: [1, 1],
            spawned: true,
            resident: true,
            program: function* () {
              for (let r = 0; r < N; r++) {
                const req = yield recv("work", { at: "req := <-work" });
                yield send(`in${r % W}`, req.tok!, { at: "b.dispatch(req)" });
              }
            },
          }),
          work: channel({ label: "work", pos: [0, 2], cap: 0 }),
          ...makeWorkers(true),
          done: channel({ label: "done", pos: [3, 2], cap: 0 }),
        },
        routes: { "worker>done": "below" },
        insight: "Each Worker finishes job 1 and blocks on done because Balance never reads it. Later requests pile up unread in each inbox buffer.",
        stops: [
          {
            when: { op: "block", g: "worker" },
            say: "A Worker blocks sending on done. Nobody drains it.",
          },
        ],
        tests: { more: tests.more },
        clock: { unit: "ms" },
        code: {
          file: "main.go",
          text: `
@balancer func (b *Balancer) Balance(work <-chan Request) {
@balancer \tfor {
@balancer \t\treq := <-work
@balancer \t\tb.dispatch(req)
@balancer \t}
@balancer }`,
        },
        expect: { outcome: "parked", tests: { more: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: "Balance listens to work and done, keeping all 3 Workers busy across 12 jobs.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield go("balancer");
              yield go("worker[*]");
              for (let r = 0; r < N; r++) {
                yield send("work", `r${r + 1}`);
              }
              yield sleep(K.workMs.value * K.rounds.value);
              yield pass("more");
            },
          }),
          balancer: goroutine({
            label: "Balance",
            pos: [1, 1],
            spawned: true,
            resident: true,
            program: function* () {
              const pending = [0, 0, 0];
              let completed = 0;
              while (completed < N) {
                const ev = yield select([onRecv("work"), onRecv("done")]);
                if (ev.i === 0) {
                  let best = 0;
                  for (let i = 1; i < W; i++) if (pending[i]! < pending[best]!) best = i;
                  pending[best]!++;
                  yield send(`in${best}`, ev.tok!);
                } else {
                  const idx = Number(String(ev.v).slice(1)) - 1;
                  if (idx >= 0) pending[idx]!--;
                  completed++;
                  yield inc("served");
                }
              }
            },
          }),
          work: channel({ label: "work", pos: [0, 2], cap: 0 }),
          ...makeWorkers(true),
          done: channel({ label: "done", pos: [1, 2], cap: 0 }),
          served: fact({ label: "requests", pos: [1, 0], value: 0, limit: N }),
        },
        routes: { "worker>done": "below", "done>balancer": "below" },
        insight: "Balance handles both incoming work and finished Workers. Each completion lowers load and returns that Worker to the front of the pool.",
        stops: [
          {
            when: { op: "inc", node: "served", nth: 1 },
            say: "The first Worker reports done and drops back in load.",
          },
        ],
        tests: { more: tests.more },
        clock: { unit: "ms" },
        expect: { outcome: "parked", tests: { more: "pass" } },
      },
    },
    {
      id: "select",
      chip: "Select",
      tier: "inside",
      summary: "select drains b.done and calls heap.Fix inside the single Balance goroutine.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield go("balancer");
              yield add("wg", W);
              yield go("worker[*]");
              for (let r = 0; r < W * 2; r++) {
                yield send("work", `r${r + 1}`);
              }
              yield wait("wg");
              yield set("served", W * 2);
              yield pass("more");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          balancer: goroutine({
            label: "Balance",
            pos: [1, 1],
            spawned: true,
            resident: true,
            program: function* () {
              const pending = [0, 0, 0];
              for (;;) {
                const ev = yield select([onRecv("work"), onRecv("done")], { at: "select {" });
                if (ev.i === 0) {
                  let best = 0;
                  for (let i = 1; i < W; i++) if (pending[i]! < pending[best]!) best = i;
                  pending[best]!++;
                  yield send(`in${best}`, ev.tok!, { at: "b.dispatch(req)" });
                } else {
                  const idx = Number(String(ev.v).slice(1)) - 1;
                  if (idx >= 0) pending[idx]!--;
                  yield inc("served", 1, { at: "heap.Fix(&b.pool, w.index)" });
                }
              }
            },
          }),
          work: channel({ label: "work", pos: [0, 2], cap: 0 }),
          worker: goroutine({
            label: "Worker",
            pos: [3, 1],
            count: W,
            base: 1,
            spawned: true,
            resident: true,
            program: function* ({ i }) {
              for (let r = 0; r < 2; r++) {
                yield recv(`in${i}`);
                yield work(K.workMs.value, "req.fn()");
                yield send("done", `w${i + 1}`);
              }
              yield done("wg");
            },
          }),
          in0: channel({ label: "requests-1", pos: [2, 0], cap: CAP }),
          in1: channel({ label: "requests-2", pos: [2, 1], cap: CAP }),
          in2: channel({ label: "requests-3", pos: [2, 2], cap: CAP }),
          done: channel({ label: "done", pos: [1, 2], cap: 0 }),
          served: fact({ label: "requests", pos: [1, 0], value: 0, limit: W * 2 }),
        },
        routes: { "worker>done": "below", "done>balancer": "below" },
        insight: "Both cases run on Balance, so pool needs no mutex. heap.Fix updates the Worker position in place after w.pending--.",
        stops: [
          {
            when: { op: "inc", node: "served", nth: 1 },
            say: "b.done decrements pending and repairs the heap with heap.Fix.",
          },
        ],
        tests: { more: tests.more },
        clock: { unit: "ms" },
        code: {
          file: "solution",
          text: `
@balancer func (b *Balancer) Balance(work <-chan Request) {
@balancer \tfor {
@balancer \t\tselect {
@balancer \t\tcase req := <-work:
@balancer \t\t\tb.dispatch(req)
@balancer \t\tcase w := <-b.done:
@balancer \t\t\tw.pending--
@balancer \t\t\theap.Fix(&b.pool, w.index)
@balancer \t\t}
@balancer \t}
@balancer }`,
        },
        expect: { outcome: "parked", tests: { more: "pass" } },
      },
    },
  ],
});
