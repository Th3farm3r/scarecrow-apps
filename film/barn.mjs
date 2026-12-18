// "A look around the Barn: home, a block and who it paid, the field", for the
// page "Read the Barn". It films the real Barn in film.sh's container, on a
// chain made by chain.sh, while the second node mines with real RandomX.
import { Chrome } from "./chrome.mjs";
import { Film } from "./film.mjs";

const [out = "."] = process.argv.slice(2);
const step = (words) => console.log(new Date().toISOString().slice(11, 19), words);
const BARN = "http://127.0.0.1:28300/";

/** The element of a panel by its heading, in the page. */
const panel = (title) =>
  `return [...document.querySelectorAll("section.panel")].find((each) => each.querySelector("h2")?.innerText.trim() === ${JSON.stringify(title)});`;
const heading = (title) =>
  `return [...document.querySelectorAll("section.panel h2")].find((each) => each.innerText.trim() === ${JSON.stringify(title)});`;
/** The id of the newest share in the strip. */
const newest = `return document.querySelector("ol.strip li:last-child a")?.getAttribute("href") ?? "";`;

const page = await Chrome.open(process.env.CHROME, BARN);
try {
  await page.sees("Latest blocks");
  // The indexer has read the chain.
  await page.until(`document.querySelectorAll('ol.strip li').length >= 8`, 300);
  step("filming");
  const film = new Film(page, `${out}/read-the-barn-raw.mkv`);
  await film.start();
  await page.fills();

  film.say(
    "The Barn shows every block, share, transfer and payout. Anyone can read it, without an account.",
  );
  await film.pause(5);
  await film.readOn(heading("New shares"));
  const xFrom = film.shown;
  film.say("It follows the chain by itself. Leave a page open and watch.");
  await film.pause(2);
  const before = await page.run(newest);
  const waited = await film.cut(() =>
    page.until(`(function () { ${newest} })() !== ${JSON.stringify(before)}`, 900),
  );
  film.say(
    `A new share arrived in the strip. A share that is also a block is yellow. On this small private network it took about ${Math.round(waited) <= 1 ? "a second" : `${Math.round(waited)} seconds`}, and the wait is cut.`,
  );
  await film.pause(5);
  const xTo = film.shown;

  film.say("Latest blocks lists the newest blocks, and who found them.");
  // Over plain numbers, where no link shows its whole ID while the page moves.
  await film.rest(1700, 900);
  await film.readOn(heading("Latest blocks"));
  await film.pause(3);
  film.say("Open a block by its height.");
  await film.pressFound(`${panel("Latest blocks").replace("return ", "const table = ")}
    return table?.querySelector('a[href^="/block/"]');`);
  await page.sees("What it paid");
  await film.pause(3);
  film.say("Confirmations counts the block itself and every block after it.");
  await film.pause(4);
  film.say(
    "What it paid: the new straw, the treasury's part, and every miner in the payout window with what they got. The finder is one of many.",
  );
  await film.readOn(heading("What it paid"));
  await film.pause(7);
  film.say("The payouts are locked, and the page names the block at which they unlock.");
  await film.pause(4);

  film.say("The field shows how mining is spread.");
  await film.press("The field");
  await page.sees("The payout window");
  await film.pause(3);
  film.say(
    "One person can mine with many addresses. So the largest address shows the least that one miner may hold, not the most.",
  );
  await film.readOn(heading("The payout window"));
  await film.pause(6);
  const says = (text) =>
    page.run(`return document.body.innerText.includes(${JSON.stringify(text)});`);
  if (await says("Not measured yet.")) {
    film.say(
      "Until the payout window is full, about 6 hours after the network starts, no miner's part can be measured.",
    );
    await film.readOn(heading("Hashrate warnings"));
    await film.pause(6);
  } else if (!(await says("No warning stands."))) {
    film.say("On a young network with few miners, warnings are normal.");
    await film.readOn(heading("Hashrate warnings"));
    await film.pause(5);
  }
  await film.end(`${out}/read-the-barn`);
  // For X: the home page, and a share arriving.
  await film.excerpt(`${out}/read-the-barn`, `${out}/read-the-barn-x`, 0, xTo);
  step(`the cut for X: 0 to ${xTo.toFixed(1)} s, the strip from ${xFrom.toFixed(1)} s`);
} finally {
  await page.close();
}
