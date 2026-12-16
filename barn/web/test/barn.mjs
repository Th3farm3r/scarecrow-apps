// Starts everything on this machine as it will run: a network of real nodes,
// the indexer that follows one, and the built site.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = (path) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const programs = root(`${process.env.CARGO_TARGET_DIR ?? "target"}/debug`);

export async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

export async function until(what, done, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await done();
    if (found) return found;
    if (Date.now() > end) throw new Error(`timed out waiting: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await once(child, "exit");
}

/** A network that does what it is told. The kinds are in `testing/local-network`. */
export async function startNetwork(kind) {
  const child = spawn(join(programs, "local-network"), [kind], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    const { value, done } = await lines.next();
    if (done) throw new Error("the local network ended");
    return value;
  };
  const node = `http://${(await next()).replace("node ", "")}`;
  const peer = (await next()).replace("peer ", "");
  return {
    node,
    peer,
    async tell(command) {
      child.stdin.write(`${command}\n`);
      const answer = await next();
      if (answer !== "done") throw new Error(answer);
    },
    async ask(method, ...params) {
      const response = await fetch(node, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const { result, error } = await response.json();
      if (error) throw new Error(error.message);
      return result;
    },
    async stop() {
      // It removes its folders when its input ends.
      child.stdin.end();
      if (child.exitCode === null) await once(child, "exit");
    },
  };
}

export async function startSite(database, node) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [root("barn/web/.next/standalone/barn/web/server.js")],
    {
      env: {
        HOSTNAME: "127.0.0.1",
        PORT: String(port),
        NODE_ENV: "production",
        BARN_DATABASE: database,
        BARN_NODE: node,
        BARN_URL: "https://barn.example",
      },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  await until(
    "the site answers",
    () => fetch(`${base}/sitemap.xml`).catch(() => null),
    20,
  );
  let asked = 0;
  /** Asks as a new visitor each time, so that the rate limit stays out of it. */
  const get = (path, options = {}) => {
    asked += 1;
    const who = `198.18.${Math.floor(asked / 250)}.${asked % 250}`;
    return fetch(base + path, {
      redirect: "manual",
      ...options,
      headers: { "x-real-ip": who, ...options.headers },
    });
  };
  return {
    base,
    get,
    async json(path) {
      const response = await get(path);
      if (response.status !== 200) throw new Error(`${path}: ${response.status}`);
      return response.json();
    },
    /** A page as it comes, before any script. */
    async page(path) {
      const response = await get(path);
      return { status: response.status, html: await response.text() };
    },
    stop: () => stop(child),
  };
}

export function startIndexer(database, node, ...options) {
  const child = spawn(
    join(programs, "barn-indexer"),
    ["--node", node.replace("http://", ""), "--database", database, ...options],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  return { stop: () => stop(child) };
}

export function newFolder() {
  const path = mkdtempSync(join(tmpdir(), "barn-"));
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) };
}

/** All of it together, with the indexer at the node's newest share. */
export async function startBarn(kind) {
  const folder = newFolder();
  const database = join(folder.path, "barn.db");
  const network = await startNetwork(kind);
  const indexer = startIndexer(database, network.node);
  const site = await startSite(database, network.node);
  const settle = () =>
    until("the Barn has what the node has", async () => {
      const { best_share } = await network.ask("get_info");
      const response = await site.get("/api/status");
      return (
        response.status === 200 &&
        (await response.json()).latest_shares[0].id === best_share.id
      );
    });
  await settle();
  return {
    ...site,
    database,
    network,
    indexer,
    settle,
    async tell(...commands) {
      for (const command of commands) await network.tell(command);
      await settle();
    },
    async stop() {
      await site.stop();
      await indexer.stop();
      await network.stop();
      folder.remove();
    },
  };
}

/** Reads the event stream into a list. */
export async function listen(site) {
  const events = [];
  const closer = new AbortController();
  const response = await site.get("/api/events", { signal: closer.signal });
  const reading = (async () => {
    let text = "";
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      text += part;
      const whole = text.split("\n\n");
      text = whole.pop();
      for (const event of whole) {
        const match = /^event: (.*)\ndata: (.*)$/.exec(event);
        if (match) events.push({ type: match[1], ...JSON.parse(match[2]) });
      }
    }
  })().catch(() => {});
  return {
    response,
    events,
    async close() {
      closer.abort();
      await reading;
    },
  };
}

/** Adds one of everything the pages show: a transfer, blocks and an uncle. */
export async function fill(barn) {
  await barn.tell("mine all 5", "mine 0 20", "send 0 1 123456789", "blocks 2 2");
  // A share beside a block is no uncle, so this can take a few tries.
  await until("a share includes an uncle", async () => {
    await barn.tell("mine 0 1", "uncle 1", "mine 2 2");
    return (await barn.json("/api/status")).latest_shares.some(
      ({ uncles }) => uncles > 0,
    );
  });
}
