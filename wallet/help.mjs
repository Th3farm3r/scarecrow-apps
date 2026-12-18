// Puts the website's documentation and the strawpaper into the wallet, so that
// they are there without a connection and always fit this version:
//
//   node help.mjs
//
// It runs before every build and type check, and writes src/help.generated.json,
// which is not kept in the repository. The same Markdown gives the same bytes.
//
// Only our own files go in, and the HTML holds only what this Markdown makes
// (test/help.test.mjs). A link to another page of the documentation stays inside
// the wallet. A link to the web names one of the pages the native side may open
// (src-tauri/src/pages.rs); any other address stops the build.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";

const docs = new URL("../site-pages/docs/", import.meta.url);
const out = new URL("src/help.generated.json", import.meta.url);

/** Every web address the documentation may link to, and its name in pages.rs. */
export const WEB = {
  "https://github.com/Th3farm3r/scarecrow": "node_source",
  "https://github.com/Th3farm3r/scarecrow/releases": "node_releases",
  "https://github.com/Th3farm3r/scarecrow/blob/main/docs/running-a-node.md":
    "running_a_node",
  "https://github.com/Th3farm3r/scarecrow-apps/releases": "releases",
  "https://discord.gg/Jk2wDAEn89": "discord",
};

const escaped = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const idOf = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const nameOf = (file) => file.replace(/^\d+-/, "").replace(/\.md$/, "");

export function build() {
  const files = readdirSync(docs)
    .filter((file) => file.endsWith(".md"))
    .sort();
  const names = new Set([...files.map(nameOf), "strawpaper"]);
  let sections = [];
  const marked = new Marked({
    gfm: true,
    renderer: {
      // The page's title is shown by the wallet itself.
      heading(token) {
        if (token.depth === 1) return "";
        const id = idOf(token.text);
        sections.push({ id, title: token.text });
        return `<h${token.depth} id="help-${id}">${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
      },
      link(token) {
        const inner = this.parser.parseInline(token.tokens);
        const inside = token.href.match(
          /^\/(?:docs\/?([a-z-]*)|(strawpaper))(?:#([a-z0-9-]+))?$/,
        );
        if (inside) {
          const page = inside[2] ?? (inside[1] || "start-here");
          if (!names.has(page))
            throw new Error(`a link to a page that is not there: ${token.href}`);
          const at = inside[3] ? ` data-at="${inside[3]}"` : "";
          return `<a href="#help" data-page="${page}"${at}>${inner}</a>`;
        }
        // An email address is written out, and opens nothing.
        if (token.href.startsWith("mailto:")) return inner;
        const web = WEB[token.href];
        if (!web)
          throw new Error(
            `a link to the web that the wallet may not open: ${token.href}`,
          );
        return `<a href="#help" data-web="${web}">${inner}</a>`;
      },
      table(token) {
        const row = (cells, tag) =>
          `<tr>${cells.map((cell) => `<${tag}>${this.parser.parseInline(cell.tokens)}</${tag}>`).join("")}</tr>\n`;
        const body = token.rows.map((cells) => row(cells, "td")).join("");
        return `<div class="scroll"><table>\n<thead>${row(token.header, "th")}</thead>\n<tbody>${body}</tbody></table></div>\n`;
      },
      code(token) {
        return `<pre><code>${escaped(token.text)}</code></pre>\n`;
      },
      // Markdown may hold HTML. Ours does not, and none gets in as HTML.
      html(token) {
        return escaped(token.text);
      },
      image(token) {
        return escaped(token.text);
      },
    },
  });
  const page = (name, markdown) => {
    sections = [];
    const html = marked.parse(markdown);
    const text = html
      .replace(/<[^>]+>/g, " ")
      .replace(/&[a-z0-9#]+;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return { name, title: markdown.match(/^# (.+)$/m)[1], html, sections, text };
  };
  const read = (file) => readFileSync(new URL(file, docs), "utf8");
  const pages = files.map((file) => page(nameOf(file), read(file)));
  pages.push(page("strawpaper", read("../strawpaper.md")));
  return pages;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pages = build();
  const json = `${JSON.stringify(pages)}\n`;
  writeFileSync(out, json);
  console.log(`help: ${pages.length} pages, ${json.length} bytes`);
}
