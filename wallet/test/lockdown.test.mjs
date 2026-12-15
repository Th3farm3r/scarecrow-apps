// What the interface may load and ask for. A change here should be a decision.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const native = new URL("../src-tauri/", import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, native), "utf8"));

test("the content policy allows the app's own files and its native side only", () => {
  const policy = Object.fromEntries(
    json("tauri.conf.json")
      .app.security.csp.split("; ")
      .map((directive) => {
        const [name, ...sources] = directive.split(" ");
        return [name, sources.join(" ")];
      }),
  );
  assert.deepEqual(policy, {
    "default-src": "'none'",
    "script-src": "'self'",
    "style-src": "'self'",
    "font-src": "'self'",
    "img-src": "'self'",
    "connect-src": "ipc: http://ipc.localhost",
    "base-uri": "'none'",
    "form-action": "'none'",
    "frame-ancestors": "'none'",
  });
});

test("the interface has no permission it does not need yet", () => {
  assert.deepEqual(readdirSync(new URL("capabilities/", native)), ["default.json"]);
  assert.deepEqual(json("capabilities/default.json").permissions, []);
});
