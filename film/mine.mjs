// "Switch mining on, and the first share arrives", for the page "Mine".
import { startNetwork } from "../barn/web/test/barn.mjs";
import { Place, Wallet } from "../wallet/e2e/driver.mjs";
import { Film } from "./film.mjs";

const [out = "."] = process.argv.slice(2);
process.env.GDK_SCALE = "2";
const net = await startNetwork("transfers");
await net.tell("later 864000");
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
  await wallet.sees("Node synced");
  await wallet.sees("Nothing is locked.", 300);

  const film = new Film(wallet, `${out}/mine-raw.mkv`);
  await film.start();
  film.say(
    "Mining is a switch in the wallet. There is no separate miner, and no pool to join.",
  );
  await film.pause(2);
  await film.press("Mining");
  await wallet.sees("Switched off");
  await film.pause(2);
  film.say("Switch it on.");
  await film.press("Start mining");
  await wallet.sees("Switched on");
  await film.pause(3);
  const waited = await film.cut(() =>
    wallet.sees(/Shares found since it started\s+[1-9]/, 1800),
  );
  film.say(
    `The first share took about ${Math.max(1, Math.round(waited))} seconds. The wait is cut.`,
  );
  await film.pause(4);
  await film.end(`${out}/mine`);
} finally {
  await wallet.stop().catch(() => null);
  await net.stop();
  place.remove();
}
