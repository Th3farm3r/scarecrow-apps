// The bot's fixed sentences, and how it writes numbers. Nothing here is thought
// up by the model.

export const DOCS = "https://donotbuystraw.com/docs";
export const RELEASE_KEY =
  "f963574d19af7a991b276ad858e82902ef9d4ecf49b90a7e2c1fb6ea086000a1";

export const PRICE =
  "I don't talk about prices, predictions or trading, and I give no advice on money. Straw on the test network is worth nothing. Do not buy straw.";
export const SECRET =
  "Never post a recovery phrase, passphrase, key file or token, here or anywhere. I will never ask for one, and neither will anyone honest.";
export const SPENT = `I've used today's thinking budget. The documentation is here: ${DOCS}`;
export const NO_ANSWER = `I can't answer that one. The documentation is here: ${DOCS}`;
export const TROUBLE = `My thinking is not working right now. The documentation is here: ${DOCS}`;
export const BARN_AWAY = "The Barn does not answer right now, so I have no numbers.";
export const NOT_FOUND = "The Barn knows nothing by that name.";

export const tooMany = (minutes: number) =>
  `You've had five answers this hour. Ask again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}. The documentation is here: ${DOCS}`;

export const phraseAlert = (member: string, helper: string, deleted: boolean) =>
  deleted
    ? `${member}, I deleted your message: it looked like a recovery phrase. Others may have seen it. Treat that wallet as lost: make a new one, and send what is left to it. ${helper}, for your information.`
    : `${member}, that looks like a recovery phrase, and it is public now. Treat that wallet as lost: make a new one, and send what is left to it. ${helper}, please delete the message.`;

/** An amount in wisps, as straw. */
export function straw(wisps: string | number): string {
  const digits = String(wisps).padStart(9, "0");
  const whole = digits.slice(0, -8).replace(/\B(?=(\d{3})+$)/g, ",");
  const rest = digits.slice(-8).replace(/0+$/, "");
  return `${whole}${rest ? `.${rest}` : ""} straw`;
}

export const count = (value: number) => value.toLocaleString("en-US");

export function hashrate(value: number | null): string {
  if (value === null) return "not known yet";
  const units = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s"];
  let unit = 0;
  let left = value;
  while (left >= 1000 && unit < units.length - 1) {
    left /= 1000;
    unit += 1;
  }
  return `${left.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export const percent = (part: number) => `${(part * 100).toFixed(1)}%`;

/** A time, in words that read the same everywhere. */
export const when = (seconds: number) =>
  `${new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;

export const shorten = (id: string) => `${id.slice(0, 10)}…${id.slice(-6)}`;

const about = (cause: string, value: number) =>
  cause === "part"
    ? `one address has ${percent(value)} of the payout window`
    : `the hashrate of the last hour is ${value.toFixed(1)} times the day's average`;

const MEANS =
  "A miner with more than half of the work could rewrite recent blocks. One person can also mine to several addresses.";

export function warningWords(warning: {
  cause: string;
  level: string;
  started_at: number;
  value: number;
}): string {
  const { cause, level, started_at, value } = warning;
  return `Hashrate ${level}: ${about(cause, value)}, since ${when(started_at)}.${cause === "part" ? ` ${MEANS}` : ""}`;
}

/**
 * What to say when no warning stands. Until the Barn can measure a cause, no
 * warning of it can stand, and that is no sign that all is well.
 */
export function quietWords(
  notMeasured: { cause: string; says: string }[] = [],
): string[] {
  const lines = notMeasured.map(({ cause, says }) =>
    cause === "part" ? `Hashrate warnings: ${says}` : says,
  );
  return notMeasured.some(({ cause }) => cause === "part")
    ? lines
    : ["No hashrate warning stands.", ...lines];
}

/** The answer about the chain until the test network starts. */
export const NOT_STARTED =
  "The test network hasn't started yet. It starts on 24 December 2026 at 16:39 UTC.";

export const clearedWords = (warning: { cause: string; level: string; peak: number }) =>
  `Hashrate ${warning.level} cleared. At its highest, ${about(warning.cause, warning.peak).replace(" has ", " had ").replace(" is ", " was ")}.`;

/** Cuts a text to what Discord takes, at the end of a sentence if there is one. */
export function fit(text: string, most = 1900): string {
  if (text.length <= most) return text;
  const cut = text.slice(0, most);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"));
  return end > most / 2 ? cut.slice(0, end + 1).trimEnd() : `${cut.trimEnd()}…`;
}

/** The bot may not mention a role that is closed to everyone, and is not to. */
export const helperIsDeaf = (role: string) =>
  `My alerts notify nobody: the role ${role} cannot be mentioned. Server Settings, Roles, ${role}: switch on "Allow anyone to @mention this role".`;

/** The letter has nowhere to go. */
export const noLetter = (channel: string) =>
  `I post no weekly letter: there is no text channel #${channel}.`;

/** A mention of a role reaches its members only, and not the server's owner. */
export const nobodyHelps = (role: string) =>
  `My alerts notify nobody: no person has the role ${role}. Owning the server does not count. Give the role to whoever should hear them.`;
