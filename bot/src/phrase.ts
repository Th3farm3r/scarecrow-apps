// Finds a recovery phrase that somebody posted.
import { wordlist } from "@scure/bip39/wordlists/english.js";

const WORDS = new Set(wordlist);
/** The shortest recovery phrase there is. */
const SHORTEST = 12;

/** Whether 12 or more words of the list for recovery phrases follow each other. */
export function holdsPhrase(text: string): boolean {
  let run = 0;
  // Numbers and signs between the words do not matter: people number them.
  for (const word of text.toLowerCase().split(/[^\p{L}]+/u)) {
    if (word === "") continue;
    run = WORDS.has(word) ? run + 1 : 0;
    if (run >= SHORTEST) return true;
  }
  return false;
}

/**
 * The text with each run of 12 or more list words, and what stands between
 * them, put out of sight: for the log and the model, which must never see a
 * phrase (Q90).
 */
export function hidePhrase(text: string): string {
  // Words and what separates them, by turns: words at even places.
  const parts = text.split(/([^\p{L}]+)/u);
  const isWord = (index: number) => WORDS.has((parts[index] ?? "").toLowerCase());
  let result = "";
  let index = 0;
  while (index < parts.length) {
    // A run of list words, with empty words (at the ends) counted as nothing.
    let end = index;
    let count = 0;
    while (end < parts.length && (isWord(end) || parts[end] === "")) {
      if (parts[end] !== "") count += 1;
      end += 2;
    }
    if (count >= SHORTEST) {
      result += "[a recovery phrase]";
      // The separator after the run stays.
      index = end - 1;
      continue;
    }
    result += parts[index] ?? "";
    if (index + 1 < parts.length) result += parts[index + 1] ?? "";
    index += 2;
  }
  return result;
}
