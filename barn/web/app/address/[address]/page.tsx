import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import Link from "@/components/link";
import {
  Address,
  Away,
  Facts,
  Panel,
  Straw,
  Table,
  Time,
  Title,
  TransactionId,
} from "@/components/parts";
import { type Activity, address, KINDS, type Kind, WINDOW } from "@/lib/chain";
import { count, percent, straw } from "@/lib/words";

export const metadata: Metadata = { title: "Address" };

const NAMES: Record<Activity["kind"], string> = {
  sent: "Sent",
  received: "Received",
  payout: "Mining payout, locked",
  release: "Unlocked",
  treasury: "Treasury income",
};

const FILTERS: [Kind | undefined, string][] = [
  [undefined, "All"],
  ["transfers", "Transfers"],
  ["payouts", "Mining payouts"],
  ["unlocks", "Unlocks"],
];

const one = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined;

export default async function AddressPage({
  params,
  searchParams,
}: {
  params: Promise<{ address: string }>;
  searchParams: Promise<{ page?: string | string[]; show?: string | string[] }>;
}) {
  const { address: text } = await params;
  const query = await searchParams;
  const show = one(query.show);
  const kind = show && Object.hasOwn(KINDS, show) ? (show as Kind) : undefined;
  const asked = one(query.page);
  const page = asked && /^[1-9]\d{0,6}$/.test(asked) ? Number(asked) : 1;
  const found = await address(text, page, kind);
  if (!found) notFound();

  const link = (to: Kind | undefined, at: number) => {
    const options = new URLSearchParams();
    if (to) options.set("show", to);
    if (at > 1) options.set("page", String(at));
    const tail = options.toString();
    return `/address/${found.address}${tail && `?${tail}`}`;
  };
  const locked = (found.locked ?? []).reduce(
    (sum, { amount }) => sum + BigInt(amount),
    0n,
  );
  const balances: [string, ReactNode][] =
    found.balance === null
      ? [["Balance", <Away key="" />]]
      : [
          ["Spendable", <Straw key="" wisps={found.balance} />],
          ["Locked", <Straw key="" wisps={locked.toString()} />],
        ];
  return (
    <main>
      <Title what={<code>{found.address}</code>}>
        {found.is_treasury ? "The treasury's address" : "Address"}
      </Title>
      <Panel title="Balance">
        <Facts facts={balances} />
        {found.locked && found.locked.length > 0 && (
          <Table
            head={["Unlocks at block", "#Straw"]}
            empty=""
            rows={found.locked.map(({ unlocks_at_height, amount }) => ({
              key: String(unlocks_at_height),
              cells: [count(unlocks_at_height), straw(amount)],
            }))}
          />
        )}
      </Panel>
      <Panel
        title="In the payout window"
        note={`The last ${count(WINDOW)} shares, about 6 hours of them, decide how each block's reward is divided.`}
      >
        <Facts
          facts={[
            ["Shares found", count(found.window.shares)],
            [
              "Part of the work",
              found.window.part === null ? <Away key="" /> : percent(found.window.part),
            ],
            [
              "Would receive from the next block",
              found.window.next_block_payout === null ? (
                <Away key="" />
              ) : (
                <Straw key="" wisps={found.window.next_block_payout} />
              ),
            ],
          ]}
        />
      </Panel>
      <Panel title="Activity">
        <nav className="filters" aria-label="Show">
          {FILTERS.map(([to, name]) => (
            <Link
              key={name}
              href={link(to, 1)}
              aria-current={to === kind ? "page" : undefined}
            >
              {name}
            </Link>
          ))}
        </nav>
        <Table
          head={["Block", "Time", "What", "#Straw", "#Fee", "With", "Transaction"]}
          empty="Nothing here."
          rows={found.activity.map((row, index) => ({
            key: `${row.block_height} ${row.kind} ${row.transaction_id} ${index}`,
            cells: [
              <Link key="block" href={`/block/${row.block_height}`}>
                {count(row.block_height)}
              </Link>,
              <Time key="time" time={row.timestamp} />,
              NAMES[row.kind],
              `${row.kind === "sent" ? "−" : ""}${straw(row.amount)}`,
              row.kind === "sent" ? straw(row.fee) : "",
              row.counterparty && <Address key="with" address={row.counterparty} />,
              row.transaction_id && <TransactionId key="id" id={row.transaction_id} />,
            ],
          }))}
        />
        <nav className="pages" aria-label="More activity">
          {page > 1 && <Link href={link(kind, page - 1)}>Newer</Link>}
          {found.more && <Link href={link(kind, page + 1)}>Older</Link>}
        </nav>
        {page > 1 && <p className="muted">Page {count(page)}</p>}
      </Panel>
    </main>
  );
}
