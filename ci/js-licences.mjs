// Fails if a JavaScript package has a licence that is not on the list.
// Reads `pnpm -r licenses list --json` from standard input.
import { text } from "node:stream/consumers";

const ALLOWED = [
  "MIT",
  "Apache-2.0",
  "ISC",
  "BSD-3-Clause",
  "MIT OR Apache-2.0",
  "Apache-2.0 OR MIT",
  // tslib and fast-sha256, which the bot's libraries use. Both ask for nothing.
  "0BSD",
  "Unlicense",
  // lightningcss: Vite minifies styles with it. It is not in what is built.
  "MPL-2.0",
  // caniuse-lite: data on browsers, used when Next.js builds.
  "CC-BY-4.0",
];

const found = Object.entries(JSON.parse(await text(process.stdin)));
const refused = found.filter(([licence]) => !ALLOWED.includes(licence));
for (const [licence, packages] of refused) {
  console.error(`${licence}: ${packages.map((p) => p.name).join(", ")}`);
}
console.log(`${found.flatMap(([, packages]) => packages).length} packages checked`);
process.exitCode = refused.length > 0 || found.length === 0 ? 1 : 0;
