// The site in a real browser: wide and narrow, dark and light, with scripts
// and without. A page may not ask anybody but the Barn for anything.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { fill, startBarn } from "./barn.mjs";

let barn;
let browser;
let pages;

before(async () => {
  barn = await startBarn("transfers");
  await fill(barn);
  browser = await chromium.launch();
  const { latest_blocks, latest_shares } = await barn.json("/api/status");
  const { height } = latest_blocks.find((block) => block.transactions > 0);
  const { transactions } = await barn.json(`/api/block/${height}`);
  pages = [
    "/",
    "/blocks",
    `/block/${height}`,
    `/share/${latest_shares.find((share) => share.uncles > 0).id}`,
    `/transaction/${transactions[0].id}`,
    `/address/${transactions[0].sender}`,
    "/field",
    "/treasury",
    "/search?q=nothing",
  ];
});
after(async () => {
  await browser?.close();
  await barn?.stop();
});

/** A visitor. What goes wrong in the browser is kept in `wrong`. */
let visitors = 0;
async function visit(options = {}) {
  // Each visitor its own address, as nginx tells it, and so its own limit.
  visitors += 1;
  const visitor = await browser.newContext({
    ...options,
    extraHTTPHeaders: {
      "x-real-ip": `198.51.100.${visitors}`,
      ...options.extraHTTPHeaders,
    },
  });
  const page = await visitor.newPage();
  const wrong = [];
  page.on("console", (message) => {
    if (message.type() === "error") wrong.push(message.text());
  });
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("request", (request) => {
    const { protocol, origin } = new URL(request.url());
    if (protocol !== "data:" && origin !== barn.base) wrong.push(`asked ${origin}`);
  });
  return { visitor, page, wrong, close: () => visitor.close() };
}

for (const [name, options] of Object.entries({
  "a wide window": { viewport: { width: 1280, height: 900 } },
  "a phone": { viewport: { width: 360, height: 740 }, hasTouch: true },
  "a phone without scripts": {
    viewport: { width: 360, height: 740 },
    javaScriptEnabled: false,
  },
})) {
  test(`every page fits ${name}, without an error`, async () => {
    const { page, wrong, close } = await visit(options);
    for (const path of pages) {
      const response = await page.goto(barn.base + path);
      assert.equal(response.status(), 200, path);
      assert.ok(await page.locator("h1").isVisible());
      // Without scripts the page cannot be asked, so a wheel turn is tried.
      await page.mouse.wheel(500, 0);
      const { x } = await page.locator("header.top").boundingBox();
      assert.equal(x, 0, `${path} is wider than its window`);
      const { width } = await page.locator("html").boundingBox();
      assert.ok(width <= options.viewport.width, path);
      if (options.javaScriptEnabled !== false) {
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        assert.ok(over <= 0, `${path} is ${over} px too wide`);
      }
    }
    assert.deepEqual(wrong, []);
    await close();
  });
}

test("the home page follows the chain by itself", async () => {
  const { page, wrong, close } = await visit();
  await page.goto(barn.base);
  await page.locator(".live").waitFor();
  await barn.tell("blocks 1 1");
  const { height } = await barn.json("/api/status");
  await page
    .locator(".height", { hasText: height.toLocaleString("en-US") })
    .waitFor({ timeout: 10_000 });
  assert.deepEqual(wrong, []);
  await close();
});

test("a page fetches no other page before it is clicked", async () => {
  // Fetched ahead, each link would count against the visitor's limit, which
  // pages share with the API.
  const { page, close } = await visit();
  const asked = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    const kind = request.resourceType();
    if (
      (kind === "document" || kind === "fetch") &&
      !/^\/(api|_next)\//.test(url.pathname)
    ) {
      asked.push(url.pathname + url.search);
    }
  });
  await page.goto(`${barn.base}/blocks`);
  await page.locator("a[href^='/block/']").first().hover();
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.deepEqual(asked, ["/blocks"]);
  await page.getByRole("link", { name: "The field" }).first().click();
  await page.waitForURL("**/field");
  assert.equal(asked.length, 2, asked.join(" "));
  await close();
});

test("dark is the default, and the other choice is kept", async () => {
  const { page, close } = await visit({ colorScheme: "light" });
  const ground = () =>
    page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.goto(barn.base);
  const dark = await ground();
  await page.getByRole("button", { name: "Light theme" }).click();
  const light = await ground();
  assert.notEqual(light, dark);
  await page.goto(`${barn.base}/blocks`);
  assert.equal(await ground(), light);
  await page.getByRole("button", { name: "Dark theme" }).click();
  assert.equal(await ground(), dark);
  await close();
});

test("a short ID shows whole, inside the window, and is copied whole", async () => {
  const { visitor, page, close } = await visit({ viewport: { width: 700, height: 700 } });
  await visitor.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(barn.base + pages[2]);
  for (const id of await page.locator(".id").all()) {
    await id.scrollIntoViewIfNeeded();
    const whole = id.locator(".id-full");
    // It shows on hover; until it is drawn it has no box. A new block may
    // draw the page again in between, and the hover goes with the old row:
    // then it hovers again, after a moment, as blocks may come in bursts.
    let box = null;
    for (let tries = 0; !box && tries < 20; tries += 1) {
      if (tries > 0) await page.waitForTimeout(250);
      await id.hover();
      await whole.waitFor({ state: "visible" });
      box = await whole.boundingBox();
    }
    assert.ok(box, "the whole ID never stayed drawn long enough to be measured");
    assert.ok(box.x >= 0 && box.x + box.width <= 700, JSON.stringify(box));
    assert.ok(box.y >= 0 && box.y + box.height <= 700, JSON.stringify(box));
    await id.getByRole("button").click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(copied, await whole.textContent());
    assert.ok(copied.length > 50);
  }
  await close();
});

test("search works from the box, by keyboard, without scripts", async () => {
  const { page, close } = await visit({ javaScriptEnabled: false });
  await page.goto(barn.base);
  await page.getByRole("searchbox").fill("1,000");
  await page.keyboard.press("Enter");
  await page.waitForURL(`${barn.base}/block/1000`);
  await close();
});
