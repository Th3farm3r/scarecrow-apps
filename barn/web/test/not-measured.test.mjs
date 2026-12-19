// A young network: the payout window is not full yet, and there is no day to
// compare an hour with. The Barn must not say that no warning stands.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startBarn } from "./barn.mjs";

let barn;

before(async () => {
  barn = await startBarn("young");
});
after(async () => {
  await barn?.stop();
});

const PART =
  "Not measured yet. The payout window fills about 6 hours after the network starts.";

test("before the window is full, nothing is measured, and the Barn says so", async () => {
  const warnings = await barn.json("/api/warnings");
  assert.deepEqual(warnings.standing, []);
  assert.deepEqual(
    warnings.not_measured.map(({ cause }) => cause),
    ["part", "surge"],
  );
  assert.equal(warnings.not_measured[0].says, PART);
  assert.deepEqual((await barn.json("/api/status")).not_measured, warnings.not_measured);

  const { html } = await barn.page("/field");
  assert.ok(html.includes(PART), "the field says the window is not full");
  assert.match(html, /A surge is not measured yet/);
  assert.doesNotMatch(html, /No warning stands/);
});
