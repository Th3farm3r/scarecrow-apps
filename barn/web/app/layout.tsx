import "@scarecrow/ui/styles.css";
import "./barn.css";
import { TestNetworkBadge } from "@scarecrow/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { Live } from "@/components/Live";
import Link from "@/components/link";
import { THEME_SCRIPT, ThemeButton } from "@/components/ThemeButton";
import { NoRecords } from "@/lib/database";
import { warnings } from "@/lib/warnings";
import { LEVEL_NAMES, standingWords } from "@/lib/words";

// Every page shows the chain as it is when it is asked for.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "The Barn", template: "%s · The Barn" },
  description:
    "The block explorer of Scarecrow, an experimental blockchain. Test network: its coins have no value.",
};

/** The strongest warning that stands, on every page. A notice is on The field only. */
function Banner() {
  const strongest = warnings().standing[0];
  if (!strongest || strongest.level === "notice") return null;
  const words = standingWords(strongest);
  return (
    <aside className={`banner banner-${strongest.level}`} aria-label="Hashrate warning">
      <p>
        <strong>{LEVEL_NAMES[strongest.level]}.</strong> {words.measured} {words.means}{" "}
        <Link href="/field">See The field</Link>
      </p>
    </aside>
  );
}

function Nothing() {
  return (
    <main>
      <h1>The Barn is filling its records</h1>
      <p>It has no blocks yet. Try again in a minute.</p>
    </main>
  );
}

export default async function Layout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  let banner: ReactNode;
  let ready = true;
  try {
    banner = Banner();
  } catch (error) {
    if (!(error instanceof NoRecords)) throw error;
    ready = false;
  }
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          suppressHydrationWarning
          // biome-ignore lint/security/noDangerouslySetInnerHtml: our own constant text.
          dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
        />
      </head>
      <body>
        <a className="skip" href="#content">
          Skip to the content
        </a>
        <header className="top">
          <div className="wide">
            <Link href="/" className="name">
              The Barn
            </Link>
            <TestNetworkBadge />
            <nav aria-label="Pages">
              <Link href="/blocks">Blocks</Link>
              <Link href="/field">The field</Link>
              <Link href="/treasury">Treasury</Link>
            </nav>
            <search>
              <form action="/search">
                <input
                  type="search"
                  name="q"
                  aria-label="Search"
                  placeholder="Height, ID or address"
                  required
                />
                <button type="submit">Search</button>
              </form>
            </search>
          </div>
        </header>
        {banner}
        <div id="content" className="wide content">
          {ready ? children : <Nothing />}
        </div>
        <footer className="foot">
          <div className="wide">
            <p className="do-not">Do not buy straw.</p>
            <p>
              This is a test network. Its coins have no value, and it may be reset at any
              time.
            </p>
            <p>
              The Barn keeps no logs of visitors. Cloudflare, which carries its traffic,
              may.
            </p>
            <p className="foot-tools">
              <Live />
              <ThemeButton />
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
