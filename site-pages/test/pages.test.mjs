import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FOOTER, pages } from "../build.mjs";

const site = fileURLToPath(new URL("../../site", import.meta.url));
const read = (path) => readFileSync(join(site, path), "utf8");
const all = pages();

test("site/ holds the pages as they are written now", () => {
  for (const [path, html] of all) assert.equal(read(path), html, path);
  const docs = readdirSync(join(site, "docs")).map((file) => `docs/${file}`);
  assert.deepEqual(
    docs.filter((path) => !all.has(path)),
    [],
  );
});

test("every link inside the site leads somewhere, to its heading too", () => {
  for (const [path, html] of [...all, ["index.html", read("index.html")]]) {
    for (const [, link] of html.matchAll(/href="([/#][^"]*)"/g)) {
      const [target, heading] = link.split("#");
      // What the server looks for, in its order.
      const file = [target, `${target}.html`, `${target}/index.html`].find((name) =>
        statSync(join(site, name), { throwIfNoEntry: false })?.isFile(),
      );
      const whole = target === "" ? html : file && read(file);
      assert.ok(whole, `${path}: ${link}`);
      if (heading) assert.ok(whole.includes(`id="${heading}"`), `${path}: ${link}`);
    }
  }
});

test("every page says what it is for, and not to buy straw", () => {
  for (const [path, html] of all) {
    assert.match(html, /<span class="state">Test network<\/span>/, path);
    assert.match(html, /Do not buy straw\./, path);
    assert.equal(html.match(/<h1/g).length, 1, path);
  }
});

test("the home page has the same links at its foot", () => {
  const links = (html) => html.match(/<ul class="links">.*<\/ul>/)[0];
  assert.equal(links(read("index.html")), links(FOOTER));
});

test("nothing loads from anywhere else", () => {
  for (const [path, html] of all) {
    assert.doesNotMatch(html, /<script|<img|src=|@import|url\(/, path);
    for (const [, sheet] of html.matchAll(/<link[^>]*href="([^"]*)"/g)) {
      assert.equal(sheet, "/fonts/fonts.css", path);
    }
  }
});
