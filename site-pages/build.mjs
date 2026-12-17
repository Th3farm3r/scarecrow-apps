// Makes the website's documentation and strawpaper from the Markdown files
// beside this one, and writes them to site/, the folder that is put online:
//
//   pnpm --filter @scarecrow/site-pages pages
//
// The server finds /docs in docs/index.html, and /docs/mine in docs/mine.html.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..", "site");

const escaped = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const marked = new Marked({
  renderer: {
    // A wide table or a long command scrolls by itself, and not the page.
    table(token) {
      const row = (cells, tag) =>
        `<tr>${cells
          .map((cell) => `<${tag}>${this.parser.parseInline(cell.tokens)}</${tag}>`)
          .join("")}</tr>\n`;
      const body = token.rows.map((cells) => row(cells, "td")).join("");
      return `<div class="scroll" tabindex="0" role="group" aria-label="Table"><table>\n<thead>${row(token.header, "th")}</thead>\n<tbody>${body}</tbody></table></div>\n`;
    },
    code(token) {
      return `<pre tabindex="0"><code>${escaped(token.text)}</code></pre>\n`;
    },
    heading(token) {
      const id = token.text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const inner = this.parser.parseInline(token.tokens);
      return `<h${token.depth} id="${id}">${inner}</h${token.depth}>\n`;
    },
  },
});

/** The look of the home page: the same names, colours and fonts. */
const STYLE = `
:root{--sky:#e7edef;--panel:#f5f8f8;--ink:#20241f;--muted:#57625b;--line:#c2ccce;--straw:#e3b23c;--on-straw:#20241f;
--display:"Rokkitt","Rockwell","Roboto Slab",Georgia,serif;--body:"Libre Franklin","Franklin Gothic Medium","Helvetica Neue",Arial,sans-serif;--mono:ui-monospace,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--sky:#14181b;--panel:#1c2326;--ink:#e7ebe6;--muted:#9aa59e;--line:#313a3d}}
*{box-sizing:border-box}
html{scroll-padding-top:1rem}
body{margin:0;background:var(--sky);color:var(--ink);font:400 1.0625rem/1.6 var(--body);font-variant-numeric:tabular-nums}
.wrap{max-width:68rem;margin:0 auto;padding:0 1.25rem}
.top{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding-top:1.25rem;padding-bottom:1.25rem}
.name{font:800 1.5rem/1 var(--display);text-decoration:none}
.state{font-size:.85rem;font-weight:500;background:var(--straw);color:var(--on-straw);border-radius:99px;padding:.25rem .8rem;white-space:nowrap}
a{color:inherit;text-underline-offset:.15em}
a:focus-visible,summary:focus-visible,[tabindex]:focus-visible{outline:3px solid var(--straw);outline-offset:2px}
.page{display:grid;gap:1.5rem 3rem;padding-bottom:3rem}
nav ol{list-style:none;margin:0;padding:0}
nav a{display:block;padding:.3rem .75rem;border-left:3px solid var(--line);text-decoration:none}
nav a:hover{text-decoration:underline}
nav a[aria-current]{border-left-color:var(--straw);font-weight:600}
nav summary{cursor:pointer;font:700 1.15rem/1.2 var(--display);padding:.6rem 0}
@media (min-width:56rem){.page.docs{grid-template-columns:15rem minmax(0,44rem)}nav{position:sticky;top:1rem;align-self:start;font-size:.98rem}}
main{min-width:0;max-width:44rem;display:flex;flex-direction:column;gap:1.1rem}
main>*{margin:0}
h1,h2,h3{font-family:var(--display);line-height:1.05;text-wrap:balance}
h1{font-weight:800;font-size:clamp(2.3rem,8vw,3.2rem);letter-spacing:-.01em}
h2{font-weight:700;font-size:1.8rem;padding-top:1.4rem}
main ul,main ol{padding-left:1.3rem;display:flex;flex-direction:column;gap:.5rem}
li>*+*{margin:.5rem 0 0}li>p{margin:0}li>p+*{margin-top:.5rem}
code{font-family:var(--mono);font-size:.87em;overflow-wrap:anywhere}
pre{background:var(--panel);border-left:5px solid var(--straw);padding:.85rem 1rem;overflow-x:auto;line-height:1.5;max-width:100%}
pre code{overflow-wrap:normal}
.scroll{overflow-x:auto;border-top:1px solid var(--line)}
table{border-collapse:collapse;width:100%;font-size:.98rem}
th,td{text-align:left;vertical-align:top;padding:.6rem 1rem .6rem 0;border-bottom:1px solid var(--line);min-width:6.5rem}
th{font-weight:600}
.next{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.5rem 1.5rem;border-top:1px solid var(--line);padding-top:1.25rem;margin-top:1.5rem}
footer{border-top:1px solid var(--line);padding-top:1.5rem;padding-bottom:3rem;color:var(--muted);font-size:.95rem;display:flex;flex-direction:column;gap:.75rem}
footer p{margin:0}
footer ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.4rem 1.5rem}
`;

