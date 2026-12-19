import assert from "node:assert/strict";
import { test } from "node:test";
import { timeLeft } from "../src/words.ts";

test("the time left is said only once it is known, and roughly", () => {
  assert.equal(timeLeft(null), "");
  assert.equal(timeLeft(45), " About a minute or two left.");
  assert.equal(timeLeft(40 * 60 + 10), " About 40 minutes left.");
  assert.equal(timeLeft(5 * 3600), " About 5 hours left.");
});
