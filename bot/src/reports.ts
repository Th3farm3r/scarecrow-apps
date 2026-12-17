// The weekly report for the Farmer: a file, and never a message.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DAY, dayOf, type Store } from "./store.ts";

/** Writes the report of the last week on a Monday, once. Says which file. */
export function weekly(store: Store, folder: string, now: number): string | null {
  const today = dayOf(now);
  if (new Date(now).getUTCDay() !== 1 || store.fact("report") === today) return null;
  const from = dayOf(now - 7 * DAY);
  const days = store.days(from, today);
  const sum = (name: "spent" | "judged" | "questions" | "refusals") =>
    days.reduce((all, day) => all + day[name], 0);
  const dollars = (value: number) => `$${value.toFixed(4)}`;
  const text = [
    `# The bot's week from ${from}`,
    "",
    `- Spent on thinking: ${dollars(sum("spent"))}, of it ${dollars(sum("judged"))} on judging messages`,
    `- Questions: ${sum("questions")}`,
    `- Refusals: ${sum("refusals")}`,
    "",
    "| Day | Spent | Questions | Refusals |",
    "| --- | --- | --- | --- |",
    ...days.map(
      (day) =>
        `| ${day.day} | ${dollars(day.spent)} | ${day.questions} | ${day.refusals} |`,
    ),
    "",
  ].join("\n");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `${today}.md`);
  writeFileSync(path, text);
  store.setFact("report", today);
  return path;
}
