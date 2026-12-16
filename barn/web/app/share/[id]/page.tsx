import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  Address,
  BlockId,
  Facts,
  Panel,
  ShareId,
  Table,
  Time,
  Title,
} from "@/components/parts";
import { share } from "@/lib/chain";
import { count } from "@/lib/words";

export const metadata: Metadata = { title: "Share" };

export default async function Share({ params }: { params: Promise<{ id: string }> }) {
  const found = share((await params).id);
  if (!found) notFound();
  return (
    <main>
      <Title what={<Time time={found.timestamp} seconds />}>
        {found.uncle_of ? "Uncle share" : "Share"} {count(found.share_height)}
      </Title>
      <Panel title="Header">
        <Facts
          facts={[
            ["Share ID", <ShareId key="" id={found.id} />],
            [
              "The block it became",
              found.became_block === null ? (
                "None. It is a share only."
              ) : (
                <BlockId key="" id={found.id} />
              ),
            ],
            ...(found.uncle_of
              ? ([
                  ["Included as an uncle by", <ShareId key="" id={found.uncle_of} />],
                ] as [string, React.ReactNode][])
              : []),
            [
              "Share before",
              found.share_height > 0 ? <ShareId key="" id={found.prev_share} /> : "None",
            ],
            ["Found by", <Address key="" address={found.miner} />],
            ["Share difficulty", count(found.share_difficulty)],
            ["Nonce", count(found.nonce)],
            ["Block commitment", <code key="">{found.block_commitment}</code>],
          ]}
        />
      </Panel>
      <Panel
        title="Block candidate"
        note="The block its miner was working on. It became a block only if the share also met the block difficulty."
      >
        <Facts
          facts={[
            ["Height", count(found.block_height)],
            [
              "Built on",
              found.block_height > 0 ? (
                <BlockId key="" id={found.prev_block} />
              ) : (
                "Nothing"
              ),
            ],
            ["Block difficulty", count(found.block_difficulty)],
            ["Transaction root", <code key="">{found.tx_root}</code>],
            ["State root", <code key="">{found.state_root}</code>],
          ]}
        />
      </Panel>
      <Panel
        title="Uncles"
        note="Shares that came a moment too late for the chain. This share includes them, so their miners are still paid."
      >
        <Table
          head={["Share", "#Share height", "Miner"]}
          empty="This share includes no uncles."
          rows={found.uncles.map((uncle) => ({
            key: uncle.id,
            cells: [
              <ShareId key="id" id={uncle.id} />,
              count(uncle.share_height),
              <Address key="miner" address={uncle.miner} />,
            ],
          }))}
        />
      </Panel>
    </main>
  );
}
