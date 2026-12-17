// What the bot knows: the documentation, the strawpaper and the website's
// questions. They are read from the files the website is made of.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DOCS } from "./words.ts";

export interface Topic {
  name: string;
  title: string;
  url: string;
  text: string;
}

export function readTopics(root: string): Topic[] {
  const folder = join(root, "site-pages", "docs");
  return readdirSync(folder)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file, place) => {
      const text = readFileSync(join(folder, file), "utf8");
      const name = file.replace(/^\d+-/, "").replace(/\.md$/, "");
      const title = /^# (.+)$/m.exec(text)?.[1] ?? name;
      return { name, title, url: place === 0 ? DOCS : `${DOCS}/${name}`, text };
    });
}

/** The questions and answers of the home page, as text. */
export function siteQuestions(html: string): string {
  const list = /<dl class="qa">([\s\S]*?)<\/dl>/.exec(html)?.[1];
  if (!list) throw new Error("the website's questions are not where they were");
  return list
    .replace(/<\/dt>/g, "\n")
    .replace(/<\/div>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** All of it, in the order and the bytes that the provider can keep in its cache. */
export function knowledge(root: string, topics: Topic[]): string {
  const part = (source: string, text: string) =>
    `<source name="${source}">\n${text.trim()}\n</source>`;
  return [
    ...topics.map(({ url, text }) => part(url, text)),
    part(
      "https://donotbuystraw.com/strawpaper",
      readFileSync(join(root, "site-pages", "strawpaper.md"), "utf8"),
    ),
    part(
      "https://donotbuystraw.com",
      siteQuestions(readFileSync(join(root, "site", "index.html"), "utf8")),
    ),
  ].join("\n\n");
}
