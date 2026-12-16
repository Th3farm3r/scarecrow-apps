// The nginx site of barn/deploy, run by a real nginx on this machine: whose
// address the Barn counts, whom nginx lets in, and what it logs.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { until } from "./barn.mjs";

const site = readFileSync(
  new URL("../../deploy/nginx-barn.conf", import.meta.url),
  "utf8",
);
// Not on everybody's path. CI has it, and must not pass without it.
const NGINX = ["/usr/sbin/nginx", "/usr/bin/nginx"].find(existsSync);
const skip = NGINX || process.env.CI ? false : "nginx is not installed";

const folder = mkdtempSync(join(tmpdir(), "barn-nginx-"));
const running = [];
/** What reached the Barn: the headers of each request. */
const reached = [];
let port;

/** The site as it is, but on a port of this machine, and with `ranges` for Cloudflare's. */
function start(name, ranges, listen, barn) {
  const own = join(folder, name);
  mkdirSync(join(own, "cloudflare"), { recursive: true });
  writeFileSync(join(own, "cloudflare/from.conf"), `${ranges} 1;\n`);
  writeFileSync(join(own, "cloudflare/real-ip.conf"), `set_real_ip_from ${ranges};\n`);
  const changes = [
    ["51.222.73.158:443", `127.0.0.1:${listen}`],
    ["/etc/ssl/cloudflare/donotbuystraw.com.pem", join(folder, "cert.pem")],
    ["/etc/ssl/cloudflare/donotbuystraw.com.key", join(folder, "key.pem")],
    ["/etc/nginx/cloudflare", join(own, "cloudflare")],
    ["/var/log/nginx", own],
    ["127.0.0.1:28300", `127.0.0.1:${barn}`],
  ];
  let text = site;
  for (const [from, to] of changes) {
    assert.ok(text.includes(from), from);
    text = text.replaceAll(from, to);
  }
  const temporary = ["client_body", "proxy", "fastcgi", "uwsgi", "scgi"]
    .map((kind) => `${kind}_temp_path ${own}/${kind};`)
    .join(" ");
  writeFileSync(
    join(own, "nginx.conf"),
    // As on a server: nginx logs every request unless a site says otherwise.
    `daemon off; pid ${own}/pid; error_log ${own}/error.log; events {}
     http { access_log ${own}/access.log; ${temporary} ${text} }`,
  );
  running.push(
    spawn(NGINX, ["-p", own, "-c", join(own, "nginx.conf")], { stdio: "inherit" }),
  );
  return own;
}

function ask(listen, headers) {
  return new Promise((resolve, reject) => {
    const options = {
      host: "127.0.0.1",
      port: listen,
      servername: "barn.donotbuystraw.com",
      headers: { host: "barn.donotbuystraw.com", ...headers },
      rejectUnauthorized: false,
      agent: false,
    };
    request(options, (answer) => {
      answer.resume();
      answer.on("end", () => resolve(answer.statusCode));
    })
      .on("error", reject)
      .end();
  });
}

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const barn = createServer((asked, answer) => {
  reached.push(asked.headers);
  answer.end("the Barn");
});

before(async () => {
  if (skip) return;
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
    ]
      .concat(["-keyout", join(folder, "key.pem"), "-out", join(folder, "cert.pem")])
      .concat(["-days", "2", "-subj", "/CN=barn.donotbuystraw.com"]),
    { stdio: "ignore" },
  );
  barn.listen(0, "127.0.0.1");
  await new Promise((resolve) => barn.once("listening", resolve));
  port = { cloudflare: await freePort(), stranger: await freePort() };
  start("cloudflare", "127.0.0.0/8", port.cloudflare, barn.address().port);
  start("stranger", "203.0.113.0/24", port.stranger, barn.address().port);
  for (const name of ["cloudflare", "stranger"]) {
    await until(`nginx runs (${name})`, () => existsSync(join(folder, name, "pid")));
  }
});

after(() => {
  for (const nginx of running) nginx.kill();
  barn.close();
  rmSync(folder, { recursive: true });
});

test("the Barn counts by the visitor's address, not by Cloudflare's", {
  skip,
}, async () => {
  for (const visitor of ["198.51.100.7", "198.51.100.8", "2001:db8::7"]) {
    reached.length = 0;
    const status = await ask(port.cloudflare, { "cf-connecting-ip": visitor });
    assert.equal(status, 200);
    assert.equal(reached[0]["x-real-ip"], visitor);
    assert.equal(reached[0]["cf-connecting-ip"], undefined);
  }
});

test("nobody can pass for another visitor", { skip }, async () => {
  reached.length = 0;
  await ask(port.cloudflare, {
    "cf-connecting-ip": "198.51.100.7",
    "x-real-ip": "198.51.100.99",
    "x-forwarded-for": "198.51.100.99",
  });
  assert.equal(reached[0]["x-real-ip"], "198.51.100.7");
  assert.ok(!JSON.stringify(reached).includes("198.51.100.99"));
});

test("whoever does not come through Cloudflare gets no answer", { skip }, async () => {
  reached.length = 0;
  await assert.rejects(ask(port.stranger, { "cf-connecting-ip": "198.51.100.7" }));
  assert.deepEqual(reached, []);
});

test("one visitor's limit is not another's", { skip }, async () => {
  const many = (visitor, times) =>
    Promise.all(
      Array.from({ length: times }, () =>
        ask(port.cloudflare, { "cf-connecting-ip": visitor }),
      ),
    );
  assert.ok((await many("198.51.100.20", 160)).includes(429));
  assert.equal(await ask(port.cloudflare, { "cf-connecting-ip": "198.51.100.21" }), 200);
});

test("nginx writes down no visitor", { skip }, async () => {
  await ask(port.cloudflare, { "cf-connecting-ip": "198.51.100.30" });
  const own = join(folder, "cloudflare");
  const log = join(own, "access.log");
  assert.ok(!existsSync(log) || readFileSync(log, "utf8") === "");
  assert.ok(
    !readdirSync(own).some(
      (name) => name.endsWith("access.log") && name !== "access.log",
    ),
  );
});
