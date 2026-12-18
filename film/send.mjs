// "Send straw: address, amount, fee, review, then into a block", for the page
// "Send straw". It films the real wallet on the stand-in network, whose chain
// is old enough to spend from: the films' "private network that runs faster
// than the real one".
import { startNetwork } from "../barn/web/test/barn.mjs";
import { Place, Wallet } from "../wallet/e2e/driver.mjs";
import { Film } from "./film.mjs";
import { addressOf, field, make, STRAW } from "./wallets.mjs";

const [out = "."] = process.argv.slice(2);
process.env.GDK_SCALE = "2";
const net = await startNetwork("transfers");
await net.tell("later 864000");
const place = new Place();
const friend = await Wallet.start(place, "friend", net.peer);
await make(friend);
const to = await addressOf(friend);
await friend.stop();
const wallet = await Wallet.start(place, "film", net.peer);
try {
  await make(wallet);
  await net.tell(`pay 0 ${await addressOf(wallet)} ${25 * STRAW}`);
  // The pay waits in the pool until a block takes it.
  await net.tell("blocks 1 1");
  await wallet.open("Send");
  await wallet.sees(/25\s+straw/);

  const film = new Film(wallet, `${out}/send-raw.mkv`);
  await film.start();
  film.say("Filmed on a private network that runs faster than the real one.");
  await film.pause(3);
  film.say("Send asks for the address and the amount. A send cannot be undone.");
  await film.pause(3);
  await film.pressFound(field("To"));
  film.say("Paste the address. The wallet checks it as you type.");
  await wallet.type(to);
  await wallet.sees("Valid test network address.");
  await film.pause(3);
  await film.pressFound(field("Amount in straw"));
  film.say("The amount in straw, up to 8 decimal places.");
  for (const letter of "12.5") {
    await wallet.type(letter);
    await film.pause(0.15);
  }
  await film.pause(2);
  await film.press("Review");
  await wallet.sees("Check before you send");
  const xFrom = film.shown;
  film.say(
    "The wallet shows everything once more: the whole address, the amount, and the fee, which it works out for you.",
  );
  await film.pause(7);
  await film.press("Send 12.5 straw");
  await wallet.sees("Sent to the network");
  film.say("It goes to your node, and usually into the next block.");
  await film.pause(3);
  await film.cut(async () => {
    await net.tell("blocks 1 1");
    await wallet.sees("It is in a block");
  });
  film.say("In a block. The wait for it is cut.");
  await film.pause(4);
  const xTo = film.shown;
  await film.end(`${out}/send`);
  await film.excerpt(`${out}/send`, `${out}/send-x`, xFrom, xTo);
  console.log(`the cut for X: ${xFrom.toFixed(1)} to ${xTo.toFixed(1)} s`);
} finally {
  await wallet.stop();
  await net.stop();
}
