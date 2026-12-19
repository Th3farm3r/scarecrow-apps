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

test("the interface may call the wallet's own commands and hear of changes, no more", () => {
  const commands = [
    ...readFileSync(new URL("build.rs", native), "utf8").matchAll(/^ {4}"(\w+)",$/gm),
  ];
  assert.ok(commands.length > 20);
  const allowed = commands.map(([, name]) => `allow-${name.replaceAll("_", "-")}`);
  assert.deepEqual(readdirSync(new URL("capabilities/", native)), ["default.json"]);
  const { permissions, windows, remote } = json("capabilities/default.json");
  assert.deepEqual(
    permissions.toSorted(),
    [...allowed, "core:event:allow-listen", "core:event:allow-unlisten"].toSorted(),
  );
  assert.deepEqual(windows, ["main"]);
  assert.equal(remote, undefined);
});

test("no plugin reaches files, programs or the network", () => {
  // The bundled node is started by the native side, not through a plugin that
  // the interface could use. The one plugin shows notifications on Windows,
  // called by the native side only: the window has no permission for it.
  const manifest = readFileSync(new URL("Cargo.toml", native), "utf8");
  const plugins = [...manifest.matchAll(/^(tauri-plugin[\w-]*)\s*=/gm)].map(
    ([, name]) => name,
  );
  assert.deepEqual(plugins, ["tauri-plugin-notification"]);
});
