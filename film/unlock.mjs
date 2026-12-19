// "Locked straw unlocks", for the page "The 7-day reward lock". It films the
// real wallet on the stand-in network, which can make the 7 days of blocks
// in minutes: the films' "private network that runs faster than the real
// one".
import { startNetwork } from "../barn/web/test/barn.mjs";
import { Place, Wallet } from "../wallet/e2e/driver.mjs";
import { Film } from "./film.mjs";
import { make } from "./wallets.mjs";

const [out = "."] = process.argv.slice(2);
process.env.GDK_SCALE = "2";
const step = (words) => console.log(new Date().toISOString().slice(11, 19), words);
const number = (text) => Number(text.replace(/,/g, ""));
const net = await startNetwork("transfers");
await net.tell("later 864000");
const place = new Place();
const wallet = await Wallet.start(place, "film", net.peer);
try {
  await make(wallet);
  await wallet.open("Mining");
  await wallet.choose("Start mining");
  await wallet.sees(/Paid today, locked 7 days\s+0?\.?[0-9]*[1-9]/, 600);
  await wallet.choose("Stop mining");
  await wallet.sees("Start mining");
  await wallet.open("Home");
  const text = await wallet.sees("can be spent from height", 120);
  const from = number(text.match(/can be spent from height ([\d,]+)/)[1]);
  const now = number(text.match(/Height ([\d,]+)/)[1]);
  step(`locked until ${from}, at ${now}`);
  await net.tell(`blocks 1 ${from - now - 4}`);
  // The other miners of the stand-in may add a block or two of their own.
  const height = () =>
    wallet.run(
      `return Number(document.body.innerText.match(/Height ([\\d,]+)/)?.[1].replace(/,/g, "") ?? 0);`,
    );
  for (let waited = 0; (await height()) < from - 4; waited++) {
    if (waited > 600) throw new Error(`the stand-in stopped at ${await height()}`);
    await new Promise((done) => setTimeout(done, 1000));
  }
  step("a few blocks before");

  const film = new Film(wallet, `${out}/unlock-raw.mkv`);
  await film.start();
  film.say(
    "Filmed on a private network that runs faster than the real one. The times on the screen are the real network's.",
  );
  await film.pause(5);
  film.say(
    "Mining payouts can be spent 7 to 8 days after they are earned. Straw sent to you by someone else can be spent at once.",
  );
  await film.pause(6);
  film.say("Home shows what is locked, and the height from which it can be spent.");
  await film.pause(5);
  const xFrom = film.shown;
  film.say("The blocks before it.");
  const spendable = () =>
    wallet.run(
      `return /Spendable\\s+Test network\\s+0\\s/.test(document.body.innerText) === false;`,
    );
  for (let block = 0; block < 6 && !(await spendable()); block++) {
    await net.tell("blocks 1 1");
    await film.pause(2.5);
  }
  if (!(await spendable())) throw new Error("nothing unlocked");
  film.say("At that height it unlocks, all at once, and is yours to spend.");
  await film.pause(6);
  const xTo = film.shown;
  await film.end(`${out}/unlock`);
  await film.excerpt(`${out}/unlock`, `${out}/unlock-x`, xFrom, xTo);
  step(`the cut for X: ${xFrom.toFixed(1)} to ${xTo.toFixed(1)} s`);
} finally {
  await wallet.stop();
  await net.stop();
}
