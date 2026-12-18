import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const site = fileURLToPath(new URL("../../site", import.meta.url));
const read = (path) => readFileSync(join(site, path), "utf8");
const html = [
  "index.html",
  "strawpaper.html",
  ...readdirSync(join(site, "docs")).map((file) => `docs/${file}`),
];

test("no page holds a script of its own, or a handler in an attribute", () => {
  for (const path of html) {
    const page = read(path);
    for (const [tag] of page.matchAll(/<script\b[^>]*>/g)) {
      assert.match(tag, /^<script src="\/[a-z]/, `${path}: ${tag}`);
    }
    assert.doesNotMatch(page, /<script\b[^>]*>[^<]/, path);
    assert.doesNotMatch(page, /\son[a-z]+="/, path);
    assert.doesNotMatch(page, /javascript:/i, path);
  }
});

test("the home page's script comes from the site, under the name of its contents", () => {
  const script = readFileSync(join(site, "scarecrow.js"));
  const version = createHash("sha256").update(script).digest("hex").slice(0, 12);
  assert.ok(
    read("index.html").includes(`<script src="/scarecrow.js?v=${version}"></script>`),
  );
});

test("the home page's script loads nothing, from anywhere, and keeps nothing", () => {
  const script = read("scarecrow.js");
  for (const never of [
    /https?:/,
    /["'`(]\/\//,
    /\bfetch\b/,
    /XMLHttpRequest/,
    /\bimport\b/,
    /Worker/,
    /WebSocket/,
    /EventSource/,
    /sendBeacon/,
    /Storage/,
    /indexedDB/,
    /cookie/,
    /\.src\b/,
    /href/,
    /<(img|script|link|iframe|video|audio)/,
  ]) {
    assert.doesNotMatch(script, never);
  }
});
