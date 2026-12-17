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
