// 34 visualizes Pike's concurrent prime sieve for Primes(3) = [2, 3, 5].
// Today passes nil for done: Primes exits after reading 5 and spawning filter(5),
// leaving all four pipeline stages blocked on send (generate 14, filter(2) 13,
// filter(3) 11, filter(5) 7). Goal closes one shared done channel and unwinds all four.

import { channel, close, defineViz, go, goroutine, onRecv, onSend, print, recv, select, send } from "../engine/ops.ts";

// Every number names its source in the committed exercise.
const K = {
  n: { value: 3, file: "README.md", text: "Primes(3) returns [2, 3, 5]" },
} as const;

const TODAY_CODE = `
@generate func generate(done <-chan struct{}) <-chan int {
@generate 	out := make(chan int)
@generate 	go func() {
@generate 		defer close(out)
@generate 		for i := 2; ; i++ {
@generate 			select {
@generate 			case out <- i:
@generate 			case <-done:
@generate 				return
@generate 			}
@generate 		}
@generate 	}()
@generate 	return out
@generate }
…
@filter2,filter3,filter5 func filter(done <-chan struct{}, in <-chan int, prime int) <-chan int {
@filter2,filter3,filter5 	out := make(chan int)
@filter2,filter3,filter5 	go func() {
@filter2,filter3,filter5 		defer close(out)
@filter2,filter3,filter5 		for {
@filter2,filter3,filter5 			select {
@filter2,filter3,filter5 			case i, ok := <-in:
@filter2,filter3,filter5 				if !ok {
@filter2,filter3,filter5 					return
@filter2,filter3,filter5 				}
@filter2,filter3,filter5 				if i%prime != 0 {
@filter2,filter3,filter5 					select {
@filter2,filter3,filter5 					case out <- i:
@filter2,filter3,filter5 					case <-done:
@filter2,filter3,filter5 						return
@filter2,filter3,filter5 					}
@filter2,filter3,filter5 				}
@filter2,filter3,filter5 			case <-done:
@filter2,filter3,filter5 				return
@filter2,filter3,filter5 			}
@filter2,filter3,filter5 		}
@filter2,filter3,filter5 	}()
@filter2,filter3,filter5 	return out
@filter2,filter3,filter5 }
…
@Primes func Primes(n int) []int {
@Primes 	ch := generate(nil)
@Primes
@Primes 	primes := make([]int, 0, n)
@Primes 	for len(primes) < n {
@Primes 		prime := <-ch
@Primes 		primes = append(primes, prime)
@Primes 		ch = filter(nil, ch, prime)
@Primes 	}
@Primes
@Primes 	return primes
@Primes }`;

function filterNode(id: string, label: string, pos: readonly [number, number], inCh: string, outCh: string, prime: number, cancelable: boolean) {
  return goroutine({
    label,
    pos,
    spawned: true,
    program: function* () {
      for (;;) {
        let ok = false;
        let v = 0;
        if (cancelable) {
          const r = yield select([onRecv(inCh), onRecv("done")]);
          if (r.i === 1 || !r.ok) {
            yield close(outCh);
            return;
          }
          ok = true;
          v = Number(r.v);
        } else {
          const r = yield recv(inCh, { at: "case i, ok := <-in:" });
          if (!r.ok) {
            yield close(outCh, { at: "defer close(out)" });
            return;
          }
          ok = true;
          v = Number(r.v);
        }
        if (ok && v % prime !== 0) {
          if (cancelable) {
            const s = yield select([onSend(outCh, v), onRecv("done")]);
            if (s.i === 1) {
              yield close(outCh);
              return;
            }
          } else {
            yield send(outCh, v, { at: "case out <- i:" });
          }
        }
      }
    },
  });
}

function sceneNodes(cancelable: boolean) {
  return {
    generate: goroutine({
      label: "generate",
      pos: [0, 0],
      spawned: true,
      program: function* () {
        for (let i = 2; i <= 20; i++) {
          if (cancelable) {
            const s = yield select([onSend("ch0", i), onRecv("done")]);
            if (s.i === 1) {
              yield close("ch0");
              return;
            }
          } else {
            yield send("ch0", i, { at: "case out <- i:" });
          }
        }
        yield close("ch0", { at: "defer close(out)" });
      },
    }),
    ch0: channel({ label: "ch-0", pos: [1, 0], cap: 0 }),
    filter2: filterNode("filter2", "filter(2)", [2, 0], "ch0", "ch1", 2, cancelable),
    ch1: channel({ label: "ch-1", pos: [3, 0], cap: 0 }),
    filter3: filterNode("filter3", "filter(3)", [4, 0], "ch1", "ch2", 3, cancelable),
    ch2: channel({ label: "ch-2", pos: [3, 1.1], cap: 0 }),
    filter5: filterNode("filter5", "filter(5)", [2, 1.1], "ch2", "ch3", 5, cancelable),
    ch3: channel({ label: "ch-3", pos: [1, 1.1], cap: 0 }),
    Primes: goroutine({
      label: "Primes",
      pos: [0, 1.1],
      main: true,
      program: function* () {
        yield go("generate", { at: "ch := generate(nil)" });
        const stages = [
          { ch: "ch0", filter: "filter2" },
          { ch: "ch1", filter: "filter3" },
          { ch: "ch2", filter: "filter5" },
        ] as const;
        for (const st of stages) {
          const r = yield recv(st.ch, { at: "prime := <-ch" });
          yield print(r.v as number, { at: "primes = append(primes, prime)" });
          yield go(st.filter, { at: "ch = filter(nil, ch, prime)" });
        }
        if (cancelable) {
          yield close("done");
        }
      },
    }),
    ...(cancelable ? { done: channel({ label: "done", pos: [4, 1.1], cap: 0 }) } : {}),
  };
}

export default defineViz({
  schema: 3,
  exercise: "34-prime-sieve",
  diagrams: { today: "fnv1a:140a0270", goal: "fnv1a:140a0270" },
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: `Primes(3) collects [2, 3, 5] and returns with done == nil, leaving all 4 stages blocked sending downstream.`,
      model: {
        nodes: sceneNodes(false),
        insight: `Primes reads [2, 3, 5], spawns filter(5), and returns. Because done is nil, filter(5), filter(3), filter(2), and generate stay stuck sending 7, 11, 13, and 14 forever.`,
        stops: [
          {
            when: { op: "return", g: "Primes" },
            say: "Primes has [2, 3, 5] and returns. It passed nil for done, so all four stages keep running.",
          },
          {
            when: { op: "end" },
            say: "All four stages end blocked on out <-: generate holds 14, filter(2) 13, filter(3) 11, filter(5) 7.",
          },
        ],
        code: { file: "main.go", text: TODAY_CODE },
        expect: { outcome: "leak" },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: `Primes(3) passes one shared done channel and closes it before returning, stopping all 4 pipeline stages at once.`,
      model: {
        nodes: sceneNodes(true),
        insight: `Closing the shared done channel broadcasts cancellation to every stage. Each blocked select exits cleanly with zero leaked goroutines.`,
        stops: [
          {
            when: { op: "close", node: "done" },
            say: "Primes closes the shared done channel before returning [2, 3, 5].",
          },
        ],
        expect: { outcome: "ok" },
      },
    },
  ],
});
