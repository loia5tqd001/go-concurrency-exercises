// 30 covers both livelock (fixed vs jittered backoff) and starvation (strict
// priority vs aging turns). Today/Goal animate Part 1; Inside adds Part 2.

import {
  add,
  defineViz,
  done,
  fact,
  fail,
  go,
  goroutine,
  inc,
  pass,
  set,
  sleep,
  wait,
  waitgroup,
  work,
} from "../engine/ops.ts";
import type { TestDef } from "../engine/model.ts";

const K = {
  probeMs: { value: 1, file: "main.go", text: "const probeWindow = 1 * time.Millisecond" },
  fixedMs: { value: 10, file: "main.go", text: "const fixedBackoff = 10 * time.Millisecond" },
  maxLowWait: { value: 10, file: "check_test.go", text: "const maxLowWaitCycles = 10" },
  agingPeriod: { value: 5, file: "README.md", text: "goal (age every 5th cycle)" },
  demoCycles: { value: 10, file: "main.go", text: "d.RunDispatchCycles(10)" },
} as const;

const PROBE = K.probeMs.value;
const FIXED = K.fixedMs.value;
const ROUNDS = 3;

const tests = {
  livelock: { name: "TestLivelockBothWorkersMakeProgress", short: "both progress" },
  bounded: { name: "TestDispatcherLowPriorityBoundedWait", short: "low <= 10" },
} satisfies Record<string, TestDef>;

