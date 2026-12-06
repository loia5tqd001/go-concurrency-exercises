// 15 contrasts a one-channel relay against an all-channel combine.
// Today models TestOrFiresOnAnyChannel: 5 channels, channels[3] closes at
// 50 ms, or blocks only on channels[0], test times out at 300 ms while or
// leaks. Goal watches all 5 inputs and closes combined at 50 ms. Inside shows
// Approach 1's flat sync.Once fan-out waking every watcher on orDone.

import {
  channel,
  close,
  defineViz,
  fail,
  go,
  goroutine,
  onRecv,
  pass,
  recv,
  select,
  sleep,
  start,
  stop,
  timer,
} from "../engine/ops.ts";
import type { Op, SelectResult } from "../engine/model.ts";

// Every number names its source in the committed exercise.
const K = {
  n: { value: 5, file: "check_test.go", text: "chans := makeSignalChannels(5)" },
  closeIdx: { value: 3, file: "check_test.go", text: "close(chans[3])" },
  closeMs: { value: 50, file: "check_test.go", text: "time.Sleep(50 * time.Millisecond)" },
  timeoutMs: { value: 300, file: "check_test.go", text: "case <-time.After(300 * time.Millisecond):" },
} as const;

const N = K.n.value;
const chId = (i: number): string => `ch${i}`;

const tests = {
  any: { name: "TestOrFiresOnAnyChannel", short: "any channel" },
};

const TODAY_CODE = `
@main func or(channels ...<-chan struct{}) <-chan struct{} {
@main 	orDone := make(chan struct{})
@main 	if len(channels) == 0 {
@main 		return orDone
@main 	}
@main
@or 	go func() {
@or 		defer close(orDone)
@or 		<-channels[0]
@or 	}()
@or
@main 	return orDone
@main }`;

const ONCE_CODE = `
@main func or(channels ...<-chan struct{}) <-chan struct{} {
@main 	if len(channels) == 1 {
@main 		return channels[0]
@main 	}
@main 	orDone := make(chan struct{})
@main 	var once sync.Once
@main 	for i := range channels {
@watcher 		go func() {
@watcher 			select {
@watcher 			case <-orDone:
@watcher 			case <-channels[i]:
@watcher 				once.Do(func() {
@watcher 					close(orDone)
@watcher 				})
@watcher 			}
@watcher 		}()
@main 	}
@main 	return orDone
@main }`;

function inputNodes() {
  const out: Record<string, ReturnType<typeof channel>> = {};
  for (let i = 0; i < N; i++) {
    out[chId(i)] = channel({ label: `channels-${i}`, pos: [i * 0.6, 0], cap: 0 });
  }
  return out;
}

function baseNodes() {
  return {
    trigger: goroutine({
      label: "trigger",
      pos: [0, 1.16],
      spawned: true,
      program: function* () {
        yield sleep(K.closeMs.value);
        yield close(chId(K.closeIdx.value));
      },
    }),
    ...inputNodes(),
    combined: channel({ label: "combined", pos: [2, 1.16], cap: 0 }),
    main: goroutine({
      label: "main",
      pos: [3, 1.16],
      main: true,
      program: function* () {
        yield go("trigger");
        yield go("or");
        yield* startTimerAndWait();
      },
    }),
    after: timer({ label: "after", pos: [3.3, 0], after: K.timeoutMs.value }),
  };
}

function* startTimerAndWait(): Generator<Op, void, SelectResult> {
  yield start("after");
  const r = yield select([onRecv("combined"), onRecv("after")]);
  if (r.i === 0) {
    yield stop("after");
    yield pass("any");
  } else {
    yield fail("any");
  }
}

