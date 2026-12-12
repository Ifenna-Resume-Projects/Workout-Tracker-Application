import assert from "node:assert/strict";
import { test } from "node:test";

import { summarizeSets, today } from "../dist/format.js";

test("today uses the local date", () => {
  assert.equal(today(new Date(2025, 0, 5, 23, 59)), "2025-01-05");
});

test("sets are grouped by exercise in the order first done", () => {
  const exercises = [
    { id: 1, name: "Pull-up" },
    { id: 2, name: "Squat" },
  ];
  const sets = [
    { id: 1, exercise_id: 2, reps: 5, weight_kg: 102.5 },
    { id: 2, exercise_id: 1, reps: 8, weight_kg: 0 },
    { id: 3, exercise_id: 2, reps: 3, weight_kg: 105 },
  ];
  const lines = summarizeSets(sets, exercises).map((line) => line.replaceAll(" ", " "));
  assert.deepEqual(lines, ["Squat: 102.5 kg × 5, 105 kg × 3", "Pull-up: 8 reps"]);
});
