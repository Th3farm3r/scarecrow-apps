// Runs the built site as it will be deployed, and reads it without JavaScript.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { after, before, test } from "node:test";

let server;
let base;

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const path = new URL("../.next/standalone/barn/web/server.js", import.meta.url);
  server = spawn(process.execPath, [path.pathname], {
    env: { HOSTNAME: "127.0.0.1", PORT: String(port), NODE_ENV: "production" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let tries = 0; tries < 100; tries += 1) {
    try {
      await fetch(base);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("the server did not start: run `pnpm build` first");
});

after(() => server?.kill());

test("the page is whole without JavaScript, and says which network it is", async () => {
  const response = await fetch(base);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<h1[^>]*>The Barn<\/h1>/);
  assert.match(html, /Test network/);
});

test("the server sets no cookie and does not name its software", async () => {
  const response = await fetch(base);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("x-powered-by"), null);
});