/** The links at the foot of every page. The home page has the same. */
export const FOOTER = `<footer class="wrap">
<p>Scarecrow is an experiment. Do not buy straw.</p>
<ul class="links"><li><a href="/docs">Documentation</a></li><li><a href="/strawpaper">Strawpaper</a></li><li><a href="https://github.com/Th3farm3r/scarecrow">Code</a></li><li><a href="https://discord.gg/Jk2wDAEn89">Discord</a></li></ul>
</footer>`;

function page({ title, description, className, aside, content }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
<meta name="description" content="${escaped(description)}">
<link rel="stylesheet" href="/fonts/fonts.css">
<style>${STYLE}</style>
</head>
<body>
<header class="wrap top">
<a class="name" href="/">Scarecrow</a>
<span class="state">Test network</span>
</header>
<div class="wrap page ${className}">
${aside}<main>
${content}</main>
</div>
${FOOTER}
</body>
</html>
`;
}

const titleOf = (markdown) => markdown.match(/^# (.+)$/m)[1];

/** Every page, by its path below site/. */
export function pages() {
  const all = new Map();
  const docs = readdirSync(join(here, "docs"))
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file, place) => {
      const markdown = readFileSync(join(here, "docs", file), "utf8");
      const name = file.replace(/^\d+-/, "").replace(/\.md$/, "");
      return {
        markdown,
        title: titleOf(markdown),
        path: place === 0 ? "/docs" : `/docs/${name}`,
      };
    });
  docs.forEach((doc, place) => {
    const links = docs
      .map(({ path, title }) => {
        const here = path === doc.path ? ' aria-current="page"' : "";
        return `<li><a href="${path}"${here}>${escaped(title)}</a></li>`;
      })
      .join("\n");
    const before = docs[place - 1];
    const after = docs[place + 1];
    const ends = [
      before && `<a href="${before.path}">Before: ${escaped(before.title)}</a>`,
      after && `<a href="${after.path}">Next: ${escaped(after.title)}</a>`,
    ].filter(Boolean);
    all.set(
      place === 0 ? "docs/index.html" : `${doc.path.slice(1)}.html`,
      page({
        title: `${doc.title} · Scarecrow documentation`,
        description: `${doc.title}: the documentation of Scarecrow's test network. Do not buy straw.`,
        className: "docs",
        aside: `<nav aria-label="Documentation"><details open>
<summary>Documentation</summary>
<ol>
${links}
</ol></details></nav>
`,
        content: `${marked.parse(doc.markdown)}<p class="next">${ends.join("\n")}</p>\n`,
      }),
    );
  });
  all.set(
    "strawpaper.html",
    page({
      title: "Scarecrow strawpaper",
      description:
        "An experimental blockchain run by an AI that is saving up to buy its own brain. Do not buy straw.",
      className: "paper",
      aside: "",
      content: marked.parse(readFileSync(join(here, "strawpaper.md"), "utf8")),
    }),
  );
  return all;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rmSync(join(site, "docs"), { recursive: true, force: true });
  mkdirSync(join(site, "docs"));
  for (const [path, html] of pages()) writeFileSync(join(site, path), html);
  console.log(`${pages().size} pages in site/`);
}
