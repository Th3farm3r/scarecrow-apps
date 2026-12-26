import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "@/components/link";
import {
  Address,
  BlockId,
  Facts,
  Panel,
  ShareId,
  ShareStrip,
  Straw,
  Table,
  Time,
  Title,
  TransactionId,
} from "@/components/parts";
import { block } from "@/lib/chain";
import { count, many, straw } from "@/lib/words";

type Props = { params: Promise<{ reference: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { reference } = await params;
  return { title: /^\d+$/.test(reference) ? `Block ${reference}` : "Block" };
}

/** More payouts than this are folded away. */
const SHOWN = 25;

export default async function Block({ params }: Props) {
  const found = block((await params).reference);
  if (!found) notFound();
  const payouts = found.payouts.map(({ miner, amount }) => ({
    key: miner,
    cells: [<Address key="" address={miner} />, straw(amount)],
  }));
  const head = ["Miner", "#Straw"];
  return (
    <main>
      <Title what={<Time time={found.timestamp} seconds />}>
        Block {count(found.height)}
      </Title>
      <nav className="pages" aria-label="Neighbours">
        {found.height > 0 && (
          <Link href={`/block/${found.height - 1}`}>Block {count(found.height - 1)}</Link>
        )}
        {found.confirmations > 1 && (
          <Link href={`/block/${found.height + 1}`}>Block {count(found.height + 1)}</Link>
        )}
      </nav>
      <Panel title="Header">
        <Facts
          facts={[
            ["Block ID", <BlockId key="" id={found.id} />],
            [
              "Block before",
              found.height > 0 ? <BlockId key="" id={found.previous} /> : "None",
            ],
            ["Confirmations", count(found.confirmations)],
            ["Found by", <Address key="" address={found.miner} />],
            ["Block difficulty", count(found.block_difficulty)],
            ["Transaction root", <code key="">{found.tx_root}</code>],
            ["State root", <code key="">{found.state_root}</code>],
          ]}
        />
      </Panel>
      <Panel
        title="Its share, and the share chain around it"
        note="Every block is also a share. The shares before it decide who is paid."
      >
        <Facts
          facts={[
            ["Share", <ShareId key="" id={found.id} />],
            ["Share height", count(found.share_height)],
            ["Share difficulty", count(found.share_difficulty)],
            ["Nonce", count(found.nonce)],
          ]}
        />
        <ShareStrip shares={found.shares_around} current={found.id} />
      </Panel>
      <Panel title="Transactions">
        <Table
          head={["Transaction", "From", "To", "#Straw", "#Fee"]}
          empty="This block has no transactions."
          rows={found.transactions.map((row) => ({
            key: row.id,
            cells: [
              <TransactionId key="id" id={row.id} />,
              <Address key="from" address={row.sender} />,
              <Address key="to" address={row.recipient} />,
              straw(row.amount),
              straw(row.fee),
            ],
          }))}
        />
      </Panel>
      <Panel
        title="What it paid"
        note={`Payouts unlock at block ${count(found.unlocks_at_height)}. The treasury's part is not locked.`}
      >
        <Facts
          facts={[
            ["New straw", <Straw key="" wisps={found.reward} />],
            ["Fees", <Straw key="" wisps={found.fees} />],
            ["To the treasury", <Straw key="" wisps={found.treasury} />],
            ["Burned", <Straw key="" wisps={found.burned} />],
          ]}
        />
        <Table head={head} rows={payouts.slice(0, SHOWN)} empty="It paid no miner." />
        {payouts.length > SHOWN && (
          <details>
            <summary>{many(payouts.length - SHOWN, "more miner")}</summary>
            <Table head={head} rows={payouts.slice(SHOWN)} empty="" />
          </details>
        )}
      </Panel>
    </main>
  );
}
