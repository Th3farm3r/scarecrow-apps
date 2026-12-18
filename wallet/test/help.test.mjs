// The help inside the wallet: made from our own files, the same each time, and
// holding only what our Markdown makes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build, WEB } from "../help.mjs";

/** Each tag the help may hold, and the attributes it may have. */
const ALLOWED = {
  a: ["data-at", "data-page", "data-web", "href"],
  blockquote: [],
  br: [],
  code: [],
  div: ["class"],
  em: [],
  h2: ["id"],
  h3: ["id"],
  h4: ["id"],
  hr: [],
  li: [],
  ol: ["start"],
  p: [],
  pre: [],
  strong: [],
  table: [],
  tbody: [],
  td: [],
  th: [],
  thead: [],
  tr: [],
  ul: [],
};

const pages = build();

test("the help is the same each time it is made", () => {
  assert.equal(JSON.stringify(build()), JSON.stringify(pages));
});

test("the help holds only the tags and attributes our Markdown makes", () => {
  for (const page of pages) {
    // Every < starts a tag, and every tag is one of ours.
    const tags = page.html.match(/<[^>]*>/g) ?? [];
    assert.equal(tags.length, (page.html.match(/</g) ?? []).length, page.name);
    for (const tag of tags) {
      const found = tag.match(/^<\/?([a-z0-9]+)((?:\s+[a-z-]+="[^"<>]*")*)\s*\/?>$/);
      assert.ok(found, `${page.name}: ${tag}`);
      const [, name, attributes] = found;
      assert.ok(Object.hasOwn(ALLOWED, name), `${page.name}: ${tag}`);
      for (const [, attribute, value] of attributes.matchAll(/([a-z-]+)="([^"]*)"/g)) {
        assert.ok(ALLOWED[name].includes(attribute), `${page.name}: ${tag}`);
        if (attribute === "href") assert.equal(value, "#help", `${page.name}: ${tag}`);
        if (attribute === "class") assert.equal(value, "scroll", `${page.name}: ${tag}`);
        if (attribute === "data-web") assert.ok(Object.values(WEB).includes(value), tag);
      }
    }
    assert.doesNotMatch(
      page.html,
      /javascript:|on[a-z]+=|<script|<img|<iframe|style=/i,
      page.name,
    );
  }
});

test("a link inside the help leads to a page that is there", () => {
  const names = new Set(pages.map((page) => page.name));
  for (const page of pages) {
    for (const [, name] of page.html.matchAll(/data-page="([^"]+)"/g)) {
      assert.ok(names.has(name), `${page.name}: ${name}`);
    }
  }
});

test("the help has every page of the documentation and the strawpaper", () => {
  const names = pages.map((page) => page.name);
  for (const name of [
    "start-here",
    "download",
    "wallet",
    "send",
    "mine",
    "pool",
    "strawpaper",
  ]) {
    assert.ok(names.includes(name), name);
  }
});

test("every question mark in the wallet opens a page and a heading that are there", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const src = new URL("../src/", import.meta.url);
  const files = readdirSync(src, { recursive: true }).filter((file) =>
    /\.tsx?$/.test(file),
  );
  let found = 0;
  for (const file of files) {
    const code = readFileSync(new URL(file, src), "utf8");
    for (const [, name, at] of code.matchAll(
      /<Ask\s+page="([a-z-]+)"(?:\s+at="([a-z0-9-]+)")?/g,
    )) {
      found += 1;
      const page = pages.find((one) => one.name === name);
      assert.ok(page, `${file}: ${name}`);
      if (at) assert.ok(page.html.includes(`id="help-${at}"`), `${file}: ${name}#${at}`);
    }
  }
  assert.ok(found > 0);
});
