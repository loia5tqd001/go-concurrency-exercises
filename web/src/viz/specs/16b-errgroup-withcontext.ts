// 16b isolates early context cancellation from errgroup's first-error rule.
// Models TestFailFastCancelsSiblingContext: one task returns an error right
// away while n = 5 siblings select on ctx.Done() vs 1 s time.After timers.
// Today returns parent ctx unchanged, so siblings sleep the full 1000 ms.
// Goal cancels the derived ctx on the first error, waking all 5 siblings at 0 ms.

import {
  add,
  cancel,
  defineViz,
  done,
  go,
  goroutine,
  onRecv,
  select,
  start,
  stop,
  timer,
  wait,
  waitgroup,
} from "../engine/ops.ts";

// Every number names its source in the committed exercise.
const K = {
  n: { value: 5, file: "check_test.go", text: "const n = 5" },
  budgetMs: { value: 100, file: "check_test.go", text: "const budget = 100 * time.Millisecond" },
} as const;

const N = K.n.value;
const SIBLING_WAIT_MS = 1000; // time.Second from anchored check_test.go case below
const timerOf = (i: number): string => `t${i}`;

const tests = {
  cancel: {
    name: "TestFailFastCancelsSiblingContext",
    short: "cancel siblings",
    judge: (run: { t: number }) => run.t < K.budgetMs.value,
  },
};

const TODAY_CODE = `
@main func WithContext(ctx context.Context) (*Group, context.Context) {
@main 	return &Group{}, ctx
@main }
@main
@main func (g *Group) Go(f func() error) {
@main 	g.wg.Add(1)
@failing,siblings 	go func() {
@failing,siblings 		defer g.wg.Done()
@failing,siblings 		if err := f(); err != nil {
@failing 			g.errOnce.Do(func() {
@failing 				g.firstErr = err
@failing 			})
@failing,siblings 		}
@failing,siblings 	}()
@main }
@main
@main func (g *Group) Wait() error {
@main 	g.wg.Wait()
@main 	return g.firstErr
@main }`;

const TIMER_POS: readonly [number, number][] = [
  [1, 0],
  [2, 0],
  [3, 0],
  [1, 2],
  [2, 2],
];

function sceneNodes(cancelsOnError: boolean) {
  const timers: Record<string, ReturnType<typeof timer>> = {};
  for (let i = 0; i < N; i++) {
    timers[timerOf(i)] = timer({ label: `After-${i}`, pos: TIMER_POS[i]!, after: SIBLING_WAIT_MS });
  }
  return {
    main: goroutine({
      label: "Wait",
      pos: [0, 1],
      main: true,
      program: function* () {
        yield add("wg", 1 + N, { at: "g.wg.Add(1)" });
        yield go("failing", { at: "go func() {" });
        yield go("siblings[*]", { at: "go func() {" });
        yield wait("wg", { at: "g.wg.Wait()" });
      },
    }),
    failing: goroutine({
      label: "failing",
      pos: [1, 1],
      spawned: true,
      program: function* () {
        if (cancelsOnError) {
          yield cancel("ctx");
        }
        yield done("wg", { at: "defer g.wg.Done()" });
      },
    }),
    ctx: { kind: "context" as const, label: "ctx", pos: [2, 1] as const },
    siblings: goroutine({
      label: "siblings",
      pos: [3, 1],
      count: N,
      spawned: true,
      program: function* ({ i }) {
        yield start(timerOf(i));
        const r = yield select([onRecv("ctx"), onRecv(timerOf(i))]);
        if (r.i === 0) {
          yield stop(timerOf(i));
        }
        yield done("wg", { at: "defer g.wg.Done()" });
      },
    }),
    ...timers,
    wg: waitgroup({ label: "wg", pos: [0, 0] }),
  };
}

export default defineViz({
  schema: 3,
  exercise: "16b-errgroup-withcontext",
  diagrams: { today: "fnv1a:a6743d8f", goal: "fnv1a:a6743d8f" },
  anchors: [{ file: "check_test.go", text: "case <-time.After(time.Second):" }],
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: `One task fails at 0 ms, yet WithContext never cancels ctx. All ${N} siblings wait ${SIBLING_WAIT_MS} ms, missing the ${K.budgetMs.value} ms budget.`,
      model: {
        nodes: sceneNodes(false),
        insight: `WithContext returns parent ctx unchanged. When failing sets firstErr at 0 ms, ctx stays open, so all ${N} siblings wait ${SIBLING_WAIT_MS} ms.`,
        stops: [
          {
            when: { op: "done", g: "failing", node: "wg" },
            say: `failing returned an error at 0 ms, yet ctx is still active. All ${N} siblings keep waiting.`,
          },
        ],
        tests,
        clock: { unit: "ms", budget: { at: K.budgetMs.value, label: "budget" } },
        code: { file: "main.go", text: TODAY_CODE },
        expect: { outcome: "ok", t: SIBLING_WAIT_MS, tests: { cancel: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: `WithContext derives a cancelable ctx. The first error cancels ctx at 0 ms, waking all ${N} siblings at once.`,
      model: {
        nodes: sceneNodes(true),
        insight: `First failure cancels the child ctx at 0 ms. All ${N} siblings exit through ctx.Done() right away, so Wait returns within the ${K.budgetMs.value} ms budget.`,
        stops: [
          {
            when: { op: "cancel", node: "ctx" },
            say: `failing cancels ctx right at 0 ms, waking all ${N} waiting siblings before their timers fire.`,
          },
        ],
        tests,
        clock: { unit: "ms", budget: { at: K.budgetMs.value, label: "budget" } },
        expect: { outcome: "ok", t: 0, tests: { cancel: "pass" } },
      },
    },
  ],
});
