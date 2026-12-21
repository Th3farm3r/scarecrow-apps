import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));

test("every link is the Barn's own, which fetches nothing ahead", () => {
  const sources = ["app", "components", "lib"].flatMap((folder) =>
    readdirSync(join(web, folder), { recursive: true })
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => join(folder, name)),
  );
  const direct = sources.filter(
    (name) =>
      name !== join("components", "link.tsx") &&
      /from "next\/link"/.test(readFileSync(join(web, name), "utf8")),
  );
  assert.deepEqual(direct, []);
  assert.match(
    readFileSync(join(web, "components/link.tsx"), "utf8"),
    /prefetch=\{false\}/,
  );
});
