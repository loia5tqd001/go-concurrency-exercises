import { test } from "node:test";
import assert from "node:assert/strict";
import { onDoorIntent, openDoor, type DoorIntent } from "../src/viz/doorIntent.ts";

test("openDoor buffers pending until an owning door mounts", () => {
  const receivedOther: DoorIntent[] = [];
  const receivedOwner: DoorIntent[] = [];
  let nonMatchingChecks = 0;

  openDoor({ exercise: "18-bounded-pipeline-backpressure", scene: "today", step: 0 });

  const stopOtherExercise = onDoorIntent("06-fan-out-fan-in", (intent) => {
    receivedOther.push(intent);
    return true;
  });
  const stopNonMatchingDoor = onDoorIntent("18-bounded-pipeline-backpressure", (intent) => {
    nonMatchingChecks++;
    if (intent.scene !== "goal") return false;
    receivedOther.push(intent);
    return true;
  });
  assert.equal(nonMatchingChecks, 1);
  assert.equal(receivedOther.length, 0);

  const stopOwner = onDoorIntent("18-bounded-pipeline-backpressure", (intent) => {
    if (intent.scene !== "today") return false;
    receivedOwner.push(intent);
    return true;
  });
  assert.deepEqual(receivedOwner, [{ exercise: "18-bounded-pipeline-backpressure", scene: "today", step: 0 }]);

  // Pending was cleared once the owning door handled it.
  const receivedLate: DoorIntent[] = [];
  const stopLate = onDoorIntent("18-bounded-pipeline-backpressure", (intent) => {
    receivedLate.push(intent);
    return true;
  });
  assert.equal(receivedLate.length, 0);

  stopOtherExercise();
  stopNonMatchingDoor();
  stopOwner();
  stopLate();
});

test("openDoor saves pending when mounted doors do not own the requested scene", () => {
  const seenByGoal: DoorIntent[] = [];
  const stopGoal = onDoorIntent("28-replicated-requests", (intent) => {
    seenByGoal.push(intent);
    return intent.scene === "goal";
  });

  openDoor({ exercise: "28-replicated-requests", scene: "today", step: 0 });
  assert.equal(seenByGoal.length, 1);

  const seenByToday: DoorIntent[] = [];
  const stopToday = onDoorIntent("28-replicated-requests", (intent) => {
    if (intent.scene !== "today") return false;
    seenByToday.push(intent);
    return true;
  });
  assert.deepEqual(seenByToday, [{ exercise: "28-replicated-requests", scene: "today", step: 0 }]);

  stopGoal();
  stopToday();
});

test("openDoor resolves tier intents once an owning door mounts", () => {
  const seen: string[] = [];

  openDoor({ exercise: "06-fan-out-fan-in", tier: "today", step: 0 });

  const stopGoal = onDoorIntent("06-fan-out-fan-in", (intent) => {
    if (intent.tier === "today") return false;
    seen.push("goal");
    return true;
  });
  const stopToday = onDoorIntent("06-fan-out-fan-in", (intent) => {
    if (intent.tier !== "today") return false;
    seen.push("today");
    return true;
  });

  assert.deepEqual(seen, ["today"]);
  stopGoal();
  stopToday();
});
