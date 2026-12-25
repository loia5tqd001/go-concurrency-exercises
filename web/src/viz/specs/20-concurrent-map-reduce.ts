// 20 contrasts one sequential scan of 10 chunks (300 ms) with 10 isolated
// map workers writing local maps, joined before a single reduce step (30 ms).

import {
  add,
  defineViz,
  done,
  go,
  goroutine,
  put,
  slice,
  wait,
  waitgroup,
  work,
} from "../engine/ops.ts";
import type { RunSummary, TestDef } from "../engine/model.ts";

const K = {
  chunks: { value: 10, file: "check_test.go", text: "const sequentialTime = 10 * ProcessDelay" },
  delayMs: { value: 30, file: "mockchunks.go", text: "const ProcessDelay = 30 * time.Millisecond" },
  budgetMs: { value: 100, file: "check_test.go", text: "const budget = 100 * time.Millisecond" },
} as const;

const N = K.chunks.value;
const D = K.delayMs.value;
const BUDGET = K.budgetMs.value;

const tests = {
  concurrency: {
    name: "TestWordCountConcurrency",
    short: "under 100ms",
    judge: (run: RunSummary) => run.t < BUDGET,
  },
} satisfies Record<string, TestDef>;

export default defineViz({
  schema: 3,
  exercise: "20-concurrent-map-reduce",
  diagrams: { today: "fnv1a:9675d953", goal: "fnv1a:9675d953" },
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: "One goroutine counts 10 chunks one by one in 300 ms, missing the 100 ms limit.",
      model: {
        nodes: {
          caller: goroutine({
            label: "WordCount",
            pos: [0, 0],
            main: true,
            program: function* () {
              for (let i = 0; i < N; i++) {
                yield work(D, "count chunk", { at: "time.Sleep(ProcessDelay)" });
                yield put("result", i, `c${i}`);
              }
            },
          }),
          result: slice({ label: "result map", pos: [1, 0], size: N }),
        },
        insight: "Each chunk waits for the one before it. Ten chunks at 30 ms take 300 ms, far past the 100 ms limit.",
        stops: [
          {
            when: { op: "work", g: "caller", nth: 4 },
            say: "At 90 ms only three chunks are done.",
          },
        ],
        tests: { concurrency: tests.concurrency },
        clock: { unit: "ms", budget: { at: BUDGET, label: "100ms limit" } },
        code: {
          file: "main.go",
          text: `
@caller func WordCount(chunks []string) map[string]int {
@caller \tresult := make(map[string]int)
@caller
@caller \tfor _, chunk := range chunks {
@caller \t\ttime.Sleep(ProcessDelay)
@caller \t\tfor _, word := range strings.Fields(chunk) {
@caller \t\t\tresult[word]++
@caller \t\t}
@caller \t}`,
        },
        expect: { outcome: "ok", t: N * D, tests: { concurrency: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: "Ten map workers count in parallel, then one reduce step merges all counts.",
      model: {
        nodes: {
          caller: goroutine({
            label: "WordCount",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("done", N);
              yield go("map[*]");
              yield wait("done");
              yield work(0, "reduce");
            },
          }),
          done: waitgroup({ label: "merge", pos: [1, 0] }),
          map: goroutine({
            label: "map",
            pos: [1, 1],
            count: N,
            spawned: true,
            program: function* ({ i }) {
              yield work(D, "count chunk");
              yield put("partials", i, `m${i}`);
              yield done("done");
            },
          }),
          partials: slice({ label: "local map", pos: [2, 1], size: N }),
        },
        insight: "Each worker counts into its own local map. All 10 overlap in 30 ms. Then one goroutine merges them with no race.",
        stops: [
          {
            when: { op: "work", g: "map", nth: N },
            say: "All 10 chunks run at once in 30 ms.",
          },
        ],
        tests: { concurrency: tests.concurrency },
        clock: { unit: "ms", budget: { at: BUDGET, label: "100ms limit" } },
        expect: { outcome: "ok", t: D, tests: { concurrency: "pass" } },
      },
    },
    {
      id: "indexed",
      chip: "Indexed",
      tier: "inside",
      summary: "Each wg.Go worker writes only partials[i]. wg.Wait orders the merge.",
      model: {
        nodes: {
          caller: goroutine({
            label: "WordCount",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", N);
              yield go("worker[*]");
              yield wait("wg");
              yield work(0, "merge", { at: "result[word] += count" });
            },
          }),
          wg: waitgroup({ label: "wg", pos: [1, 0] }),
          worker: goroutine({
            label: "worker",
            pos: [1, 1],
            count: N,
            spawned: true,
            program: function* ({ i }) {
              yield work(D, "count chunk", { at: "time.Sleep(ProcessDelay)" });
              yield put("partials", i, `m${i}`, { at: "partials[i] = local" });
              yield done("wg");
            },
          }),
          partials: slice({ label: "partials", pos: [2, 1], size: N }),
        },
        insight: "No mutex is needed. Each worker owns one slice slot. wg.Wait() finishes every write before reduce reads partials.",
        stops: [
          {
            when: { op: "wait", g: "caller" },
            say: "Reduce waits until every map worker completes.",
          },
        ],
        tests: { concurrency: tests.concurrency },
        clock: { unit: "ms", budget: { at: BUDGET, label: "100ms limit" } },
        code: {
          file: "solution",
          text: `
@caller \tpartials := make([]map[string]int, len(chunks))
@caller \tvar wg sync.WaitGroup
@caller \tfor i, chunk := range chunks {
@worker \t\twg.Go(func() {
@worker \t\t\ttime.Sleep(ProcessDelay)
@worker \t\t\tlocal := make(map[string]int)
…
@worker \t\t\tpartials[i] = local
@worker \t\t})
@caller \t}
@caller \twg.Wait()
…
@caller \t\t\tresult[word] += count`,
        },
        expect: { outcome: "ok", t: D, tests: { concurrency: "pass" } },
      },
    },
  ],
});
