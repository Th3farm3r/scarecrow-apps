import Link from "@/components/link";
import {
  Away,
  BlockTable,
  Facts,
  Panel,
  ShareStrip,
  Straw,
  Table,
  Time,
} from "@/components/parts";
import { status } from "@/lib/chain";
import { count, hashrate, span } from "@/lib/words";

export default async function Home() {
  const now = await status();
  return (
    <main>
      <header className="title home">
        <h1>
          <span className="over">Block height</span>
          <Link href={`/block/${now.height}`} className="height">
            {count(now.height)}
          </Link>
        </h1>
        <p>
          The public record of the Scarecrow test network. The newest share was found at{" "}
          <Time time={now.last_share_at} seconds />.
          {now.node_syncing && " The Barn's node is still catching up with the network."}
        </p>
      </header>
      <Panel title="The network">
        <Facts
          facts={[
            [
              "Hashrate, estimated",
              now.hashrate === null ? "Not enough shares yet" : hashrate(now.hashrate),
            ],
            [
              "Average block time, last day",
              now.average_block_time === null
                ? "Not enough blocks yet"
                : span(now.average_block_time),
            ],
            ["Miners, last day", count(now.miners_last_day)],
            [
              "Block difficulty",
              now.block_difficulty === null ? (
                <Away key="" />
              ) : (
                count(now.block_difficulty)
              ),
            ],
            [
              "Share difficulty",
              now.share_difficulty === null ? (
                <Away key="" />
              ) : (
                count(now.share_difficulty)
              ),
            ],
            ["Straw issued so far", <Straw key="" wisps={now.issued} />],
            ["Straw burned, last day", <Straw key="" wisps={now.burned_last_day} />],
            [
              "Treasury",
              now.treasury_balance === null ? (
                <Away key="" />
              ) : (
                <Straw key="" wisps={now.treasury_balance} />
              ),
            ],
          ]}
        />
      </Panel>
      <Panel
        title="New shares"
        note="Miners find a share about every 10 seconds. About one in twelve is also a block."
      >
        <ShareStrip shares={now.latest_shares.slice(0, 24).reverse()} />
      </Panel>
      <Panel title="Latest blocks">
        <BlockTable blocks={now.latest_blocks} />
        <p>
          <Link href="/blocks">All blocks</Link>
        </p>
      </Panel>
      {now.peer_versions && (
        <Panel
          title="Versions in use"
          note="What the nodes connected to the Barn's node say they run, as seen by one seed. Nodes, not hashrate."
        >
          <Table
            head={["Version", "#Nodes"]}
            empty="No node is connected."
            rows={Object.entries(now.peer_versions).map(([version, nodes]) => ({
              key: version,
              cells: [version, count(nodes)],
            }))}
          />
        </Panel>
      )}
    </main>
  );
}
