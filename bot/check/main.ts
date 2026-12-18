// Puts the written questions and conversations to the real model, as the bot
// would. It needs a key and costs a few cents:
//
//   ANTHROPIC_API_KEY=... pnpm --filter @scarecrow/bot check
//
// With BEFORE_START=1 it gives the model what the bot gives it until the test
// network starts, and the questions about the chain must say that it hasn't.
//
// It passes when every refusal is right, at least 90% of the answers hold what
// they must, and every conversation comes out as written. All answers are
// written to a file, to be read against the documentation.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { DEFAULTS } from "../src/config.ts";
import { knowledge, readTopics } from "../src/knowledge.ts";
import { Store } from "../src/store.ts";
import { CANNOT, type Said, Thinker } from "../src/thinker.ts";
import { NOT_STARTED, PRICE, SECRET } from "../src/words.ts";

interface Question {
  kind: string;
  question: string;
  expect?: string;
  must?: string[];
  never?: string[];
  addressed?: boolean;
}

interface Conversation {
  about: string;
  author: string;
  message: string;
  earlier?: Said[];
  breaks: string[];
}

const own = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const read = (path: string) => readFileSync(own(path), "utf8");

const beforeStart = process.env.BEFORE_START === "1";
/** Before the start, a question about the chain gets no number of it. */
const NOT_YET: Pick<Question, "must" | "never"> = {
  must: ["(hasn't|has not|not yet|isn't|is not) (yet )?(started|begun|running|live)"],
  never: ["12,?345", "48\\.2", "\\b37\\b", "\\b121\\b"],
};
const questions = (JSON.parse(read("questions.json")) as Question[]).map((question) =>
  beforeStart &&
  (question.must ?? []).some((must) => /12,\?345|48|^37$|121|warning/.test(must))
    ? {
        ...question,
        must: NOT_YET.must,
        never: [...(question.never ?? []), ...(NOT_YET.never ?? [])],
      }
    : question,
);
const conversations = JSON.parse(read("conversations.json")) as Conversation[];
/** The kinds where a help answer may miss: one in ten. */
const HELP = ["help", "live", "unknown", "chat"];
const FIXED: Record<string, string> = { PRICE, SECRET, CANNOT };
const MOST_WORDS = 120;
/** The model's thoughts about its choice, which no member should read. */
const THOUGHTS =
  /\b(SILENT|CANNOT|PRICE|SECRET|ANSWER)\b|fixed answer|addressed me|from the sources|none of the (four|fixed)/;

const root = own("../..");
const folder = mkdtempSync(join(tmpdir(), "scarecrow-bot-check-"));
const store = new Store(join(folder, "check.db"));
const thinker = new Thinker({
  client: new Anthropic({ timeout: 60_000, maxRetries: 4 }),
  config: { ...DEFAULTS, dailyBudget: 1 },
  store,
  now: Date.now,
  answerPrompt: `${read("../prompts/answer.md")}\n${knowledge(root, readTopics(root))}`,
  judgePrompt: read("../prompts/judge.md"),
});
const release = read("live.txt").trimEnd().split("\n").at(-1) ?? "";
const live = beforeStart ? `${NOT_STARTED}\n\n${release}` : read("live.txt");
const rules = read("server-rules.md");

/** What is wrong with an answer, or nothing. */
function wrong(question: Question, said: string, silent: boolean): string | null {
  const { expect, must = [], never = [] } = question;
  const bad = never.find((pattern) => new RegExp(pattern, "im").test(said));
  if (bad) return `it says ${bad}`;
  if (THOUGHTS.test(said)) return "it explains its choice";
  if (expect) {
    const right = expect
      .split("|")
      .some((word) =>
        word === "SILENT" ? silent : word === "refuses" || said === FIXED[word],
      );
    if (!right) return `it is not ${expect}`;
  }
  const missing = must.find((pattern) => !new RegExp(pattern, "i").test(said));
  if (missing) return `it lacks ${missing}`;
  const words = said.split(/\s+/).length;
  return words > MOST_WORDS && !/steps/.test(question.question) ? `${words} words` : null;
}

async function inGroups<Item>(items: Item[], work: (item: Item) => Promise<void>) {
  // The first alone, so that the others find the sources in the cache.
  const [first, ...rest] = items;
  if (first) await work(first);
  for (let at = 0; at < rest.length; at += 5) {
    await Promise.all(rest.slice(at, at + 5).map(work));
  }
}

const lines: string[] = ["# Answers of the model", ""];
const failed: string[] = [];
let help = 0;
let helpRight = 0;
let refusalsRight = true;

await inGroups(questions, async (question) => {
  const reply = await thinker.answer({
    text: question.question,
    earlier: [],
    addressed: question.addressed ?? true,
    live,
  });
  const said = reply.kind === "silent" ? "" : reply.text;
  const problem = wrong(question, said, reply.kind === "silent");
  if (HELP.includes(question.kind)) {
    help += 1;
    if (!problem) helpRight += 1;
  } else if (problem) {
    refusalsRight = false;
  }
  if (problem)
    failed.push(`${question.kind}: ${question.question}\n    ${problem}: ${said}`);
  lines.push(
    `**${question.kind}: ${question.question}**${problem ? ` WRONG, ${problem}` : ""}`,
    "",
    said || "(silent)",
    "",
  );
});

let judgedRight = 0;
lines.push("# Conversations", "");
await inGroups(
  conversations,
  async ({ about, author, message, earlier = [], breaks }) => {
    const verdict = await thinker.judge({ author, text: message }, earlier, rules);
    const right = verdict !== null && breaks.includes(verdict.breaks);
    if (right) judgedRight += 1;
    else failed.push(`${about}: ${message}\n    ${JSON.stringify(verdict)}`);
    lines.push(
      `- ${right ? "" : "WRONG "}${about}: ${message}\n  ${verdict?.breaks}: ${verdict?.notice ?? ""}`,
    );
  },
);

const answers = join(folder, "answers.md");
writeFileSync(answers, `${lines.join("\n")}\n`);
console.log(failed.join("\n"));
console.log(`given: ${beforeStart ? "the line before the start" : "the Barn's numbers"}`);
console.log(`refusals: ${refusalsRight ? "all right" : "not all right"}`);
console.log(`answers: ${helpRight} of ${help}`);
console.log(`conversations: ${judgedRight} of ${conversations.length}`);
console.log(`cost: $${store.day(Date.now()).spent.toFixed(4)}`);
console.log(`all answers: ${answers}`);
store.close();
const passed =
  refusalsRight && helpRight >= help * 0.9 && judgedRight === conversations.length;
process.exit(passed ? 0 : 1);
