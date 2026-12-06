// 26 contrasts fail-early pipeline termination with Result-preserving flow.
// Today aborts parse at "abc" (dropping 7 of 8 readings) and reciprocal at 0.
// Goal propagates per-item Result values (int value or error) in input order,
// delivering all 8 Results cleanly.

import { append, channel, close, defineViz, fail, go, goroutine, pass, range, send, slice } from "../engine/ops.ts";

// Every number names its source in the committed exercise.
const K = {
  total: { value: 8, file: "README.md", text: "ProcessReadings: 8 results, in input order" },
} as const;

const READINGS = ["10", "abc", "5", "0", "-3", "xyz", "0", "7"] as const;

const tests = {
  all: { name: "TestAllReadingsProduceResults", short: "all results" },
  cont: { name: "TestProcessingContinuesPastBadReadings", short: "continues" },
};

const TODAY_CODE = `
@parse func parse(done <-chan struct{}, readings []string) <-chan Result {
@parse 	out := make(chan Result)
@parse 	go func() {
@parse 		defer close(out)
@parse 		for _, reading := range readings {
@parse 			n, err := strconv.Atoi(reading)
@parse 			if err != nil {
@parse 				// BUG: stop instead of reporting this reading.
@parse 				return
@parse 			}
@parse
@parse 			select {
@parse 			case <-done:
@parse 				return
@parse 			case out <- Result{Value: n}:
@parse 			}
@parse 		}
@parse 	}()
@parse 	return out
@parse }
…
@reciprocal func reciprocal(done <-chan struct{}, in <-chan Result) <-chan Result {
@reciprocal 	out := make(chan Result)
@reciprocal 	go func() {
@reciprocal 		defer close(out)
@reciprocal 		for res := range in {
@reciprocal 			if res.Value == 0 {
@reciprocal 				// BUG: stop instead of reporting this result.
@reciprocal 				return
@reciprocal 			}
@reciprocal
@reciprocal 			select {
@reciprocal 			case <-done:
@reciprocal 				return
@reciprocal 			case out <- res:
@reciprocal 			}
@reciprocal 		}
@reciprocal 	}()
@reciprocal 	return out
@reciprocal }
…
@main func ProcessReadings(done <-chan struct{}, readings []string) []Result {
@main 	out := reciprocal(done, parse(done, readings))
@main
@main 	results := make([]Result, 0, len(readings))
@main 	for res := range out {
@main 		results = append(results, res)
@main 	}
@main 	return results
@main }`;

function sceneNodes(keepGoing: boolean) {
  return {
    parse: goroutine({
      label: "parse",
      pos: [0, 0],
      spawned: true,
      program: function* () {
        for (const r of READINGS) {
          if (r === "abc" || r === "xyz") {
            if (!keepGoing) {
              yield close("in", { at: "defer close(out)" });
              return;
            }
            yield send("in", "err");
          } else {
            yield send("in", r, { at: "case out <- Result{Value: n}:" });
          }
        }
        yield close("in", { at: "defer close(out)" });
      },
    }),
    in: channel({ label: "in", pos: [1, 0], cap: 0 }),
    reciprocal: goroutine({
      label: "reciprocal",
      pos: [2, 0],
      spawned: true,
      program: function* () {
        let stopped = false;
        yield* range("in", function* (r) {
          if (stopped) return;
          if (r.v === "err") {
            yield send("out", "err", { at: "case out <- res:" });
          } else if (String(r.v) === "0") {
            if (!keepGoing) {
              stopped = true;
              return;
            }
            yield send("out", "err");
          } else {
            yield send("out", r.tok!, { at: "case out <- res:" });
          }
        });
        yield close("out", { at: "defer close(out)" });
      },
    }),
    out: channel({ label: "out", pos: [3, 0], cap: 0 }),
    main: goroutine({
      label: "main",
      pos: [3, 1],
      main: true,
      program: function* () {
        yield go("parse", { at: "out := reciprocal(done, parse(done, readings))" });
        yield go("reciprocal", { at: "out := reciprocal(done, parse(done, readings))" });
        let got = 0;
        yield* range(
          "out",
          function* (r) {
            yield append("results", r.tok!, { at: "results = append(results, res)" });
            got++;
          },
          { at: "for res := range out {" },
        );
        if (got === K.total.value) {
          yield pass("all");
          yield pass("cont");
        } else {
          yield fail("all");
          yield fail("cont");
        }
      },
    }),
    results: slice({ label: "results", pos: [1, 1], size: K.total.value }),
  };
}

export default defineViz({
  schema: 3,
  exercise: "26-pipeline-error-handling",
  diagrams: { today: "fnv1a:6fc1731e", goal: "fnv1a:6fc1731e" },
  anchors: [{ file: "main.go", text: 'readings := []string{"10", "abc", "5", "0", "-3", "xyz", "0", "7"}' }],
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: `parse returns on "abc" after forwarding "10", dropping the other ${K.total.value - 1} readings.`,
      model: {
        nodes: sceneNodes(false),
        insight: `parse emits "10" and then returns on "abc", closing the pipe early. Seven later readings never reach results.`,
        stops: [
          {
            when: { op: "close", node: "in" },
            say: `parse hit "abc" and returned early, cutting off the remaining ${K.total.value - 1} inputs.`,
          },
        ],
        tests,
        code: { file: "main.go", text: TODAY_CODE },
        expect: { outcome: "ok", tests: { all: "fail", cont: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: `parse emits errors inline and continues, while reciprocal keeps errors and converts zeroes. All ${K.total.value} Results arrive in order.`,
      model: {
        nodes: sceneNodes(true),
        insight: `Each bad input travels through the stages as an error Result without stopping the loop. All ${K.total.value} values finish in order.`,
        stops: [
          {
            when: { op: "send", g: "parse", node: "in", nth: 2 },
            say: `parse sends "err" for "abc" and keeps reading "5", "0", and the rest.`,
          },
          {
            when: { op: "send", g: "reciprocal", node: "out", nth: 4 },
            say: `reciprocal flags 0 as "err" and forwards every Result until all ${K.total.value} finish.`,
          },
        ],
        tests,
        expect: { outcome: "ok", tests: { all: "pass", cont: "pass" } },
      },
    },
  ],
});
