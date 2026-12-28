// The whole wallet, end to end on a network on this machine, in the order of
// somebody's first hour with it. Everything is done with the keyboard alone.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startNetwork, until } from "../../barn/web/test/barn.mjs";
import { filesOf, Place, Wallet } from "./driver.mjs";

const STRAW = 100_000_000;
const PASSPHRASE = "the crows sit still";
const NEW_PASSPHRASE = "the crows fly off";

let net;
let place;
/** The tests' session bus and the stand-in for the notification service. */
let bus;
let notices;
let told;
let first;
let second;
/** The recovery phrase of the first wallet. */
let words;

before(async () => {
  net = await startNetwork("transfers");
  // The wallet's clock is the real one of this machine. The network's is not,
  // and must not call what the wallet mines too new.
  await net.tell("later 864000");
  place = new Place();
  ({ bus, notices, told } = await startNotifications(place.folder));
  first = await Wallet.start(place, "first", net.peer);
});

/** A session bus and a notification service that writes down what it gets. */
async function startNotifications(folder) {
  const log = join(folder, "notifications.jsonl");
  const bus = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const address = await firstLine(bus.stdout);
  process.env.DBUS_SESSION_BUS_ADDRESS = address;
  const notices = spawn(
    "python3",
    ["-I", join(import.meta.dirname, "notifications.py"), address, log],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  assert.equal(await firstLine(notices.stdout), "ready");
  const told = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  return { bus, notices, told };
}

function firstLine(stream) {
  return new Promise((done, failed) => {
    let text = "";
    stream.on("data", (chunk) => {
      text += chunk;
      if (text.includes("\n")) done(text.split("\n")[0].trim());
    });
    stream.on("end", () => failed(new Error(`ended before a line: ${text}`)));
  });
}

after(async () => {
  for (const wallet of [first, second]) await wallet?.stop().catch(() => null);
  await net?.stop();
  notices?.kill();
  bus?.kill();
  place?.remove();
});

async function create(wallet) {
  await wallet.choose("Make a new wallet");
  await wallet.sees("These 24 words are your wallet.");
  await wallet.shoot("words");
  const shown = await wallet.all(".word");
  assert.equal(new Set(shown).size > 20 && shown.length, 24);
  await wallet.choose("Hide words");
  assert.ok((await wallet.all(".word")).every((word) => word === "••••••"));
  await wallet.choose("I wrote them down");
  await wallet.sees("Type three of your words.");
  const asked = (await wallet.all("label")).map((label) => Number(label.slice(5)));
  assert.equal(asked.length, 3);
  for (const place of asked) await wallet.fill(`Word ${place}`, "scarecrow");
  await wallet.press("Enter");
  await wallet.sees("Those are not the words at these places.");
  await wallet.shoot("check");
  for (const place of asked) await wallet.fill(`Word ${place}`, shown[place - 1]);
  await wallet.choose("Check");
  await wallet.sees("Choose a passphrase.");
  await wallet.fill("Passphrase", PASSPHRASE);
  await wallet.fill("The same again", "something else");
  await wallet.sees("The two are not the same yet.");
  await wallet.fill("The same again", PASSPHRASE);
  await wallet.shoot("passphrase");
  await wallet.press("Enter");
  await wallet.sees("Recent activity");
  return shown;
}

/** Asks until `ready` says yes, for at most a minute. */
async function waitFor(ready, what) {
  for (let tries = 0; tries < 60; tries += 1) {
    if (await ready()) return;
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`never: ${what}`);
}

const address = async (wallet) => {
  await wallet.open("Receive");
  await wallet.sees("All your addresses");
  return (await wallet.all("code.whole"))[0];
};

test("first run: a wallet is made, and its words are asked back", async () => {
  await first.shoot("welcome");
  words = await create(first);
  await first.sees("Nothing is locked.");
  await first.sees("Node synced");
  await first.shoot("home-empty");
});

test("mining: it starts, finds shares and is paid", async () => {
  await first.open("Mining");
  await first.sees("Switched off");
  await first.shoot("mining-off");
  await first.choose("Start mining");
  await first.sees("Switched on");
  await first.sees(/Shares found since it started\s+[1-9]/);
  await first.sees(/Paid today, locked 7 to 8 days\s+[1-9]/);
  const threads = async () => (await first.text()).match(/Threads: (\d+) of/)[1];
  const before = Number(await threads());
  await first.tabTo(/^Threads/);
  await first.press("ArrowLeft");
  assert.equal(Number(await threads()), Math.max(1, before - 1));
  await first.sees(/Shares found since it started\s+[1-9]/);
  await first.shoot("mining");
  // The desktop is told, with the wallet's own words.
  await until("a notification of a block", () =>
    told().some(
      ({ app, title, text }) =>
        app === "Scarecrow" &&
        title === "A block found" &&
        /^This computer found block [\d,]+\.$/.test(text),
    ),
  );
});

test("mining: the fastest setting is found, and changes nothing by itself", async () => {
  const threads = async () => (await first.text()).match(/Threads: (\d+) of/)[1];
  const before = await threads();
  await first.choose("Find the fastest setting");
  await first.sees("Trying, a few minutes");
  const text = await first.sees(/\d+ threads?, the fastest/, 600);
  assert.match(text, /Use \d+ threads?/);
  await first.shoot("mining-fastest");
  // Nothing changed meanwhile.
  assert.equal(await threads(), before);
  await first.choose(`Keep ${before} thread${before === "1" ? "" : "s"}`);
  await first.sees("Find the fastest setting");
  assert.equal(await threads(), before);
  await first.sees("Switched on");
  await first.sees(/Hashrate\s+[1-9]/, 300);
});

test("home: the balance, what is locked and until when", async () => {
  const to = await address(first);
  await net.tell(`pay 0 ${to} ${25 * STRAW}`);
  await first.open("Home");
  await first.sees(/Spendable\s+\?\s+25\s+straw/);
  await until("a notification of the straw", () =>
    told().some(
      ({ title, text }) =>
        title === "Straw arrived" && text === "25 straw came to this wallet.",
    ),
  );
  // The balance is drawn before the list below it has the payment.
  //
  // When this test ends early, the wallet mines on, and the tests after it fail:
  // the wallet gets more than 200 shares ahead, over what its peers take from
  // one node. That is no fault of the node. The proof of work here is a stand-in
  // that costs nothing, and a real miner cannot get that far ahead.
  await first.sees("unlocks in about");
  const text = await first.sees(/Received from\s+tscrw1/);
  assert.match(text, /[\d,.]+ straw, and [\d,.]+ of it unlocks in about/);
  assert.match(text, /Mining payouts/);
  await first.shoot("home");
  // Hidden amounts are dots, all alike, and stay hidden after a restart of the screen.
  await first.choose("Hide the amounts");
  const hidden = await first.sees(/Spendable\s+\?\s+•••••\s+straw/);
  assert.doesNotMatch(hidden, /\+25 straw|\d+\.\d+ straw, and/);
  await first.open("Activity");
  await first.open("Home");
  await first.sees(/Spendable\s+\?\s+•••••/);
  await first.choose("Show the amounts");
  await first.sees(/Spendable\s+\?\s+25\s+straw/);
  // It mines on, and the rest of the test would wait for its blocks.
  await first.choose("Stop mining");
  await first.sees("Start mining");
});

test("receive: the address, a new one, and labels", async () => {
  const before = await address(first);
  assert.match(before, /^tscrw1[a-z0-9]+$/);
  assert.ok(await first.run("return document.querySelector('svg.qr path') !== null"));
  await first.choose("New address");
  await until("a new address", async () => {
    const [now] = await first.all("code.whole");
    return now !== before;
  });
  await first.choose("Change the label of Address 0");
  await until("the field", async () => /Label of/.test(await first.focused()));
  await first.type("From the well");
  await first.press("Enter");
  await first.sees("From the well");
  await first.shoot("receive");
});

test("send: what is wrong is said, and a locked wallet asks to unlock", async () => {
  second = await Wallet.start(place, "second", net.peer);
  await create(second);
  const to = await address(second);

  await first.front();
  await first.open("Home");
  await first.choose("Lock wallet");
  await first.sees("Unlock wallet");
  await first.open("Send");
  await first.tabTo("To");
  await first.type(to.slice(0, -1));
  await first.sees(/not|short|checksum/i);
  await first.fill("To", to);
  await first.sees("Valid test network address.");
  await first.fill("Amount in straw", "12.000000001");
  await first.press("Enter");
  await first.sees(/8 places|decimal/);
  await first.shoot("send-wrong");
  await first.fill("Amount in straw", "12.5");
  await first.fill("Note", "For the fence");
  await first.choose("Review");
  await first.sees("Check before you send");
  const review = await first.text();
  assert.ok(review.includes(to), "the whole address is shown");
  assert.match(review, /12\.50000000 straw/);
  assert.match(review, /You have not sent to this address before\./);
  assert.match(review, /The wallet is locked\./);
  assert.match(review, /Your note\s+For the fence/);
  await first.fill("Passphrase", "wrong");
  await first.press("Enter");
  await first.sees(/passphrase/i);
  await first.fill("Passphrase", PASSPHRASE);
  await first.shoot("review");
  await first.choose("Send 12.5 straw");
  await first.sees("Sent to the network");
  await first.shoot("sent");
  await net.tell("blocks 1 1");
  await first.sees("It is in a block");
  await first.shoot("sent-in-block");

  await second.front();
  await second.open("Home");
  await second.sees(/Spendable\s+\?\s+12\.5\s+straw/);
  const received = await second.sees(/Received from\s+tscrw1/);
  assert.doesNotMatch(received, /For the fence/, "a note stays with its writer");
  await first.front();
  await first.open("Activity");
  await first.sees(/Sent to\s+tscrw1[\s\S]*For the fence/);
  // Leaving Send starts it afresh.
  await first.open("Send");
  await first.fill("To", to);
  await first.choose("Keep this address under a name");
  await first.fill("Name", "The well");
  await first.choose("Keep");
  await first.sees("Forget the name The well");
  await first.fill("Amount in straw", "1");
  await first.press("Enter");
  await first.sees("You have sent to this address before.");
  await first.sees("Check before you send");
  // The names are read after the step is drawn: the name beside the whole
  // address may come a moment later.
  await first.sees(new RegExp(`The well\\s+${to}`));
});

test("activity: everything is there, and leads to the Barn", async () => {
  await first.open("Activity");
  // The address is under a name now, and the name stands for it.
  const text = await first.sees(/Sent to\s+The well/);
  assert.match(text, /−12\.50\d+ straw/);
  assert.match(text, /\+25 straw/);
  assert.match(text, /Mining payouts\s+\w{3} \d+, \d{4}, from [\d,]+ blocks?/);
  await first.shoot("activity");
  // Only what was sent: the radios move with the arrows, as anywhere.
  await first.tabTo("All");
  await first.press("ArrowRight");
  await first.press("ArrowRight");
  await until("only sends", async () => {
    const only = await first.text();
    return /Sent to\s+The well/.test(only) && !/Mining payouts|Received from/.test(only);
  });
  await first.choose("Save as a table");
  const saved = await first.sees(/Saved as \S+scarecrow-activity-\d{4}-\d{2}-\d{2}\.csv/);
  const [path] = saved.match(/\/\S+\.csv/);
  const table = readFileSync(path, "utf8").split("\n");
  assert.match(table[0], /^date,kind,amount/);
  assert.ok(
    table.some((line) => line.includes("For the fence")),
    "the note is in the table",
  );
  assert.ok(
    table.some((line) => /^[^,]+,mined,/.test(line)),
    "the whole activity, not only sends",
  );
  await first.tabTo("Sent");
  await first.press("ArrowLeft");
  await first.press("ArrowLeft");
  await first.choose("See it in the Barn");
  await until("a page opens", () => place.opened().length === 1);
  const url =
    /^https:\/\/barn\.donotbuystraw\.com\/(transaction\/[0-9a-f]{64}|block\/\d+)$/;
  assert.match(place.opened()[0], url);
});

test("node: what it does, and a restart", async () => {
  await first.open("Node");
  await first.sees(/Peers\s+[1-9]/);
  await first.shoot("node");
  await first.choose("Restart the node");
  await first.sees("The node is starting.");
  await first.sees("Node synced");
  await first.choose("Log");
  await first.sees("a stand-in node listens on");

  // The console: known commands answer, and each forbidden thing is refused.
  const to = await address(first);
  await first.open("Node");
  await first.choose("Console");
  await first.sees("Anyone who tells you to type something here to get straw is lying.");
  await first.tabTo("Command");
  await first.type("info");
  await first.press("Enter");
  await first.sees(/"best_block"/);
  for (const [line, said] of [
    [`send ${to} 1`, "Nothing typed here sends straw."],
    [`mining on ${to}`, "It always pays this wallet."],
    ["get_info", 'There is no command "get_info" here.'],
    ["passphrase secret", "Nothing here takes your passphrase."],
  ]) {
    await first.tabTo("Command");
    await first.type(line);
    await first.press("Enter");
    await first.sees(said);
  }
  await first.tabTo("Command");
  await first.type(words.join(" "));
  await first.press("Enter");
  await first.sees("That looks like the words of a recovery phrase.");
  const shown = await first.text();
  assert.ok(!shown.includes(`${words[0]} ${words[1]}`), "the words are not repeated");
  // Numbered, the same: not shown, and not kept for the arrow keys.
  await first.tabTo("Command");
  await first.type(words.map((word, at) => `${at + 1}. ${word}`).join(" "));
  await first.press("Enter");
  await first.sees("(a long line, not repeated here)");
  assert.ok(
    !(await first.text()).includes(`1. ${words[0]}`),
    "numbered words are not shown",
  );
  await first.tabTo("Command");
  await first.press("ArrowUp");
  const back = await first.run("return document.activeElement.value");
  assert.equal(back, "passphrase secret", "the line before the phrases comes back");
  await first.shoot("node-console");

  // Peers: one is refused, listed, and let back in, and the node finds its peers again.
  await first.choose("Peers");
  await first.sees("Answers in");
  await first.choose(/^127\.0\.0\.1:\d+$/);
  await first.choose("Refuse for a day");
  // A seed is refused only when asked twice.
  const asked = "This is one of the seeds. Without them, this node may not find others.";
  await waitFor(async () => {
    const text = await first.text();
    return text.includes(asked) || text.includes("You refused it");
  }, "the refusal or the question");
  if ((await first.text()).includes(asked)) {
    await first.shoot("node-peers-seed");
    await first.choose("Refuse it all the same");
  }
  await first.sees("You refused it");
  await first.shoot("node-peers");
  for (
    let lifted = 0;
    lifted < 4 && (await first.text()).includes("Let it back in");
    lifted += 1
  ) {
    await first.choose("Let it back in");
    await new Promise((done) => setTimeout(done, 1000));
  }
  await first.sees("Nobody. The node refuses a peer");
  await first.choose("Overview");
  await first.sees(/Peers\s+[1-9]/, 180);

  // Traffic: the limit is kept, and given to the node again after a restart.
  const limit = () =>
    first.run(
      `return document.querySelector('select[aria-label="Upload limit"]')?.value`,
    );
  await first.choose("Traffic");
  await first.sees("Down now");
  await first.sees(/Up today\s+[1-9]/);
  await first.tabTo("Upload limit");
  await first.press("ArrowDown");
  await waitFor(async () => (await limit()) === "1000000", "the limit is set");
  await first.shoot("node-traffic");
  await first.choose("Overview");
  await first.choose("Restart the node");
  await first.sees("The node is starting.");
  await first.sees("Node synced");
  await first.choose("Traffic");
  await first.sees("Down now");
  await waitFor(
    async () => (await limit()) === "1000000",
    "the node has the limit again",
  );
  await first.tabTo("Upload limit");
  await first.press("ArrowUp");
  await waitFor(async () => (await limit()) === "0", "the limit is gone");
});

test("field: the plots, playing back, and live again", async () => {
  await first.open("Field");
  await first.sees("Live");
  await first.sees(/[1-9] miners?/);
  const label = () =>
    first.run(
      `return document.querySelector(".field-view canvas").getAttribute("aria-label")`,
    );
  await waitFor(async () => /Yours is [1-9]/.test(await label()), "your plot is there");
  await waitFor(
    async () => /The newest block is [1-9]/.test(await label()),
    "the bales are there",
  );
  await first.shoot("field");
  // The scarecrow's head, held for two seconds, shows the home page's sky;
  // held for less, nothing. Escape ends it, and the field is still there.
  const [x, y] = await first.run(`
    const edge = document.querySelector(".field-view canvas").getBoundingClientRect();
    const high = edge.height * 0.37;
    const foot = edge.height * (0.37 + 0.035 + (0.795 - 0.37 - 0.023) * (24 / 39) ** 1.75);
    const top = foot - high * 0.94;
    return [edge.left + edge.width * 0.775 - high * 0.003, edge.top + top + high * 0.19];
  `);
  const sky = () => first.run(`return document.querySelector(".sky") !== null`);
  await first.hold(x, y, 600);
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(await sky(), false, "a short hold shows nothing");
  await first.hold(x, y, 2400);
  await waitFor(sky, "the sky comes");
  await first.sees("What comes after the brain?");
  await first.shoot("field-sky");
  await first.press("Escape");
  await waitFor(async () => !(await sky()), "Escape ends the sky");
  await first.sees("The field");
  await first.choose("Play fast");
  await first.sees(/ago/);
  await first.choose("Pause");
  await first.shoot("field-past");
  await first.choose("Live");
  await first.sees("Live");
  await first.choose("Fill the window");
  await first.sees("Back to the wallet");
  await first.press("Escape");
  await waitFor(
    async () => !(await first.text()).includes("Back to the wallet"),
    "Escape ends it",
  );
});

test("settings: theme, passphrase and phrase", async () => {
  await first.open("Settings");
  await first.shoot("settings");

  // Notifications reach this desktop, so nothing says otherwise.
  await first.sees("Tell me when");
  assert.doesNotMatch(await first.text(), /doesn't show notifications/);

  // Starting with the computer: the switch shows the system's own entry.
  const entry = join(first.home, "config", "autostart", "scarecrow-wallet.desktop");
  const starts = () =>
    first.run(`
      const label = [...document.querySelectorAll("label.check")].find((found) =>
        found.textContent.includes("Start Scarecrow in the background"));
      return label.querySelector("input").checked;
    `);
  const flip = async () => {
    await first.tabTo(/^Start Scarecrow in the background/);
    await first.press(" ");
  };
  assert.equal(await starts(), false);
  await flip();
  await until("the autostart entry", () => existsSync(entry));
  assert.match(
    readFileSync(entry, "utf8"),
    /^Exec=".+\/scarecrow-wallet" --background$/m,
  );
  await until("the switch on", starts);
  // Switched off by the desktop's own settings, it shows off.
  appendFileSync(entry, "Hidden=true\n");
  await first.open("Home");
  await first.open("Settings");
  await until("the switch off", async () => !(await starts()));
  await flip();
  await until("the switch on again", starts);
  assert.doesNotMatch(readFileSync(entry, "utf8"), /Hidden/);
  await flip();
  await until("no autostart entry", () => !existsSync(entry));
  await until("the switch off again", async () => !(await starts()));
  await first.tabTo("Dark");
  await first.press("ArrowDown");
  await until("the light theme", () =>
    first.run("return document.documentElement.dataset.theme === 'light'"),
  );
  await first.shoot("settings-light");
  await first.choose("Passphrase and words");
  await first.fill("Passphrase now", PASSPHRASE);
  await first.fill("New passphrase", NEW_PASSPHRASE);
  await first.fill("The same again", NEW_PASSPHRASE);
  await first.press("Enter");
  await first.sees("The passphrase is changed.");
  await first.fill("Passphrase", PASSPHRASE);
  await first.press("Enter");
  await first.sees(
    /passphrase is (wrong|not right)|not the passphrase|wrong passphrase/i,
  );
  await first.fill("Passphrase", NEW_PASSPHRASE);
  await first.choose("Show the words");
  await first.sees("Recovery phrase, in order");
  assert.deepEqual(await first.all(".word"), words);
  await first.choose("Done");
  assert.deepEqual(await first.all(".word"), []);

  // Backup: the paper is checked without a word shown, and a backup file
  // shows what it brings back before it does.
  await first.choose("Backup");
  await first.sees(/Backup file\s+Up to date/);
  await first.sees("opens with your words");
  await first.choose("Check my paper");
  await first.sees("Take your paper and type these three.");
  const asked = (await first.all("label"))
    .filter((label) => /^Word \d+$/.test(label))
    .map((label) => Number(label.slice(5)));
  assert.equal(asked.length, 3);
  for (const place of asked) await first.fill(`Word ${place}`, "scarecrow");
  await first.press("Enter");
  await first.sees("Not right. Look at the paper again.");
  for (const place of asked) await first.fill(`Word ${place}`, words[place - 1]);
  await first.press("Enter");
  await first.sees("All three are right. Your paper is good.");
  await first.choose("Back up now");
  await first.choose("Restore from a file");
  await first.choose("Look inside");
  const inside = await first.sees(/It brings back \d+ labels?, 1 contact, 1 note/);
  assert.doesNotMatch(inside, /For the fence/, "only how many, not what");
  await first.choose("Bring them back");
  await first.sees("Brought back.");
  await first.shoot("settings-backup");

  // The full copy goes only where it is sent, and a folder kept in a cloud
  // is named before anything is saved there.
  const cloud = join(place.folder, "Dropbox");
  mkdirSync(cloud);
  await first.choose("A full copy, with the keys");
  await first.fill("Folder for the copy, by its whole path", cloud);
  await first.choose("Save a full copy");
  await first.sees("This folder is kept in Dropbox");
  assert.deepEqual(readdirSync(cloud), [], "nothing saved yet");
  await first.shoot("backup-full-copy-cloud");
  await first.choose("Save it there anyway");
  await first.sees(/Saved as \S+scarecrow-wallet-copy-/);
  assert.equal(readdirSync(cloud).length, 1);
});

test("help: F1, a search, a page, and only known pages on the web", async () => {
  await first.open("Home");
  await first.press("F1");
  await first.sees("These pages are part of the wallet.");
  await first.fill("Search the help", "locked");
  await first.sees(/Found on [\d]+ pages?/);
  await first.choose(/^The 7-day reward lock/);
  await first.sees("Mining payouts can be spent 7 to 8 days after they are earned.");
  await first.fill("Search the help", "");
  await first.press("Backspace");
  await first.choose("Start here");
  await first.sees("Scarecrow Discord");
  const before = place.opened().length;
  await first.choose("Scarecrow Discord");
  await until("the browser opens", () => place.opened().length === before + 1);
  assert.equal(place.opened().at(-1), "https://discord.gg/Jk2wDAEn89");
  await first.shoot("help");
});

test("about: the version, the checksums and the links", async () => {
  await first.open("About");
  const text = await first.sees(/SHA-256 of scarecrowd\s+[0-9a-f]{64}/);
  assert.match(text, /SHA-256 of scarecrow-wallet\s+[0-9a-f]{64}/);
  assert.match(text, /Do not buy straw\./);
  await first.shoot("about-light");
  const before = place.opened().length;
  await first.choose("Source code");
  await until("a page opens", () => place.opened().length === before + 1);
  assert.match(
    place.opened().at(-1),
    /^https:\/\/github\.com\/Th3farm3r\/scarecrow-apps/,
  );
  await first.choose("Help, which is part of the wallet");
  await first.sees("These pages are part of the wallet.");
});

test("every screen fits the smallest window", async () => {
  const size = (width, height) =>
    first.request("POST", "/window/rect", { width, height });
  const width = () => first.run("return innerWidth");
  await size(480, 600);
  await until("the window is small", async () => (await width()) <= 480);
  for (const screen of await first.all(".screens a")) {
    await first.open(screen);
    await first.shoot(`small-${screen.toLowerCase()}`);
    const over = await first.run(
      "return document.documentElement.scrollWidth - document.documentElement.clientWidth",
    );
    assert.equal(over, 0, screen);
  }
  await size(1280, 900);
  await until("the window is large", async () => (await width()) > 1200);
});

test("before the network starts, mining waits, says until when, and begins", async () => {
  const early = await Wallet.start(place, "early", net.peer, 120);
  try {
    await create(early);
    await early.open("Mining");
    await early.choose("Start mining");
    await early.sees("Mining begins by itself then.");
    assert.match(
      await early.text(),
      /The test network starts on \d+ \w+ at \d\d:\d\d UTC\./,
    );
    await early.sees("Until then nothing is computed");
    assert.doesNotMatch(await early.text(), /Hashrate|Shares found/);
    await early.shoot("mining-waiting");
    await early.open("Home");
    await early.sees("Begins by itself when the test network starts");
    await early.sees("Waiting");
    await early.open("Mining");
    await early.sees(/Shares found since it started\s+[1-9]/, 300);
  } finally {
    await early.stop();
    await first.front();
  }
});

test("after the start, a miner without the network says why it waits, and begins", async () => {
  // The time runs from the start, before the words are made and asked back.
  const cut = await Wallet.start(place, "cut", net.peer, 0, "peers:90");
  try {
    await create(cut);
    await cut.open("Mining");
    await cut.choose("Start mining");
    await cut.sees(
      "Waiting for the network: no connection yet. Check that this is the newest version.",
    );
    assert.doesNotMatch(await cut.text(), /Hashrate/);
    await cut.shoot("mining-waits-for-the-network");
    await cut.open("Home");
    await cut.sees("Waiting for the network: no connection yet.");
    await cut.sees("Waiting");
    assert.doesNotMatch(await cut.text(), /Hashrate/);
    await cut.open("Mining");
    await cut.sees(/Shares found since it started\s+[1-9]/, 300);
    await cut.sees("Through the pool built into your node.");
  } finally {
    await cut.stop();
    await first.front();
  }
});

test("an outdated version says so on every screen, and its miner waits", async () => {
  // A network of its own, which has gone on under rules the wallet's node
  // does not know. It says so after half an hour, which it hurries through.
  const folder = join(place.folder, "newer");
  mkdirSync(folder);
  const newer = spawn(
    join(place.bin, "scarecrowd"),
    ["--data-dir", folder, "--rpc-bind", "127.0.0.1:0", "--newer-blocks", "60"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let old;
  try {
    const peer = (await firstLine(newer.stderr)).split(" listens on ")[1];
    old = await Wallet.start(place, "old", peer, 0, "outdated:600", true);
    await create(old);
    const words =
      "The network has moved on to rules this version doesn't know. Get the newest release.";
    // Wherever the notice is, the line under it says where to get the release.
    const from =
      "Download it only from donotbuystraw.com, and check it with the verifier.";
    for (const screen of ["Home", "Activity", "Mining", "Node"]) {
      await old.open(screen);
      await old.sees(words, 120);
      await old.sees(from);
      await old.shoot(`outdated-${screen.toLowerCase()}`);
    }
    await old.sees("Node outdated");
    await old.open("Mining");
    await old.choose("Start mining");
    await old.sees(
      "It waits: this version is outdated, and what it mined would be lost.",
    );
    assert.doesNotMatch(await old.text(), /Hashrate/);
    await old.open("Home");
    await old.sees("It waits: this version is outdated.");
  } finally {
    await old?.stop();
    newer.kill();
    await first.front();
  }
});

test("a wallet restored from its words has the same history", async () => {
  const history = async (wallet) => {
    await wallet.open("Activity");
    // A restored wallet's node fetches the whole chain first.
    await wallet.sees("Mining payouts", 180);
    while ((await wallet.text()).includes("Show older")) {
      await wallet.choose("Show older");
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    // Names and notes stay on the computer they were written on, so the
    // entries are compared by their amounts and where they are on the chain.
    const amounts = await wallet.all(".entries li .entry-amount");
    const places = await wallet.all(".entries li .under.muted");
    const notes = await wallet.all(".entries li .note");
    return { lines: amounts.map((one, at) => `${one} ${places[at]}`), notes };
  };
  const restored = await Wallet.start(place, "restored", net.peer);
  try {
    await restored.choose("Restore one from 24 words");
    await restored.sees("Type your 24 words.");
    await restored.type(words.slice(0, -1).join(" "));
    await restored.sees("23 of 24 words");
    await restored.type(` ${words.at(-1)}`);
    await restored.fill("New passphrase for this computer", PASSPHRASE);
    await restored.fill("The same again", PASSPHRASE);
    await restored.shoot("restore");
    await restored.press("Enter");
    await restored.sees("Recent activity");
    await first.front();
    const before = await history(first);
    assert.ok(before.lines.length >= 3);
    assert.deepEqual(before.notes, ["For the fence"]);
    await restored.front();
    await until("the same history", async () => {
      const now = await history(restored);
      return now.lines.join() === before.lines.join();
    });
    assert.deepEqual((await history(restored)).notes, [], "a note is not on the chain");
    await restored.open("Home");
    await first.front();
    await first.open("Home");
    const balance = async (wallet) =>
      (await wallet.all("#balance, .amount, .locked > p")).join();
    assert.equal(await balance(restored), await balance(first));
    await leavesNoWords(restored);
  } finally {
    await restored.stop();
    await first.front();
  }
});

/** Looks for two of the words that follow each other, however they are kept apart. */
async function leavesNoWords(wallet) {
  const pairs = words.slice(1).map((word, index) => `${words[index]}[^a-z]{0,12}${word}`);
  const phrase = new RegExp(pairs.join("|"), "i");
  // It finds them where they are.
  assert.match(words.join(" "), phrase);
  assert.match(JSON.stringify(words), phrase);

  let files = 0;
  for (const [path, bytes] of filesOf(wallet.home)) {
    files += 1;
    // Without zero bytes, text of two bytes a letter reads as plain text does.
    const text = bytes.filter((byte) => byte !== 0).toString("latin1");
    assert.doesNotMatch(text, phrase, path);
  }
  assert.ok(files > 5, "the wallet's files are there");
  assert.doesNotMatch(wallet.said(), phrase, "the output of the program");
  const kept = await wallet.run(`
    return JSON.stringify([
      document.documentElement.outerHTML,
      [...document.querySelectorAll("input, textarea")].map((field) => field.value),
      Object.entries(localStorage),
      Object.entries(sessionStorage),
      document.cookie,
      location.href,
      history.state,
    ]);
  `);
  assert.doesNotMatch(kept, phrase, "the interface");
  assert.doesNotMatch(wallet.said(), new RegExp(PASSPHRASE));
}

test("the recovery phrase is nowhere", () => leavesNoWords(first));

test("closing the window asks, and stopping is the first answer", async () => {
  const programs = () => first.processes().length + first.processes("scarecrowd").length;
  const asks = async () => {
    first.pressCross();
    await first.sees("Stop the node too?");
  };
  await asks();
  await first.shoot("closing");
  await first.press("Escape");
  await until(
    "the question goes",
    async () => !/Stop the node too/.test(await first.text()),
  );
  assert.equal(programs(), 2);

  await asks();
  if ((await first.text()).includes("Keep running")) {
    const hidden = () => first.run("return document.visibilityState === 'hidden'");
    await first.choose("Keep running");
    await until("the window hides", hidden);
    // Starting it again shows the window of the one that runs.
    const again = execFile(join(place.bin, "scarecrow-wallet"), { env: first.env });
    await until("the second start ends", () => again.exitCode !== null);
    assert.equal(again.exitCode, 0);
    await until("the window shows", async () => !(await hidden()));
    await asks();
  }
  assert.equal(await first.focused(), "Stop and close");
  await first.press("Enter").catch(() => null);
  await until("the wallet ends", () => programs() === 0, 30);
});
