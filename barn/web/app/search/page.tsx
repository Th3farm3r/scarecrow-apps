import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Title } from "@/components/parts";
import { search } from "@/lib/chain";

export const metadata: Metadata = { title: "Search" };

export default async function Search({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { q } = await searchParams;
  const text = typeof q === "string" ? q.trim().slice(0, 200) : "";
  const path = text && (await search(text));
  if (path) redirect(path);
  return (
    <main>
      <Title>{text ? "Nothing found" : "Search"}</Title>
      {text && (
        <p>
          The Barn knows nothing called <code>{text}</code>. A block or share from a
          branch that lost is not kept.
        </p>
      )}
      <p>
        Type a block height, the ID of a block, share or transaction, or an address. IDs
        have 64 letters and digits. Addresses on the test network begin with{" "}
        <code>tscrw1</code>.
      </p>
    </main>
  );
}
