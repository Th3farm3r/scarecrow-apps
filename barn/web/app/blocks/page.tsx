import type { Metadata } from "next";
import Link from "@/components/link";
import { BlockTable, Panel, Title } from "@/components/parts";
import { blocks } from "@/lib/chain";

export const metadata: Metadata = { title: "Blocks" };

export default async function Blocks({
  searchParams,
}: {
  searchParams: Promise<{ below?: string | string[] }>;
}) {
  const { below } = await searchParams;
  const from =
    typeof below === "string" && /^\d{1,9}$/.test(below) ? Number(below) : undefined;
  const found = blocks(from);
  return (
    <main>
      <Title>Blocks</Title>
      <Panel
        title={
          from === undefined ? "The newest" : `Below ${from.toLocaleString("en-US")}`
        }
      >
        <BlockTable blocks={found.blocks} />
        <nav className="pages" aria-label="More blocks">
          {from !== undefined && <Link href="/blocks">Newest</Link>}
          {found.next_below !== null && (
            <Link href={`/blocks?below=${found.next_below}`}>Older</Link>
          )}
        </nav>
      </Panel>
    </main>
  );
}
