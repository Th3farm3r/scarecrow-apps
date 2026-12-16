// Prints the licence texts of every library in the wallet's program: the Rust
// crates it is linked with, and the packages and fonts of its interface. Their
// licences ask for this. The order is fixed, so the output is the same on
// each build.
//
//   node wallet/release/licences.mjs <Rust target>
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const target = process.argv[2];
const root = fileURLToPath(new URL("../..", import.meta.url));
const run = (program, args, shell = false) =>
  execFileSync(program, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    shell,
  });

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const NAMES = /^(licen|copying|notice|copyright|ofl)/i;
const ENDINGS = /(^[^.]*|\.(md|txt|mit|apache)|-(mit|apache)[^.]*)$/i;
const seen = new Map();

function* licenceFiles(folder, below = "") {
  for (const entry of readdirSync(join(folder, below), { withFileTypes: true })) {
    const path = below ? `${below}/${entry.name}` : entry.name;
    if (entry.isDirectory() && entry.name !== "node_modules") {
      yield* licenceFiles(folder, path);
    } else if (entry.isFile() && NAMES.test(entry.name) && ENDINGS.test(entry.name)) {
      yield path;
    }
  }
}

function section(name, licence, folder) {
  console.log(`${"=".repeat(78)}\n${name}\nLicence: ${licence}`);
  const files = existsSync(folder) ? [...licenceFiles(folder)].sort(compare) : [];
  for (const file of files) {
    const text = readFileSync(join(folder, file), "utf8").replaceAll("\r\n", "\n").trim();
    const first = seen.get(text);
    if (first) console.log(`\n--- ${file}: the same text as under ${first}`);
    else console.log(`\n--- ${file}\n\n${text}`);
    seen.set(text, first ?? name);
  }
  console.log();
  if (files.length === 0) console.error(`no licence file in ${name}`);
}

console.log("The Scarecrow wallet contains the libraries below.\n");

const { packages } = JSON.parse(
  run("cargo", [
    "metadata",
    "--frozen",
    "--format-version=1",
    `--filter-platform=${target}`,
  ]),
);
const linked = new Set(
  run("cargo", [
    "tree",
    "--frozen",
    "--prefix=none",
    "--no-dedupe",
    "--edges=normal",
    "--format={p}",
    `--target=${target}`,
    "--package=scarecrow-wallet",
  ])
    .split(/\r?\n/)
    .map((line) => line.split(" ").slice(0, 2).join(" ").replace(" v", " ")),
);
for (const one of packages
  .filter((one) => one.source && linked.has(`${one.name} ${one.version}`))
  .sort((a, b) => compare(a.name, b.name) || compare(a.version, b.version))) {
  section(`${one.name} ${one.version}`, one.license, dirname(one.manifest_path));
}

// On Windows pnpm is a script, which only a shell can start.
const scripts = JSON.parse(
  run(
    "pnpm",
    ["--filter", "@scarecrow/wallet", "licenses", "list", "--prod", "--json"],
    process.platform === "win32",
  ),
);
for (const one of Object.values(scripts)
  .flat()
  .sort((a, b) => compare(a.name, b.name))) {
  section(`${one.name} ${one.versions.join(", ")}`, one.license, one.paths[0]);
}

section(
  "Rokkitt, Libre Franklin and IBM Plex Mono",
  "OFL-1.1",
  join(root, "ui", "fonts"),
);
