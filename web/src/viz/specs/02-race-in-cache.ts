// 02 shows why even cache hits mutate the LRU list and need write protection.
// Today models two concurrent hits mutating pages without a lock (not one
// hardware race order). Goal protects both cache and pages with a single lock.

import {
  add,
  defineViz,
  done,
  fact,
  fail,
  go,
  goroutine,
  inc,
  lock,
  mutex,
  pass,
  set,
  wait,
  waitgroup,
  work,
  unlock,
} from "../engine/ops.ts";
import type { TestDef } from "../engine/model.ts";

const K = {
  cacheSize: { value: 100, file: "main.go", text: "const CacheSize = 100" },
  dbMs: { value: 20, file: "mockdb.go", text: 'd, _ := time.ParseDuration("20ms")' },
  warmKeys: { value: 4, file: "check_test.go", text: "const warmKeys = 4" },
} as const;

const HITS = K.warmKeys.value;

const tests = {
  hits: { name: "TestConcurrentHits", short: "concurrent hits" },
  lru: { name: "TestLRU", short: "eviction" },
} satisfies Record<string, TestDef>;

export default defineViz({
  schema: 3,
  exercise: "02-race-in-cache",
  diagrams: { today: "fnv1a:5d5d21cb", goal: "fnv1a:5d5d21cb" },
  constants: K,
  spoilerOk: {
    pages: "the README and main.go both name pages",
    cache: "the README and main.go both name cache",
  },
  scenes: [
    {
      id: "today",
      chip: "Today",
      tier: "today",
      summary: "Two hits call MoveToFront on the same list with no lock.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", HITS);
              yield go("hit[*]");
              yield wait("wg");
              yield fail("hits");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          hit: goroutine({
            label: "hit",
            pos: [1, 1],
            count: HITS,
            base: 1,
            spawned: true,
            program: function* () {
              yield work(K.dbMs.value, "MoveToFront", { at: "k.pages.MoveToFront(e)" });
              yield inc("listWrites", 1, { at: "k.pages.MoveToFront(e)" });
              yield done("wg");
            },
          }),
          pages: fact({ label: "pages", pos: [2, 0], value: K.warmKeys.value }),
          listWrites: fact({ label: "concurrent", pos: [2, 2], value: 0, limit: 1 }),
        },
        insight: "Both hits run MoveToFront at once with no lock. Even a read hit changes the list. This shows the overlap, not one exact race order.",
        stops: [
          {
            when: { op: "work", g: "hit", nth: 2 },
            say: "Two goroutines change pages at the same time.",
          },
        ],
        tests: { hits: tests.hits },
        code: {
          file: "main.go",
          text: `
@hit func (k *KeyStoreCache) Get(key string) string {
@hit \tif e, ok := k.cache[key]; ok {
@hit \t\tk.pages.MoveToFront(e)
@hit \t\treturn e.Value.(page).Value
@hit \t}
…
@hit \tk.pages.PushFront(p)
@hit \tk.cache[key] = k.pages.Front()`,
        },
        expect: { outcome: "ok", tests: { hits: "fail" } },
      },
    },
    {
      id: "goal",
      chip: "Goal",
      tier: "goal",
      summary: "One lock keeps hits and misses from touching pages at the same time.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", HITS);
              yield go("hit[*]");
              yield wait("wg");
              yield pass("hits");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          hit: goroutine({
            label: "hit",
            pos: [1, 1],
            count: HITS,
            base: 1,
            spawned: true,
            program: function* () {
              yield lock("lock");
              yield work(K.dbMs.value, "MoveToFront");
              yield set("pages", K.warmKeys.value);
              yield unlock("lock");
              yield done("wg");
            },
          }),
          lock: mutex({ label: "lock", pos: [2, 0] }),
          pages: fact({ label: "pages", pos: [2, 2], value: K.warmKeys.value }),
        },
        insight: "Each caller takes the lock before reading cache or changing pages. Only one hit runs MoveToFront at a time.",
        stops: [
          {
            when: { op: "block", g: "hit" },
            say: "The second hit waits until the first finishes.",
          },
        ],
        tests: { hits: tests.hits },
        expect: { outcome: "ok", tests: { hits: "pass" } },
      },
    },
    {
      id: "lock",
      chip: "Lock",
      tier: "inside",
      summary: "k.mu guards the full Get call, including MoveToFront and misses.",
      model: {
        nodes: {
          test: goroutine({
            label: "test",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield add("wg", HITS);
              yield go("hit[*]");
              yield wait("wg");
              yield pass("hits");
            },
          }),
          wg: waitgroup({ label: "wg", pos: [0, 0] }),
          hit: goroutine({
            label: "hit",
            pos: [1, 1],
            count: HITS,
            base: 1,
            spawned: true,
            program: function* () {
              yield lock("mu", { at: "k.mu.Lock()" });
              yield work(K.dbMs.value, "MoveToFront", { at: "k.pages.MoveToFront(e)" });
              yield unlock("mu", { at: "defer k.mu.Unlock()" });
              yield done("wg");
            },
          }),
          mu: mutex({ label: "k.mu", pos: [2, 1] }),
        },
        insight: "A single mutex keeps cache, pages, and DB loads safe together. Each key loads only once. The trade-off is serial misses.",
        stops: [
          {
            when: { op: "block", g: "hit" },
            say: "k.mu blocks the second hit until MoveToFront returns.",
          },
        ],
        tests: { hits: tests.hits },
        code: {
          file: "solution",
          text: `
@hit func (k *KeyStoreCache) Get(key string) string {
@hit \tk.mu.Lock()
@hit \tdefer k.mu.Unlock()
@hit
@hit \tif e, ok := k.cache[key]; ok {
@hit \t\tk.pages.MoveToFront(e)
@hit \t\treturn e.Value.(page).Value
@hit \t}`,
        },
        expect: { outcome: "ok", tests: { hits: "pass" } },
      },
    },
    {
      id: "evict",
      chip: "Evict",
      tier: "inside",
      summary: "When full, a miss removes the tail entry and pushes the new key.",
      model: {
        nodes: {
          caller: goroutine({
            label: "caller",
            pos: [0, 1],
            main: true,
            program: function* () {
              yield lock("mu", { at: "k.mu.Lock()" });
              yield set("size", K.cacheSize.value);
              yield work(K.dbMs.value, "k.load(key)");
              yield inc("size", -1, { at: "k.pages.Remove(end)" });
              yield inc("size", 1, { at: "k.pages.PushFront(p)" });
              yield unlock("mu", { at: "defer k.mu.Unlock()" });
              yield pass("lru");
            },
          }),
          mu: mutex({ label: "k.mu", pos: [1, 0] }),
          size: fact({ label: "cache len", pos: [1, 2], value: K.cacheSize.value, limit: K.cacheSize.value }),
        },
        insight: "Holding k.mu across check, evict, and insert keeps cache and pages at the same length. No extra entry slips past CacheSize.",
        stops: [
          {
            when: { op: "inc", node: "size", nth: 1 },
            say: "The oldest entry leaves before the new one enters.",
          },
        ],
        tests: { lru: tests.lru },
        code: {
          file: "solution",
          text: `
@caller \tk.mu.Lock()
@caller \tdefer k.mu.Unlock()
…
@caller \tif len(k.cache) >= CacheSize {
@caller \t\tend := k.pages.Back()
@caller \t\tdelete(k.cache, end.Value.(page).Key)
@caller \t\tk.pages.Remove(end)
@caller \t}
@caller \tk.pages.PushFront(p)
@caller \tk.cache[key] = k.pages.Front()`,
        },
        expect: { outcome: "ok", tests: { lru: "pass" } },
      },
    },
  ],
});
