import type { Metadata } from "next";
import { PartChart } from "@/components/charts";
import {
  Address,
  Away,
  BlockId,
  Facts,
  Panel,
  Table,
  Time,
  Title,
} from "@/components/parts";
import { field } from "@/lib/chain";
import { warnings } from "@/lib/warnings";
import {
  count,
  LEVEL_NAMES,
  many,
  moment,
  peakWords,
  percent,
  standingWords,
} from "@/lib/words";

export const metadata: Metadata = { title: "The field" };

/** More miners than this are folded away. */
const SHOWN = 25;

export default async function Field() {
  const spread = await field();
  const { standing, history, reorganizations, not_measured } = warnings();
  // Until a miner's part can be measured, no warning standing says nothing.
  const unmeasured = new Set(not_measured.map(({ cause }) => cause));
  const miners = (spread.miners ?? []).map(({ address, part }) => ({
    key: address,
    cells: [
      <Address key="miner" address={address} />,
      <span key="bar" className="part" aria-hidden="true">
        <span style={{ width: percent(part) }} />
      </span>,
      percent(part),
    ],
  }));
  const head = ["Miner", "Part", "#Of the work"];
  // The strongest level of each cause says it all.
  const strongest = standing.filter(
    (warning, index) =>
      standing.findIndex((other) => other.cause === warning.cause) === index,
  );
  return (
    <main>
      <Title what="How mining is spread, and whether anyone has too much of it.">
        The field
      </Title>
      <Panel title="Hashrate warnings">
        {strongest.length === 0 && !unmeasured.has("part") && <p>No warning stands.</p>}
        {strongest.map((warning) => {
          const words = standingWords(warning);
          return (
            <div key={warning.cause} className={`standing standing-${warning.level}`}>
              <h3>{LEVEL_NAMES[warning.level]}</h3>
              <p>
                {words.measured} {words.since} {words.means}
              </p>
              {warning.now_miner && (
                <p>
                  The miner: <Address address={warning.now_miner} />
                </p>
              )}
            </div>
          );
        })}
        {not_measured.map(({ cause, says }) => (
          <p key={cause}>{says}</p>
        ))}
      </Panel>
      <Panel
        title="The payout window"
        note="One person can mine with many addresses. So the largest address shows the least that one miner may hold, not the most."
      >
        <Facts
          facts={[
            ["Distinct miners, last 24 hours", count(spread.miners_last_day)],
            [
              "Miners in the window",
              spread.miners === null ? <Away key="" /> : count(spread.miners.length),
            ],
          ]}
        />
        {spread.miners && (
          <Table head={head} rows={miners.slice(0, SHOWN)} empty="No shares yet." />
        )}
        {miners.length > SHOWN && (
          <details>
            <summary>{many(miners.length - SHOWN, "more miner")}</summary>
            <Table head={head} rows={miners.slice(SHOWN)} empty="" />
          </details>
        )}
      </Panel>
      <Panel title="The largest miner's part over time">
        {spread.largest_over_time.length < 2 ? (
          <p className="muted">
            It is measured once a payout window is full: 2,160 shares.
          </p>
        ) : (
          <>
            <PartChart points={spread.largest_over_time} />
            <details>
              <summary>The same as a table</summary>
              <Table
                head={["Until", "#Largest part"]}
                empty=""
                rows={spread.largest_over_time.map(({ time, part }) => ({
                  key: String(time),
                  cells: [moment(time), percent(part)],
                }))}
              />
            </details>
          </>
        )}
      </Panel>
      <Panel title="Warnings so far">
        <Table
          head={["Level", "Raised", "Cleared", "Highest", "Miner"]}
          empty="There has been no warning."
          rows={history.map((warning) => ({
            key: `${warning.cause} ${warning.level} ${warning.started_at}`,
            cells: [
              LEVEL_NAMES[warning.level],
              <Time key="from" time={warning.started_at} />,
              warning.ended_at === null ? (
                "Still stands"
              ) : (
                <Time key="to" time={warning.ended_at} />
              ),
              peakWords(warning),
              warning.miner && <Address key="miner" address={warning.miner} />,
            ],
          }))}
        />
      </Panel>
      <Panel
        title="Deep reorganizations"
        note="When a longer branch replaces the newest blocks, those blocks are undone. One or two are ordinary. More than 3 are listed here."
      >
        <Table
          head={["Time", "#Blocks undone", "#Last block kept", "New block"]}
          empty="There has been none."
          rows={reorganizations.map((row) => ({
            key: `${row.time} ${row.lost_block}`,
            cells: [
              <Time key="time" time={row.time} />,
              count(row.depth),
              count(row.fork_height),
              <BlockId key="new" id={row.new_block} />,
            ],
          }))}
        />
      </Panel>
    </main>
  );
}
