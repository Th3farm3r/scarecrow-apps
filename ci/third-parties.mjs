// Finds URLs to third parties in what a browser or the wallet's window loads.
//
// A bundle may hold a URL that is never requested, such as the name of an XML
// namespace or a link inside an error message. Those are named below, one by
// one. Everything else fails the check.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const NEVER_REQUESTED = [
  // Names of XML namespaces, not addresses.
  "http://www.w3.org/1998/Math/MathML",
  "http://www.w3.org/1999/xlink",
  "http://www.w3.org/2000/svg",
  "http://www.w3.org/XML/1998/namespace",
  // Help links in the text of errors React and Next.js throw.
  "https://react.dev/errors/",
  "https://nextjs.org/docs/",
  // The copyright note of the polyfills Next.js ships for old browsers.
  "https://github.com/zloirock/core-js",
];

const OURS = /^(https?:)?\/\/(127\.0\.0\.1|localhost|ipc\.localhost)([:/]|$)/;
const URLS = /(?:(?:https?|wss?):)?\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}[^\s"'`<>()\\]*/gi;
const LOADED =
  /(?:src|srcset|action|data|poster)\s*=\s*["']?\s*((?:https?:)?\/\/[^\s"'>]+)/gi;

/** The URLs to third parties in `text`. */
export function thirdParties(text) {
  const loaded = [...text.matchAll(LOADED)].map((match) => match[1]);
  const named = (text.match(URLS) ?? []).filter(
    (url) => !NEVER_REQUESTED.some((known) => url.startsWith(known)),
  );
  return [...new Set([...loaded, ...named])].filter((url) => !OURS.test(url));
}

/** The text files under `folder`. Fonts and pictures are left out. */
function textFiles(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .filter((entry) => /\.(html|css|m?js|json|svg|txt|rsc|map)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

function main(folders) {
  let failed = folders.length === 0;
  for (const folder of folders) {
    const files = textFiles(folder);
    if (files.length === 0) {
      console.error(`${folder}: nothing to check. Build first.`);
      failed = true;
    }
    for (const file of files) {
      for (const url of thirdParties(readFileSync(file, "utf8"))) {
        console.error(`${file}: ${url}`);
        failed = true;
      }
    }
    console.log(`${folder}: ${files.length} files checked`);
  }
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
