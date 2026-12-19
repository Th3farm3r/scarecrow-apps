// What the field costs the processor, measured, not a test of behaviour. Run
// it by hand, alone on the machine:
//
//   node --test e2e/field-cost.test.mjs
//
// It prints the share of one core that the window's processes take over a
// minute: on Home, on the field, on the field filling a large window, and
// with the window hidden. The rule is at most 10% of one core for the field,
// and nothing while hidden. REAL_PACE=1 feeds it a share every 10 seconds.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { startNetwork } from "../../barn/web/test/barn.mjs";
import { Place, Wallet } from "./driver.mjs";

const MEASURE = Number(process.env.MEASURE_SECONDS ?? 60);
/** With REAL_PACE=1, a share comes every 10 seconds while it measures, and a
 * block whenever their work reaches one: what a field shows on the network. */
const REAL_PACE = process.env.REAL_PACE === "1";
const TICKS = 100;

let net;
let place;
let wallet;

before(async () => {
  net = await startNetwork("transfers");
  await net.tell("later 864000");
  place = new Place();
  wallet = await Wallet.start(place, "cost", net.peer);
  await wallet.choose("Make a new wallet");
  await wallet.sees("These 24 words are your wallet.");
  const shown = await wallet.all(".word");
  await wallet.choose("I wrote them down");
  await wallet.sees("Type three of your words.");
  const asked = (await wallet.all("label")).map((label) => Number(label.slice(5)));
  for (const at of asked) await wallet.fill(`Word ${at}`, shown[at - 1]);
  await wallet.choose("Check");
  await wallet.sees("Choose a passphrase.");
  await wallet.fill("Passphrase", "the crows sit still");
  await wallet.fill("The same again", "the crows sit still");
  await wallet.press("Enter");
  await wallet.sees("Recent activity");
});

after(async () => {
  await wallet?.stop().catch(() => null);
  await net?.stop();
  place?.remove();
});

/** The processor time of a process and its children, in ticks. */
function ticksOf(root) {
  const parents = new Map();
  const times = new Map();
  for (const name of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      parents.set(Number(name), Number(fields[1]));
      times.set(Number(name), Number(fields[11]) + Number(fields[12]));
    } catch {}
  }
  const under = (id) => {
    for (let at = id; at > 1; at = parents.get(at) ?? 0) if (at === root) return true;
    return false;
  };
  const comm = (id) => {
    try {
      return readFileSync(`/proc/${id}/comm`, "utf8").trim();
    } catch {
      return "";
    }
  };
  let web = 0;
  let window = 0;
  for (const [id, ticks] of times) {
    if (!under(id)) continue;
    if (comm(id).startsWith("WebKit")) web += ticks;
    // The wallet's own process draws the window; its node is left out.
    else if (id === root) window += ticks;
  }
  return { web, window };
}

/** Each thread of the web processes under `root`, with its ticks. */
function threadsOf(root) {
  const found = new Map();
  for (const name of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      if (!readFileSync(`/proc/${name}/comm`, "utf8").startsWith("WebKitWeb")) continue;
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      if (parent !== root) continue;
      for (const task of readdirSync(`/proc/${name}/task`)) {
        const line = readFileSync(`/proc/${name}/task/${task}/stat`, "utf8");
        const comm = line.slice(line.indexOf("(") + 1, line.lastIndexOf(")"));
        const fields = line.slice(line.lastIndexOf(")") + 2).split(" ");
        found.set(`${task} ${comm}`, Number(fields[11]) + Number(fields[12]));
      }
    } catch {}
  }
  return found;
}

async function measure(what) {
  const [root] = wallet.processes();
  await new Promise((done) => setTimeout(done, 10_000));
  const cost = () =>
    wallet.run("return globalThis.fieldCost ?? { frames: 0, ms: 0, backs: 0 }");
  const drawn = await cost();
  const before = ticksOf(root);
  const threads = threadsOf(root);
  const shares = REAL_PACE ? setInterval(() => net.tell("mine all 1"), 10_000) : null;
  await new Promise((done) => setTimeout(done, MEASURE * 1000));
  clearInterval(shares);
  const after = ticksOf(root);
  const busiest = [...threadsOf(root)]
    .map(([name, ticks]) => [
      name.replace(/^\d+ /, ""),
      ticks - (threads.get(name) ?? ticks),
    ])
    .reduce(
      (sums, [name, ticks]) => sums.set(name, (sums.get(name) ?? 0) + ticks),
      new Map(),
    );
  const top = [...busiest].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (top[0]?.[1] > 0) {
    console.log(
      `  busiest: ${top.map(([name, ticks]) => `${name} ${((ticks / TICKS / MEASURE) * 100).toFixed(0)}%`).join(", ")}`,
    );
  }
  const now = await cost();
  const frames = now.frames - drawn.frames;
  console.log(
    `  ${now.still ? "standing still" : `moving, a quiet picture every ${Math.round(now.spacing)} ms`}; a picture last cost ${(now.each * 1000).toFixed(1)} ms in all`,
  );
  if (frames > 0) {
    console.log(
      `  ${(frames / MEASURE).toFixed(1)} pictures a second, ${((now.ms - drawn.ms) / frames).toFixed(1)} ms each, the far half ${now.backs - drawn.backs} times`,
    );
  }
  const share = (ticks) => (ticks / TICKS / MEASURE) * 100;
  const web = share(after.web - before.web);
  const window = share(after.window - before.window);
  console.log(
    `${what}: web content ${web.toFixed(1)}%, window and engine ${window.toFixed(1)}%, together ${(web + window).toFixed(1)}% of one core`,
  );
  return { web, window };
}

test("what the field costs", async () => {
  console.log(
    "WebGL:",
    await wallet.run(`
      const gl = document.createElement("canvas").getContext("webgl");
      if (!gl) return "none";
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return [gl.getParameter(gl.RENDERER), info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)].join(" / ");
    `),
  );
  await wallet.request("POST", "/window/rect", { width: 1280, height: 900 });
  const home = await measure("Home");
  await wallet.open("Field");
  await wallet.sees("Live");
  await wallet.sees(/[1-9] miners?/);
  const field = await measure("The field, 1280×900");
  await wallet.request("POST", "/window/rect", { width: 1920, height: 1080 });
  await wallet.choose("Fill the window");
  await wallet.sees("Back to the wallet");
  const large = await measure("The field filling 1920×1080");
  await wallet.shoot("field-large");
  await wallet.choose("Back to the wallet");
  wallet.hideWindow();
  const hidden = await measure("The field, the window hidden");
  wallet.showWindow();
  console.log(
    `the field above Home: ${(field.web + field.window - home.web - home.window).toFixed(1)}% at 1280×900, ${(large.web + large.window - home.web - home.window).toFixed(1)}% at 1920×1080`,
  );
  assert.ok(hidden.web < 1, "nothing is drawn while hidden");
});
