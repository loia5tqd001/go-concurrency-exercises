// 01 contrasts sequential batch execution against channel streaming.
// Today runs producer (5 reads + 1 EOF = 1920 ms) before consumer
// (5 checks = 1650 ms), ending at 3570 ms (over the 2500 ms budget).
// Goal runs producer in parallel over an unbuffered channel, ending at 1970 ms.

import { append, channel, close, defineViz, go, goroutine, print, range, send, slice, work } from "../engine/ops.ts";

// Every number names its source in the committed exercise.
const K = {
  readMs: { value: 320, file: "mockstream.go", text: "time.Sleep(320 * time.Millisecond)" },
  checkMs: { value: 330, file: "mockstream.go", text: "time.Sleep(330 * time.Millisecond)" },
  budgetMs: { value: 2500, file: "check_test.go", text: "if elapsed > 2500*time.Millisecond {" },
} as const;

const TWEETS = ["t1", "t2", "t3", "t4", "t5"] as const;
const END_TODAY = (TWEETS.length + 1) * K.readMs.value + TWEETS.length * K.checkMs.value;
const END_GOAL = K.readMs.value + TWEETS.length * K.checkMs.value;

const tests = {
  output: {
    name: "TestMainProducesCorrectOutput",
    short: "output",
    judge: (run: { vars: Readonly<Record<string, number>> }) => run.vars.printed === TWEETS.length,
  },
  concurrent: {
    name: "TestMainRunsProducerAndConsumerConcurrently",
    short: "under budget",
    judge: (run: { t: number }) => run.t <= K.budgetMs.value,
  },
};

const TODAY_CODE = `
@main func producer(stream Stream) (tweets []*Tweet) {
@main 	for {
@main 		tweet, err := stream.Next()
@main 		if err == ErrEOF {
@main 			return tweets
@main 		}
@main
@main 		tweets = append(tweets, tweet)
@main 	}
@main }
@main
@main func consumer(tweets []*Tweet) {
@main 	for _, t := range tweets {
@main 		if t.IsTalkingAboutGo() {
@main 			fmt.Println(t.Username, "\\ttweets about golang")
@main 		} else {
@main 			fmt.Println(t.Username, "\\tdoes not tweet about golang")
@main 		}
@main 	}
@main }
@main
@main func main() {
@main 	start := time.Now()
@main 	stream := GetMockStream()
@main
@main 	tweets := producer(stream)
@main
@main 	consumer(tweets)
@main
@main 	fmt.Printf("Process took %s\\n", time.Since(start))
@main }`;

export default defineViz({
  schema: 3,
  exercise: "01-producer-consumer",
  diagrams: { today: "fnv1a:713aa47a", goal: "fnv1a:713aa47a" },
  anchors: [{ file: "mockstream.go", text: "var mockdata = []Tweet{" }],
  constants: K,
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: `main buffers all tweets before consumer starts, finishing in ${END_TODAY} ms against a ${K.budgetMs.value} ms budget.`,
      model: {
        nodes: {
          main: goroutine({
            label: "main",
            pos: [0, 0],
            main: true,
            program: function* ({ vars }) {
              for (const t of TWEETS) {
                yield work(K.readMs.value, "Next()", { at: "tweet, err := stream.Next()" });
                yield append("tweets", t, { at: "tweets = append(tweets, tweet)" });
              }
              yield work(K.readMs.value, "Next() EOF", { at: "tweet, err := stream.Next()" });
              for (const t of TWEETS) {
                yield work(K.checkMs.value, "IsTalkingAboutGo", { at: "if t.IsTalkingAboutGo() {" });
                yield print(t, { at: "fmt.Println(t.Username" });
                vars.printed = (vars.printed ?? 0) + 1;
              }
            },
          }),
          tweets: slice({ label: "tweets", pos: [1, 0], size: TWEETS.length }),
        },
        insight: `main reads every tweet before checking the first one. Serializing both stages takes ${END_TODAY} ms, missing the ${K.budgetMs.value} ms limit.`,
        stops: [
          {
            when: { op: "work", g: "main", nth: TWEETS.length + 1 },
            say: "All 5 reads finish plus EOF. Only now does consumer start checking the first tweet.",
          },
        ],
        tests,
        clock: { unit: "ms", budget: { at: K.budgetMs.value, label: "budget" } },
        code: { file: "main.go", text: TODAY_CODE },
        expect: { outcome: "ok", t: END_TODAY, tests: { output: "pass", concurrent: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: `producer streams each tweet to consumer immediately, overlapping both stages to finish in ${END_GOAL} ms.`,
      model: {
        nodes: {
          producer: goroutine({
            label: "producer",
            pos: [0, 0],
            spawned: true,
            program: function* () {
              for (const t of TWEETS) {
                yield work(K.readMs.value, "Next()");
                yield send("tweets", t);
              }
              yield work(K.readMs.value, "Next() EOF");
              yield close("tweets");
            },
          }),
          tweets: channel({ label: "tweets", pos: [1, 0], cap: 0 }),
          consumer: goroutine({
            label: "consumer",
            pos: [2, 0],
            main: true,
            program: function* ({ vars }) {
              yield go("producer");
              yield* range("tweets", function* (r) {
                yield work(K.checkMs.value, "IsTalkingAboutGo");
                yield print(r.tok!);
                vars.printed = (vars.printed ?? 0) + 1;
              });
            },
          }),
        },
        insight: `After the first ${K.readMs.value} ms read, producer reads the next tweet while consumer checks the previous one. Total time drops to ${END_GOAL} ms.`,
        stops: [
          {
            when: { op: "send", g: "producer", node: "tweets", nth: 1 },
            say: `At ${K.readMs.value} ms tweet 1 moves straight to consumer while producer reads tweet 2.`,
          },
        ],
        tests,
        clock: { unit: "ms", budget: { at: K.budgetMs.value, label: "budget" } },
        expect: { outcome: "ok", t: END_GOAL, tests: { output: "pass", concurrent: "pass" } },
      },
    },
  ],
});
