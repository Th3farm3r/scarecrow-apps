// "Switch mining on, and the first share arrives", for the page "Mine". With
// film.sh it films the real wallet and node; alone, the stand-in.
import { startNetwork } from "../barn/web/test/barn.mjs";
import { Place, Wallet } from "../wallet/e2e/driver.mjs";
import { Film } from "./film.mjs";

const [out = "."] = process.argv.slice(2);
process.env.GDK_SCALE = "2";
// In film.sh's container, the wallet finds a real node by itself.
const real = process.env.FILM_REAL !== undefined;
const net = real ? { peer: "", stop() {} } : await startNetwork("transfers");
if (!real) await net.tell("later 864000");
const THREADS = 2;
const step = (words) => console.log(new Date().toISOString().slice(11, 19), words);
const place = new Place();
const wallet = await Wallet.start(place, "film", net.peer);
try {
  // Nothing of this is filmed: it shows the 24 words.
  await wallet.choose("Make a new wallet");
  await wallet.sees("These 24 words are your wallet.");
  const words = await wallet.all(".word");
  await wallet.choose("I wrote them down");
  await wallet.sees("Type three of your words.");
  for (const label of await wallet.all("label")) {
    await wallet.fill(label, words[Number(label.slice(5)) - 1]);
  }
  await wallet.choose("Check");
  await wallet.sees("Choose a passphrase.");
  for (const field of ["Passphrase", "The same again"]) {
    await wallet.fill(field, "the crows sit still");
  }
  await wallet.press("Enter");
  step("the node");
  await wallet.sees("Node synced");
  step("the wallet has read the chain");
  await wallet.sees("Nothing is locked.", 300);
  await wallet.open("Mining");
  for (;;) {
    const now = Number((await wallet.text()).match(/Threads: (\d+) of/)?.[1]);
    if (!now || now === THREADS) break;
    await wallet.tabTo(/^Threads/);
    await wallet.press(now > THREADS ? "ArrowLeft" : "ArrowRight");
  }
  await wallet.open("Home");

  step("filming");
  const film = new Film(wallet, `${out}/mine-raw.mkv`);
  await film.start();
  film.say(
    "Mining is a switch in the wallet. There is no separate miner, and no pool to join.",
  );
  await film.pause(2);
  await film.press("Mining");
  await wallet.sees("Switched off");
  const xFrom = film.shown;
  await film.pause(2);
  film.say("Switch it on.");
  await film.press("Start mining");
  await wallet.sees("Switched on");
  // The part of the next block may show before the share that made it. That
  // moment is left out.
  const ahead = /Part of the next block\s+[1-9]|Part of the next block\s+0\.[0-9]*[1-9]/;
  for (let shown = 0; shown < 3; shown += 0.2) {
    if (ahead.test(await wallet.text())) break;
    await film.pause(0.2);
  }
  const waited = await film.cut(() =>
    wallet.sees(/Shares found since it started\s+[1-9]/, 1800),
  );
  const xTo = film.shown + 2;
  film.say(
    `The first share took about ${Math.max(1, Math.round(waited))} seconds, on a small private network. On the test network it can take longer. The wait is cut.`,
  );
  const shareAt = film.now;
  await film.pause(4);
  film.say("Each share adds to your part of the next block.");
  await film.pause(3);
  await film.cut(() => wallet.sees(/Paid today, locked 7 days\s+0?\.?[0-9]*[1-9]/, 3600));
  // From the first share, which the film showed, to the payout.
  const after = film.now - shareAt;
  const later =
    after < 90 ? `${Math.round(after)} seconds` : `${Math.round(after / 60)} minutes`;
  film.say(
    `The next block came about ${later} after the first share, and paid everyone with shares in the payout window. The wait is cut.`,
  );
  await film.pause(5);
  await film.press("Home");
  await wallet.sees("Spendable");
  film.say(
    "Every payout is locked for 7 to 8 days before you can spend it. A whole day's payouts unlock together.",
  );
  await film.pause(5);
  film.say(
    "Rewards are small in the first 30 days. They rise to the full 10 straw a block at block 21,600.",
  );
  await film.pause(6);
  await film.end(`${out}/mine`);
  // For X: from the Mining page to the first share.
  await film.excerpt(`${out}/mine`, `${out}/mine-x`, xFrom, xTo);
} finally {
  await wallet.stop().catch(() => null);
  await net.stop();
  place.remove();
}
