// "Restore a wallet from its words, and the history returns", for the page
// "Make a wallet". It films the real wallet in film.sh's container, on a chain
// made by chain.sh, while the second node mines with real RandomX.
//
// Off camera, a throwaway wallet mines until a block pays it, and stops. On
// camera, a second wallet is restored from its words. The words are never
// drawn, and a panel lies where they are typed.
import { Place, Wallet } from "../wallet/e2e/driver.mjs";
import { Film } from "./film.mjs";
import { field, hideWords, make, PASSPHRASE } from "./wallets.mjs";

const [out = "."] = process.argv.slice(2);
process.env.GDK_SCALE = "2";
const step = (words) => console.log(new Date().toISOString().slice(11, 19), words);
const THREADS = 2;
const place = new Place();

const first = await Wallet.start(place, "first", "");
let words;
try {
  words = await make(first);
  await first.sees("Node synced", 300);
  await first.open("Mining");
  for (;;) {
    const now = Number((await first.text()).match(/Threads: (\d+) of/)?.[1]);
    if (!now || now === THREADS) break;
    await first.tabTo(/^Threads/);
    await first.press(now > THREADS ? "ArrowLeft" : "ArrowRight");
  }
  await first.choose("Start mining");
  step("the first wallet mines");
  await first.sees(/Paid today, locked 7 days\s+0?\.?[0-9]*[1-9]/, 3600);
  step("a block paid it");
  await first.choose("Stop mining");
  await first.sees("Start mining");
} finally {
  await first.stop();
}

const wallet = await Wallet.start(place, "restored", "");
try {
  await wallet.sees("A wallet, a node and a miner in one.");
  await hideWords(wallet);
  step("filming");
  const film = new Film(wallet, `${out}/restore-raw.mkv`);
  await film.start();
  film.say(
    "On a new computer, or after losing the wallet file, the 24 words bring the wallet back.",
  );
  await film.pause(4);
  await film.press("Restore one from 24 words");
  await wallet.sees("Type your 24 words.");
  await film.cover(field("Recovery phrase"));
  // The page scrolls once, at once, until every field and button is in view,
  // so that no key that moves the focus scrolls it again. Before it does, a
  // panel covers the field both where it is and where it goes; it shrinks to
  // the new place once the page has painted it.
  const by = await wallet.run(
    `const buttons = document.querySelector("form .buttons").getBoundingClientRect();
     return Math.max(0, Math.ceil(buttons.bottom + 16 - innerHeight));`,
  );
  if (by > 0) {
    await film.cover(
      `const one = (function () { ${field("Recovery phrase")} })().getBoundingClientRect();
       return { getBoundingClientRect: () => ({ left: one.left, right: one.right,
         top: one.top - arguments[0], bottom: one.bottom }) };`,
      by,
    );
    await wallet.run(`window.scrollBy({ top: arguments[0], behavior: "instant" });`, by);
    await film.cover(field("Recovery phrase"));
  }
  const still = await wallet.run(
    `const all = [...document.querySelectorAll("form input, form textarea, form button")];
     return all.every((one) => { const r = one.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });`,
  );
  if (!still)
    throw new Error("a field is out of view, and the focus would scroll the page");
  film.say("Type them in order, with spaces between them.");
  await film.pause(1);
  for (const word of words) {
    await wallet.type(`${word} `);
    await film.pause(0.12);
  }
  words.length = 0;
  await film.follow();
  await wallet.sees("24 of 24 words");
  await film.pause(2);
  film.say("Choose a new passphrase. It locks the wallet file on this computer.");
  await wallet.tabTo("New passphrase for this computer");
  await film.follow();
  for (const [index] of [0, 1].entries()) {
    if (index > 0) await wallet.press("Tab");
    for (const letter of PASSPHRASE) {
      await wallet.type(letter);
      await film.pause(0.04);
    }
    await film.pause(0.4);
  }
  await film.press("Restore my wallet");
  await wallet.sees("Recent activity", 300);
  await film.uncover();
  film.say("The wallet finds its addresses, and what happened on them, by itself.");
  await film.pause(2);
  await film.press("Activity");
  await wallet.sees("Activity");
  if ((await wallet.text()).includes("Mining payouts")) {
    film.say("The history returns, here a block's mining payout.");
  } else {
    await film.cut(() => wallet.sees("Mining payouts", 600));
    film.say(
      "The history returns, here a block's mining payout. The wait for it is cut.",
    );
  }
  await film.pause(6);
  await film.end(`${out}/restore`);
} finally {
  await wallet.stop();
}
