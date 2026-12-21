// The pieces the pages are made of.

import { ShortId, TestNetworkBadge } from "@scarecrow/ui";
import type { ReactNode } from "react";
import Link from "@/components/link";
import type { BlockSummary, ShareSummary } from "@/lib/chain";
import { count, many, moment, straw } from "@/lib/words";

/** An amount, never without the word that it is only a test. */
export function Straw({ wisps, badge = true }: { wisps: string; badge?: boolean }) {
  return (
    <span className="straw">
      {straw(wisps)} straw{badge && <TestNetworkBadge />}
    </span>
  );
}

/** For what only the node knows, while it does not answer. */
export const Away = () => (
  <span className="muted">Not known: the node is not answering</span>
);

export const BlockId = ({ id }: { id: string }) => (
  <ShortId id={id} href={`/block/${id}`} />
);
export const ShareId = ({ id }: { id: string }) => (
  <ShortId id={id} href={`/share/${id}`} />
);
export const TransactionId = ({ id }: { id: string }) => (
  <ShortId id={id} href={`/transaction/${id}`} />
);
export const Address = ({ address }: { address: string }) => (
  <ShortId id={address} href={`/address/${address}`} />
);

export const Time = ({ time, seconds }: { time: number; seconds?: boolean }) => (
  <time dateTime={new Date(time * 1000).toISOString()}>{moment(time, seconds)}</time>
);

export function Panel({
  title,
  note,
  children,
}: {
  title: ReactNode;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {note && <p className="note">{note}</p>}
      {children}
    </section>
  );
}

/** Names and values, one under the other. */
export function Facts({ facts }: { facts: [string, ReactNode][] }) {
  return (
    <dl className="facts">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Table({
  head,
  rows,
  empty,
}: {
  /** A name that begins with # heads a column of numbers. */
  head: string[];
  rows: { key: string; cells: ReactNode[] }[];
  empty: string;
}) {
  if (rows.length === 0) return <p className="muted">{empty}</p>;
  const numbers = head.map((name) => (name.startsWith("#") ? "number" : undefined));
  const names = head.map((name) => name.replace(/^#/, ""));
  return (
    // Wide tables scroll by themselves, also from the keyboard.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must take focus.
    <section className="scroll" aria-label="Table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {names.map((name, column) => (
              <th key={name} scope="col" className={numbers[column]}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, cells }) => (
            <tr key={key}>
              {names.map((name, column) => (
                <td key={name} className={numbers[column]}>
                  {cells[column]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function BlockTable({ blocks }: { blocks: BlockSummary[] }) {
  return (
    <Table
      head={["Height", "Block", "Time", "Miner", "#Transfers", "#Paid out, in straw"]}
      empty="No blocks yet."
      rows={blocks.map((block) => ({
        key: block.id,
        cells: [
          <Link key="height" href={`/block/${block.height}`}>
            {count(block.height)}
          </Link>,
          <BlockId key="id" id={block.id} />,
          <Time key="time" time={block.timestamp} />,
          <Address key="miner" address={block.miner} />,
          count(block.transactions),
          straw((BigInt(block.reward) + BigInt(block.fees)).toString()),
        ],
      }))}
    />
  );
}

/** Shares side by side, the newest last. A block stands out. */
export function ShareStrip({
  shares,
  current,
}: {
  shares: ShareSummary[];
  current?: string;
}) {
  return (
    <ol className="strip">
      {shares.map((share) => (
        <li key={share.id}>
          <Link
            href={`/share/${share.id}`}
            className={share.block_height === null ? "share" : "share is-block"}
            aria-current={share.id === current ? "true" : undefined}
            title={`Share ${count(share.height)}, ${moment(share.timestamp, true)}`}
          >
            <span className="share-name">
              {share.block_height === null ? "Share" : "Block"}
            </span>
            {count(share.block_height ?? share.height)}
            {share.uncles > 0 && (
              <span className="uncles">+{many(share.uncles, "uncle")}</span>
            )}
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function Title({ children, what }: { children: ReactNode; what?: ReactNode }) {
  return (
    <header className="title">
      <h1>{children}</h1>
      {what && <p>{what}</p>}
    </header>
  );
}
