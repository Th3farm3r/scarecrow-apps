import assert from "node:assert/strict";
import { test } from "node:test";
import { startWords } from "../src/start.ts";

// 2027-01-20 16:00 UTC, and the miner begins 59 seconds before it.
const START = Date.UTC(2027, 0, 20, 16) / 1000;

test("the start is told in the person's time first, then in UTC", () => {
  assert.equal(
    startWords(START - 59, "America/New_York"),
    "20 January at 11:00 (16:00 UTC)",
  );
  assert.equal(startWords(START - 59, "UTC"), "20 January at 16:00 UTC");
  assert.equal(startWords(START - 59, "Europe/London"), "20 January at 16:00 UTC");
  assert.equal(
    startWords(START - 59, "Asia/Tokyo"),
    "21 January at 01:00 (20 January, 16:00 UTC)",
  );
  assert.equal(startWords(START, "Asia/Kolkata"), "20 January at 21:30 (16:00 UTC)");
});