export default defineViz({
  schema: 3,
  exercise: "15-or-channel-combinator",
  diagrams: { today: "fnv1a:dcf23330", goal: "fnv1a:dcf23330" },
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: `channels-${K.closeIdx.value} closes at ${K.closeMs.value} ms. or watches only channels-0, so main times out and or leaks.`,
      model: {
        nodes: {
          ...baseNodes(),
          or: goroutine({
            label: "or",
            pos: [1, 1.16],
            spawned: true,
            program: function* () {
              yield recv("ch0", { at: "<-channels[0]" });
              yield close("combined", { at: "defer close(orDone)" });
            },
          }),
        },
        insight: `The trigger closes channels-${K.closeIdx.value} at ${K.closeMs.value} ms. Because or waits only on channels-0, combined stays open past ${K.timeoutMs.value} ms and or leaks.`,
        stops: [
          {
            when: { op: "close", node: chId(K.closeIdx.value) },
            say: `channels-${K.closeIdx.value} closes at ${K.closeMs.value} ms, but or is blocked only on channels-0.`,
          },
          {
            when: { op: "fire", node: "after" },
            say: `At ${K.timeoutMs.value} ms main times out. TestOrFiresOnAnyChannel fails while or leaks.`,
          },
        ],
        tests,
        clock: { unit: "ms", budget: { at: K.timeoutMs.value, label: "timeout" } },
        code: { file: "main.go", text: TODAY_CODE },
        expect: { outcome: "leak", t: K.timeoutMs.value, tests: { any: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: `or watches all ${N} channels. Closing channels-${K.closeIdx.value} closes combined at ${K.closeMs.value} ms cleanly.`,
      model: {
        nodes: {
          ...baseNodes(),
          or: goroutine({
            label: "or",
            pos: [1, 1.16],
            spawned: true,
            program: function* () {
              yield select([onRecv("ch0"), onRecv("ch1"), onRecv("ch2"), onRecv("ch3"), onRecv("ch4")]);
              yield close("combined");
            },
          }),
        },
        insight: `or waits across all ${N} channels. Closing channels-${K.closeIdx.value} at ${K.closeMs.value} ms triggers combined immediately with zero leaked goroutines.`,
        stops: [
          {
            when: { op: "close", node: "combined" },
            say: `channels-${K.closeIdx.value} wakes or, which closes combined at ${K.closeMs.value} ms.`,
          },
        ],
        tests,
        clock: { unit: "ms", budget: { at: K.timeoutMs.value, label: "timeout" } },
        expect: { outcome: "ok", t: K.closeMs.value, tests: { any: "pass" } },
      },
    },
    {
      id: "once",
      chip: "Once",
      tier: "inside",
      summary: `Five watchers select on their own input and orDone. Closing channels-${K.closeIdx.value} lets once close orDone and unwind all five.`,
      model: {
        nodes: {
          trigger: goroutine({
            label: "trigger",
            pos: [0, 1.16],
            spawned: true,
            program: function* () {
              yield sleep(K.closeMs.value);
              yield close(chId(K.closeIdx.value));
            },
          }),
          ...inputNodes(),
          watcher: goroutine({
            label: "watcher",
            pos: [1, 1.16],
            count: N,
            spawned: true,
            program: function* ({ i, vars }) {
              const r = yield select([onRecv("combined"), onRecv(chId(i))], { at: "case <-channels[i]:" });
              if (r.i === 0) return;
              if (vars.closed !== 1) {
                vars.closed = 1;
                yield close("combined", { at: "close(orDone)" });
              }
            },
          }),
          combined: channel({ label: "orDone", pos: [2, 1.16], cap: 0 }),
          main: goroutine({
            label: "main",
            pos: [3, 1.16],
            main: true,
            program: function* () {
              yield go("trigger");
              yield go("watcher[*]", { at: "go func() {" });
              yield* startTimerAndWait();
            },
          }),
          after: timer({ label: "after", pos: [3.3, 0], after: K.timeoutMs.value }),
        },
        insight: `Each watcher selects on both orDone and its input. When watcher-3 closes orDone via sync.Once, the other four wake and exit cleanly.`,
        stops: [
          {
            when: { op: "close", node: "combined" },
            say: "Closing channels-3 runs once.Do, which closes orDone and wakes the other four watchers.",
          },
        ],
        tests,
        clock: { unit: "ms", budget: { at: K.timeoutMs.value, label: "timeout" } },
        code: { file: "solution", text: ONCE_CODE },
        expect: { outcome: "ok", t: K.closeMs.value, tests: { any: "pass" } },
      },
    },
  ],
});
