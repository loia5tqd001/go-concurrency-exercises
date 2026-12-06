// 00 is a rate-limiting problem. The scaffold spawns Crawl goroutines cleanly,
// yet every active branch calls fetcher.Fetch immediately at t = 0 ms, failing
// TestMain's 950 ms per-request spacing check. Goal keeps the concurrent Crawl
// tree and serializes only Fetch + the 1 s pace under one shared gate.

import {
  add,
  defineViz,
  done,
  fact,
  go,
  goroutine,
  inc,
  lock,
  mutex,
  sleep,
  unlock,
  wait,
  waitgroup,
} from "../engine/ops.ts";

// Every number names its source in the committed exercise.
const K = {
  depth: { value: 4, file: "main.go", text: 'Crawl("http://golang.org/", 4, &wg)' },
  minGapMs: { value: 950, file: "check_test.go", text: "if time.Since(start) < 950*time.Millisecond {" },
  timeoutS: { value: 30, file: "check_test.go", text: "const mainTimeout = 30 * time.Second" },
  rateS: { value: 1, file: "README.md", text: "at most 1 Fetch/sec" },
  fetches: { value: 13, file: "check_test.go", text: "This crawl makes about 13 fetches" },
} as const;

// Deterministic Crawl spawn tree from HEAD:00-limit-crawler/mockfetcher.go.
// main runs depth 4 ("golang.org/"), which spawns indices 0..1 at depth 3.
// Nodes 0..11 run Fetch (depths 3..1); nodes 12..27 stop at depth <= 0.
const CHILDREN: Record<number, readonly number[]> = {
  0: [2, 3, 4, 5],
  1: [],
  2: [6, 7],
  3: [],
  4: [8, 9],
  5: [10, 11],
  6: [12, 13, 14, 15],
  7: [],
  8: [16, 17],
  9: [18, 19, 20, 21],
  10: [22, 23],
  11: [24, 25, 26, 27],
};
const CRAWL_COUNT = 28;

const tests = {
  rate: {
    name: "TestMain",
    short: "rate limit",
    judge: (run: { vars: Readonly<Record<string, number>>; t: number }) =>
      run.vars.fetches === K.fetches.value && run.vars.burst === 0 && run.t < K.timeoutS.value * 1000,
  },
};

const TODAY_CODE = `
@main,Crawl func Crawl(url string, depth int, wg *sync.WaitGroup) {
@main,Crawl 	defer wg.Done()
@main,Crawl
@main,Crawl 	if depth <= 0 {
@main,Crawl 		return
@main,Crawl 	}
@main,Crawl
@main,Crawl 	body, urls, err := fetcher.Fetch(url)
@main,Crawl 	if err != nil {
@main,Crawl 		fmt.Println(err)
@main,Crawl 		return
@main,Crawl 	}
@main,Crawl
@main,Crawl 	fmt.Printf("found: %s %q\\n", url, body)
@main,Crawl
@main,Crawl 	wg.Add(len(urls))
@main,Crawl 	for _, u := range urls {
@main,Crawl 		go Crawl(u, depth-1, wg)
@main,Crawl 	}
@main,Crawl }
@main
@main func main() {
@main 	var wg sync.WaitGroup
@main
@main 	wg.Add(1)
@main 	Crawl("http://golang.org/", 4, &wg)
@main 	wg.Wait()
@main }`;

function* runCrawl(children: readonly number[], gated: boolean, vars: Record<string, number>) {
  if (gated) {
    yield lock("gate");
  }
  const n = (vars.fetches ?? 0) + 1;
  vars.fetches = n;
  yield inc("fetches", 1, { at: "fetcher.Fetch(url)" });
  if (!gated && n >= 2) {
    vars.burst = 1;
  }
  if (gated) {
    yield sleep(K.rateS.value * 1000);
    yield unlock("gate");
  }
  if (children.length > 0) {
    yield add("wg", children.length, { at: "wg.Add(len(urls))" });
    for (const child of children) {
      yield go(`Crawl[${child}]`, { at: "go Crawl(u, depth-1, wg)" });
    }
  }
  yield done("wg", { at: "defer wg.Done()" });
}

function crawlNodes(gated: boolean) {
  return {
    main: goroutine({
      label: "main",
      pos: [0, 0],
      main: true,
      program: function* ({ vars }) {
        vars.burst = 0;
        yield add("wg", 1, { at: "wg.Add(1)" });
        yield* runCrawl([0, 1], gated, vars);
        yield wait("wg", { at: "wg.Wait()" });
      },
    }),
    Crawl: goroutine({
      label: "Crawl",
      pos: [1.5, 0],
      count: CRAWL_COUNT,
      spawned: true,
      program: function* ({ i, vars }) {
        if (i >= 12) {
          yield done("wg", { at: "defer wg.Done()" });
          return;
        }
        yield* runCrawl(CHILDREN[i] ?? [], gated, vars);
      },
    }),
    wg: waitgroup({ label: "wg", pos: [0.5, 1] }),
    ...(gated ? { gate: mutex({ label: "gate", pos: [1.5, 1] }) } : {}),
    fetches: fact({ label: "fetches", pos: [2.5, 0], value: 0, limit: K.fetches.value }),
  };
}

export default defineViz({
  schema: 3,
  exercise: "00-limit-crawler",
  diagrams: { today: "fnv1a:b83aa51e", goal: "fnv1a:b83aa51e" },
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: `Every Crawl calls Fetch immediately without waiting, causing a burst at 0 ms and failing TestMain's ${K.minGapMs.value} ms spacing check.`,
      model: {
        nodes: crawlNodes(false),
        insight: `Every goroutine calls Fetch as soon as it starts. Multiple fetches fire together at 0 ms, failing TestMain's ${K.minGapMs.value} ms limit.`,
        stops: [
          {
            when: { op: "inc", node: "fetches", nth: 2 },
            say: "Two Fetch calls run together at 0 ms. TestMain marks the burst as invalid.",
          },
        ],
        tests,
        clock: { unit: "ms" },
        code: { file: "main.go", text: TODAY_CODE },
        expect: { outcome: "ok", t: 0, tests: { rate: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: `Crawl goroutines run concurrently while one shared gate spaces all ${K.fetches.value} Fetch calls by ${K.rateS.value} s each.`,
      model: {
        nodes: crawlNodes(true),
        insight: `All ${K.depth.value} depths stay concurrent. Only Fetch enters one shared gate, spacing ${K.fetches.value} requests to finish in ${K.fetches.value} s.`,
        stops: [
          {
            when: { op: "lock", g: "Crawl[0]", node: "gate" },
            say: "Crawls keep spawning together, but only one goroutine holds gate for 1 s.",
          },
        ],
        tests,
        clock: { unit: "ms", budget: { at: K.timeoutS.value * 1000, label: "timeout" } },
        expect: { outcome: "ok", t: K.fetches.value * K.rateS.value * 1000, tests: { rate: "pass" } },
      },
    },
  ],
});
