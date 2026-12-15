import assert from "node:assert/strict";
import { test } from "node:test";
import { thirdParties } from "./third-parties.mjs";

test("a URL to a third party is found, however it is written", () => {
  for (const [text, url] of [
    ['<script src="https://cdn.example.com/a.js">', "https://cdn.example.com/a.js"],
    ["<img src=//img.example.com/b.png>", "//img.example.com/b.png"],
    ["@import url(https://fonts.example.com/css);", "https://fonts.example.com/css"],
    ['new WebSocket("wss://live.example.com/x")', "wss://live.example.com/x"],
    // A known name does not excuse loading from it.
    ['<img src="http://www.w3.org/2000/svg">', "http://www.w3.org/2000/svg"],
  ]) {
    assert.deepEqual(thirdParties(text), [url], text);
  }
});

test("names that are never requested, and this computer, are not", () => {
  for (const text of [
    'createElementNS("http://www.w3.org/2000/svg","path")',
    '"https://react.dev/errors/"+code',
    'fetch("http://127.0.0.1:28281")',
    'fetch("http://ipc.localhost/x")',
    "// a comment, and a/b//c",
    'src="/_next/static/a.js"',
  ]) {
    assert.deepEqual(thirdParties(text), [], text);
  }
});
