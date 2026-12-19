// "Three miners of different sizes share a block's reward", for the page "How
// the built-in pool pays you". It films the real Barn in film.sh's container,
// on a chain made by chain.sh by three miners of different sizes, while the
// second node mines with real RandomX.
import { Chrome } from "./chrome.mjs";
import { Film } from "./film.mjs";

const [out = "."] = process.argv.slice(2);
const step = (words) => console.log(new Date().toISOString().slice(11, 19), words);
const BARN = "http://127.0.0.1:28300/";

const heading = (title) =>
  `return [...document.querySelectorAll("section.panel h2")].find((each) => each.innerText.trim() === ${JSON.stringify(title)});`;
/** The link to the newest block on Blocks. */
const top = `return document.querySelector('main table a[href^="/block/"]');`;
const topHeight = `return (function () { ${top} })()?.innerText ?? "";`;

const page = await Chrome.open(process.env.CHROME, `${BARN}field`);
try {
  await page.sees("The payout window");
  await page.until(`document.body.innerText.includes("Miners in the window")`, 300);
  // An ID shows its whole self beside it the moment the pointer passes over
  // it, as the pointer crosses a page on its way to rest. The film hides
  // that, and nothing else changes.
  await page.run(
    `const sheet = new CSSStyleSheet();
     sheet.replaceSync(".id-full { display: none !important; }");
     document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];`,
  );
  step("filming");
  const film = new Film(page, `${out}/pool-raw.mkv`);
  await film.start();
  await page.fills();

  film.say(
    "Every block's reward is split among the miners of the last 2,160 shares, in proportion to the work in their shares.",
  );
  await film.rest(1700, 900);
  await film.readOn(heading("The payout window"));
  await film.pause(7);
  film.say("On this small private network, three miners of different sizes.");
  await film.pause(4);

  film.say("Blocks lists the newest blocks, and who found them.");
  await film.press("Blocks");
  await page.until(`(function () { ${top} })() !== null`);
  await film.pause(1.5);
  const xFrom = film.shown;
  await film.pause(1.5);
  const before = await page.run(topHeight);
  const waited = await film.cut(() =>
    page.until(`(function () { ${topHeight} })() !== ${JSON.stringify(before)}`, 1800),
  );
  const wait =
    waited < 90
      ? `${Math.max(1, Math.round(waited))} seconds`
      : `${Math.round(waited / 60)} minutes`;
  film.say(
    `A new block. It took about ${wait} here, and the wait is cut. One miner found it.`,
  );
  await film.pause(4);
  await film.pressFound(top);
  // Away at once, before the block's page opens under the pointer, and over
  // plain numbers, where no link shows its whole address.
  await film.rest(1700, 900);
  await page.sees("What it paid");
  await film.readOn(heading("What it paid"));
  film.say(
    "It pays everyone in the payout window, by their part of the work, not just its finder. Nobody runs the pool, takes a fee or holds the coins in between.",
  );
  await film.pause(9);
  const xTo = film.shown;
  film.say("So a small miner is paid in almost every block, and not once in months.");
  await film.pause(5);
  await film.end(`${out}/pool`);
  // For X: a new block, found by one miner, pays all three.
  await film.excerpt(`${out}/pool`, `${out}/pool-x`, xFrom, xTo);
  step(
    `the cut for X: ${xFrom.toFixed(1)} to ${xTo.toFixed(1)} s, the wait ${Math.round(waited)} s`,
  );
} finally {
  await page.close();
}
