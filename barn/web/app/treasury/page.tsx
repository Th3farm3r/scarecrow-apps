import type { Metadata } from "next";
import { IncomeChart } from "@/components/charts";
import { Address, Away, Facts, Panel, Straw, Table, Title } from "@/components/parts";
import { treasury } from "@/lib/chain";
import { count, straw } from "@/lib/words";

export const metadata: Metadata = { title: "Treasury" };

export default async function Treasury() {
  const found = await treasury();
  return (
    <main>
      <Title what="The Scarecrow's savings. It receives a tenth of every block's new straw and half of its fees.">
        Treasury
      </Title>
      <Panel title="Balance">
        <Facts
          facts={[
            [
              "Balance",
              found.balance === null ? (
                <Away key="" />
              ) : (
                <Straw key="" wisps={found.balance} />
              ),
            ],
            ["Address", <Address key="" address={found.address} />],
          ]}
        />
      </Panel>
      <Panel title="Daily income, in straw">
        <IncomeChart days={found.daily_income.toReversed()} />
        <Table
          head={["Day, in UTC", "#Blocks", "#Straw"]}
          empty="No income yet."
          rows={found.daily_income.map((day) => ({
            key: day.day,
            cells: [day.day, count(day.blocks), straw(day.amount)],
          }))}
        />
      </Panel>
    </main>
  );
}
