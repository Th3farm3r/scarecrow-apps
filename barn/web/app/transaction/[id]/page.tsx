import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "@/components/link";
import { Address, Facts, Panel, Straw, Title, TransactionId } from "@/components/parts";
import { transaction } from "@/lib/chain";
import { count, many } from "@/lib/words";

export const metadata: Metadata = { title: "Transaction" };

export default async function Transaction({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const found = await transaction((await params).id);
  if (!found) notFound();
  return (
    <main>
      <Title>Transaction</Title>
      <Panel title="Status">
        {found.status === "pool" ? (
          <p>It waits to be included in a block.</p>
        ) : (
          <p>
            In{" "}
            <Link href={`/block/${found.block_height}`}>
              block {count(found.block_height)}
            </Link>
            , with {many(found.confirmations, "confirmation")}.
          </p>
        )}
      </Panel>
      <Panel title="Transfer">
        <Facts
          facts={[
            ["Amount", <Straw key="" wisps={found.amount} />],
            ["From", <Address key="" address={found.sender} />],
            ["To", <Address key="" address={found.recipient} />],
            ["Fee", <Straw key="" wisps={found.fee} />],
            ["Transaction ID", <TransactionId key="" id={found.id} />],
            ["Nonce", count(found.nonce)],
            ["Size", `${count(found.size)} bytes`],
          ]}
        />
      </Panel>
    </main>
  );
}