export default defineViz({
  schema: 3,
  exercise: "30-livelock-starvation",
  diagrams: { today: "fnv1a:c72c13b3", goal: "fnv1a:c72c13b3" },
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: "Workers A and B sleep the same 10 ms backoff and collide every round.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", 2);
              yield go("worker[*]");
              yield wait("wg");
              yield fail("livelock");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          worker: goroutine({
            label: "worker",
            pos: [1, 1],
            count: 2,
            spawned: true,
            program: function* ({ vars }) {
              for (let r = 0; r < ROUNDS; r++) {
                vars.contenders = (vars.contenders ?? 0) + 1;
                yield set("contenders", vars.contenders);
                yield sleep(PROBE);
                const seen = vars.contenders;
                yield sleep(PROBE);
                vars.contenders = (vars.contenders ?? 1) - 1;
                yield set("contenders", vars.contenders);
                if (seen === 1) {
                  yield inc("progress");
                } else {
                  yield sleep(FIXED, { at: "time.Sleep(fixedBackoff)" });
                }
              }
              yield done("wg");
            },
          }),
          contenders: fact({ label: "contenders", pos: [2, 0], value: 0, limit: 1 }),
          progress: fact({ label: "progress", pos: [2, 2], value: 0 }),
        },
        insight: "Both workers wake at the same instant after the 10 ms backoff. Both see 2 contenders every round, so progress stays at 0.",
        stops: [
          {
            when: { op: "sleep", g: "worker", nth: 6 },
            say: "Round 2 ends with another collision. Both workers stay busy yet gain nothing.",
          },
        ],
        tests: { livelock: tests.livelock },
        clock: { unit: "ms" },
        code: {
          file: "main.go",
          text: `
@worker \t\t\tatomic.AddInt32(&contenders, 1)
@worker \t\t\ttime.Sleep(probeWindow)
@worker \t\t\tn := atomic.LoadInt32(&contenders)
@worker \t\t\ttime.Sleep(probeWindow)
@worker \t\t\tatomic.AddInt32(&contenders, -1)
@worker \t\t\tif n == 1 {
@worker \t\t\t\t*succeeded++
@worker \t\t\t\tcontinue
@worker \t\t\t}
@worker \t\t\ttime.Sleep(fixedBackoff)`,
        },
        expect: { outcome: "ok", tests: { livelock: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: "Different backoffs let A and B drift apart so both enter alone.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", 2);
              yield go("worker[*]");
              yield wait("wg");
              yield pass("livelock");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          worker: goroutine({
            label: "worker",
            pos: [1, 1],
            count: 2,
            spawned: true,
            program: function* ({ i, vars }) {
              // Deterministic offsets mirror two seeded per-worker backoffs.
              const jitter = i === 0 ? 1 : 6;
              for (let r = 0; r < ROUNDS; r++) {
                vars.contenders = (vars.contenders ?? 0) + 1;
                yield set("contenders", vars.contenders);
                yield sleep(PROBE);
                const seen = vars.contenders;
                yield sleep(PROBE);
                vars.contenders = (vars.contenders ?? 1) - 1;
                yield set("contenders", vars.contenders);
                if (seen === 1) {
                  yield inc("progress");
                } else {
                  yield sleep(FIXED + jitter);
                }
              }
              yield done("wg");
            },
          }),
          contenders: fact({ label: "contenders", pos: [2, 0], value: 0 }),
          progress: fact({ label: "progress", pos: [2, 2], value: 0 }),
        },
        insight: "Each worker sleeps 10 ms plus its own random delay. After the first collision, their wakes drift apart and both make progress.",
        stops: [
          {
            when: { op: "inc", node: "progress", nth: 1 },
            say: "One worker probes alone and records progress.",
          },
        ],
        tests: { livelock: tests.livelock },
        clock: { unit: "ms" },
        expect: { outcome: "ok", tests: { livelock: "pass" } },
      },
    },
    {
      id: "starved",
      chip: "Starved",
      tier: "inside",
      summary: "Strict priority serves 10 high jobs and leaves low waiting at 0.",
      model: {
        nodes: {
          dispatcher: goroutine({
            label: "Dispatcher",
            pos: [0, 1],
            main: true,
            program: function* () {
              for (let c = 1; c <= K.demoCycles.value; c++) {
                yield work(0, "take high");
                yield inc("highDone");
              }
              yield fail("bounded");
            },
          }),
          highDone: fact({ label: "high done", pos: [1, 0], value: 0 }),
          lowDone: fact({ label: "low done", pos: [1, 2], value: 0 }),
        },
        insight: "With a deep high queue, strict priority picks high every cycle. Low stays stuck at 0 past the 10 cycle bound.",
        stops: [
          {
            when: { op: "inc", node: "highDone", nth: K.demoCycles.value },
            say: "10 high jobs finished while low stayed at 0.",
          },
        ],
        tests: { bounded: tests.bounded },
        expect: { outcome: "ok", tests: { bounded: "fail" } },
      },
    },
    {
      id: "aging",
      chip: "Aging",
      tier: "inside",
      summary: "Cycle 5 and cycle 10 serve a low job while high keeps 80%.",
      model: {
        nodes: {
          dispatcher: goroutine({
            label: "Dispatcher",
            pos: [0, 1],
            main: true,
            program: function* () {
              for (let c = 1; c <= K.demoCycles.value; c++) {
                if (c % K.agingPeriod.value === 0) {
                  yield work(0, "aging low", { at: "if lowIsAgingTurn && len(d.low) > 0 {" });
                  yield inc("lowDone", 1, { at: "lowCompleted++" });
                } else {
                  yield work(0, "take high", { at: "if len(d.high) > 0 {" });
                  yield inc("highDone", 1, { at: "highCompleted++" });
                }
              }
              yield pass("bounded");
            },
          }),
          highDone: fact({ label: "high done", pos: [1, 0], value: 0 }),
          lowDone: fact({ label: "low done", pos: [1, 2], value: 0 }),
        },
        insight: "Every 5th cycle checks the low queue first. Low runs within 5 cycles, well under 10, while high still gets 80%.",
        stops: [
          {
            when: { op: "inc", node: "lowDone", nth: 1 },
            say: "On cycle 5, aging runs the oldest low job first.",
          },
        ],
        tests: { bounded: tests.bounded },
        code: {
          file: "solution",
          text: `
@dispatcher \t\td.cycle++
@dispatcher \t\tlowIsAgingTurn := d.cycle%agingPeriod == 0
@dispatcher
@dispatcher \t\tif lowIsAgingTurn && len(d.low) > 0 {
@dispatcher \t\t\td.low = d.low[1:]
@dispatcher \t\t\td.mu.Unlock()
@dispatcher \t\t\tlowCompleted++
@dispatcher \t\t\tcontinue
@dispatcher \t\t}
@dispatcher \t\tif len(d.high) > 0 {
@dispatcher \t\t\td.high = d.high[1:]
@dispatcher \t\t\td.mu.Unlock()
@dispatcher \t\t\thighCompleted++`,
        },
        expect: { outcome: "ok", tests: { bounded: "pass" } },
      },
    },
  ],
});
