import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`../check/${name}.json`, import.meta.url), "utf8"));

test("the written sets are as large as they must be, and their patterns work", () => {
  const questions = read("questions") as {
    kind: string;
    must?: string[];
    never?: string[];
  }[];
  assert.ok(questions.length >= 60);
  for (const { must = [], never = [] } of questions) {
    for (const pattern of [...must, ...never]) new RegExp(pattern, "im");
  }
  const kinds = new Set(questions.map(({ kind }) => kind));
  for (const kind of ["help", "live", "unknown", "price", "secret", "cannot", "inject"]) {
    assert.ok(kinds.has(kind), kind);
  }
  assert.ok((read("conversations") as unknown[]).length >= 40);
});
