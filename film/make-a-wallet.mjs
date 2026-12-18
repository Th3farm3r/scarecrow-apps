// "Make a wallet: first start, the 24 words, three of them confirmed, the
// passphrase, Home", for the page "Make a wallet". With film.sh it films the
// real wallet; alone, the stand-in.
//
// The 24 words never reach the recording. Before the first start is filmed,
// the page is told never to draw the list of words or what is typed into a
// field that isn't a passphrase, and that is checked. Where the words would
// be, a solid panel lies above the window, and says so in the finished film.
import { startNetwork } from "../barn/web/test/barn.mjs";
import { Place, Wallet } from "../wallet/e2e/driver.mjs";
import { Film } from "./film.mjs";

const [out = "."] = process.argv.slice(2);
process.env.GDK_SCALE = "2";
const real = process.env.FILM_REAL !== undefined;
const net = real ? { peer: "", stop() {} } : await startNetwork("transfers");
const PASSPHRASE = "the crows sit still";

const HIDE = `
  section.words ol { visibility: hidden !important; }
  .field input:not([type="password"]), .field textarea {
    color: transparent !important;
    caret-color: transparent !important;
  }`;
const list = `return document.querySelector("section.words ol");`;
const fields = `return [...document.querySelectorAll(".field input")];`;

const place = new Place();
const wallet = await Wallet.start(place, "film", net.peer);
try {
  await wallet.sees("A wallet, a node and a miner in one.");
  // The wallet's content policy refuses a <style> element. A sheet made by
  // the page's own script is allowed.
  await wallet.run(
    `const sheet = new CSSStyleSheet();
     sheet.replaceSync(arguments[0]);
     document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];`,
    HIDE,
  );
  const hidden = await wallet.run(
    `const probe = document.createElement("section");
     probe.className = "words";
     probe.innerHTML = '<ol><li>probe</li></ol><div class="field"><input></div>';
     document.body.append(probe);
     const ok = getComputedStyle(probe.querySelector("ol")).visibility === "hidden"
       && getComputedStyle(probe.querySelector("input")).color === "rgba(0, 0, 0, 0)";
     probe.remove();
     return ok;`,
  );
  if (!hidden) throw new Error("the page would draw the words");

  const film = new Film(wallet, `${out}/make-a-wallet-raw.mkv`);
  await film.start();
  film.say("At the first start, make a new wallet, or restore one from 24 words.");
  await film.pause(4);
  await film.press("Make a new wallet");
  await wallet.sees("These 24 words are your wallet.");
  await film.cover(list);
  // The whole list in view, so that the panel's words are.
  await film.readOn(`return document.querySelector("section.words");`);
  film.say(
    "Your wallet is 24 words. Whoever has them can spend your straw, and nobody can give them back if you lose them.",
  );
  await film.pause(6);
  film.say(
    "Write them down, in order, on paper, and keep the paper somewhere safe. No photos, no screenshots, no notes app, no email.",
  );
  await film.pause(7);
  // Read from the page, never shown or written anywhere.
  const words = await wallet.run(
    `return [...document.querySelectorAll("section.words .word")].map((one) => one.textContent);`,
  );
  if (words.length !== 24) throw new Error(`${words.length} words on the page`);
  await film.press("I wrote them down");
  await wallet.sees("Type three of your words.");
  await film.cover(fields);
  film.say("Type three of them, to show that the paper is right.");
  await film.pause(2);
  const asked = await wallet.run(
    `return [...document.querySelectorAll(".field label")].map((one) => one.textContent);`,
  );
  for (const [index, label] of asked.entries()) {
    if (index > 0) await wallet.press("Tab");
    await film.follow();
    await wallet.type(words[Number(label.slice(5)) - 1]);
    await film.pause(0.6);
  }
  words.length = 0;
  await film.press("Check");
  await wallet.sees("Choose a passphrase.");
  await film.uncover();
  film.say(
    "Choose a passphrase. It locks the wallet file on this computer. The words are what restore the wallet anywhere.",
  );
  await film.pause(2);
  for (const [index, field] of ["Passphrase", "The same again"].entries()) {
    if (index > 0) await wallet.press("Tab");
    else await wallet.tabTo(field);
    for (const letter of PASSPHRASE) {
      await wallet.type(letter);
      await film.pause(0.05);
    }
    await film.pause(0.5);
  }
  await film.press("Make my wallet");
  await wallet.sees("Recent activity", 120);
  film.say("The wallet is ready. Home shows what you can spend, and what is locked.");
  await film.pause(5);
  await film.press("Receive");
  await wallet.sees("Your address");
  film.say("A new wallet has one address already. Receive shows it.");
  await film.pause(5);
  await film.end(`${out}/make-a-wallet`);
} finally {
  await wallet.stop();
  await net.stop();
}
