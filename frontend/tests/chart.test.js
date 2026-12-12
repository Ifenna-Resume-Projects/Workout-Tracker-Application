import assert from "node:assert/strict";
import { test } from "node:test";

import { dateTicks, niceTicks } from "../dist/chart.js";

test("value ticks are round and cover the data", () => {
  assert.deepEqual(niceTicks(92.5, 117.5), [90, 100, 110, 120]);
  assert.deepEqual(niceTicks(5, 8), [5, 6, 7, 8]);
});

test("value ticks work for a single value and never go below zero", () => {
  assert.deepEqual(niceTicks(100, 100), [95, 100, 105]);
  assert.deepEqual(niceTicks(2, 2), [0, 2, 4, 6, 8]);
});

test("date ticks never repeat a day", () => {
  const day = 24 * 60 * 60 * 1000;
  assert.deepEqual(dateTicks(0, 0, 5), [0]);
  assert.deepEqual(dateTicks(0, 2 * day, 5), [0, day, 2 * day]);
  assert.deepEqual(dateTicks(0, 100 * day, 3), [0, 50 * day, 100 * day]);
});
