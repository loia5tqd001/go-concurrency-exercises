import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import type { ExerciseSummary } from "../src/data.ts";
import { RECOMMENDED_IDS, defaultScope, neighbours, nextRecommended, recommendedExercises } from "../src/recommended.ts";

const generated = JSON.parse(
  readFileSync(new URL("../src/generated/exercises.json", import.meta.url), "utf8"),
) as { exercises: ExerciseSummary[] };

test("the recommended path is short, unique, and starts with 06", () => {
  assert.equal(RECOMMENDED_IDS.length, 15);
  assert.equal(new Set(RECOMMENDED_IDS).size, RECOMMENDED_IDS.length);
  assert.equal(RECOMMENDED_IDS[0], "06-fan-out-fan-in");
  assert.equal(RECOMMENDED_IDS.some((id) => /^0[0-5]-/.test(id)), false);
});

test("every recommendation exists, runs in the browser, and has a visualisation", () => {
  const byId = new Map(generated.exercises.map((exercise) => [exercise.id, exercise]));
  for (const id of RECOMMENDED_IDS) {
    const exercise = byId.get(id);
    assert.ok(exercise, `${id} is not an exercise`);
    assert.equal(exercise.unsupported, undefined, `${id} cannot run in the browser`);
    assert.ok(existsSync(new URL(`../src/viz/specs/${id}.ts`, import.meta.url)), `${id} has no visualisation`);
  }
});

test("recommendedExercises returns the curated order, not folder order", () => {
  const shuffled = [...generated.exercises].reverse();
  assert.deepEqual(
    recommendedExercises(shuffled).map((exercise) => exercise.id),
    [...RECOMMENDED_IDS],
  );
});

test("a direct link outside the recommended path opens the full list", () => {
  assert.equal(defaultScope("00-limit-crawler"), "all");
  assert.equal(defaultScope("04-graceful-sigint"), "all");
  assert.equal(defaultScope("06-fan-out-fan-in"), "recommended");
  assert.equal(defaultScope(), "recommended");
});

test("neighbours follows the active scope without looping at the ends", () => {
  const start = neighbours(generated.exercises, "06-fan-out-fan-in", "recommended");
  assert.equal(start.prev, undefined);
  assert.equal(start.next?.id, "07-or-done-channel");
  assert.equal(start.index, 0);
  assert.equal(start.total, 15);

  const mid = neighbours(generated.exercises, "11-worker-pool", "recommended");
  assert.equal(mid.prev?.id, "10-semaphore");
  assert.equal(mid.next?.id, "14-tee-channel");

  const end = neighbours(generated.exercises, "39-load-shedding", "recommended");
  assert.equal(end.prev?.id, "35-singleflight");
  assert.equal(end.next, undefined);
  assert.equal(end.index, 14);

  const allMid = neighbours(generated.exercises, "11-worker-pool", "all");
  assert.equal(allMid.prev?.id, "10-semaphore");
  assert.equal(allMid.next?.id, "12-pub-sub");
});

test("nextRecommended picks the first unpassed recommended exercise", () => {
  const fresh = nextRecommended(generated.exercises, {});
  assert.equal(fresh.passedCount, 0);
  assert.equal(fresh.total, 15);
  assert.equal(fresh.next?.id, "06-fan-out-fan-in");

  const partial = nextRecommended(generated.exercises, {
    "06-fan-out-fan-in": "passed",
    "07-or-done-channel": "failed",
  });
  assert.equal(partial.passedCount, 1);
  assert.equal(partial.next?.id, "07-or-done-channel");

  const allPassed = Object.fromEntries(RECOMMENDED_IDS.map((id) => [id, "passed" as const]));
  const done = nextRecommended(generated.exercises, allPassed);
  assert.equal(done.passedCount, 15);
  assert.equal(done.next, undefined);
});
