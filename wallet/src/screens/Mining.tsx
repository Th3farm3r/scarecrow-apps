import { ShortId } from "@scarecrow/ui";
import { hashrate, moment, roundUp } from "@scarecrow/ui/words";
import { useEffect, useRef, useState } from "react";
import { Ask } from "../help";
import { native } from "../native";
import { Facts, Panel, Title, Trouble, useTask } from "../parts";
import { startWords } from "../start";
import { useWallet } from "../state";
import { Check } from "../tabs";
import { brief, count, many, PAUSES, partOf, pauseOf } from "../words";
import { NodeNotice } from "./Home";

export function MiningScreen() {
  const { status, view } = useWallet();
  const { mining, node } = status;
  const task = useTask();
  const pause = pauseOf(mining);
  const waits = mining.on && !pause && !mining.error ? mining.begins_at : null;
  // Waiting for the network, it computes nothing: no hashrate stands there.
  const forNetwork = pause === "no_peers" || pause === "syncing" || pause === "outdated";
  return (
    <>
      <div className="title-row">
        <Title>Mining</Title>
        <Ask page="mine">
          Your processor looks for shares. Each share earns you a part of the next blocks.
        </Ask>
      </div>
      <NodeNotice status={status} />
      <section aria-labelledby="state" className="banner">
        <div role="status">
          <h2 id="state">{mining.on ? "Switched on" : "Switched off"}</h2>
          <p>
            {mining.error
              ? `The miner stopped: ${mining.error}`
              : waits
                ? `The test network starts on ${startWords(waits)}. Mining begins by itself then.`
                : mining.on
                  ? pause
                    ? PAUSES[pause]
                    : "Through the pool built into your node. No pool operator, no fee."
                  : "Your node keeps running. Switch mining on whenever you like."}
          </p>
          {waits && node.clock_warning && (
            <p>
              <strong>
                This computer's clock is wrong, and mining begins by it. Set the time.
              </strong>
            </p>
          )}
        </div>
        <button
          type="button"
          className={mining.on ? "switch" : "switch main"}
          disabled={task.busy}
          onClick={() => task.run(() => native.setMining(!mining.on))}
        >
          {mining.on ? "Stop mining" : "Start mining"}
        </button>
      </section>
      <Trouble of={task} />
      <div className="columns">
        <Panel title="Right now" className="wide">
          {waits ? (
            <p>
              Until then nothing is computed, so the computer stays cool. Shares can only
              count once the network runs.
            </p>
          ) : (
            <Facts
              className="facts bigger"
              facts={[
                ...(forNetwork
                  ? []
                  : ([["Hashrate", hashrate(mining.hash_rate)]] as [string, string][])),
                ["Next block pays you", `${brief(mining.next_block_payout)} straw`],
                ["Your part of the payout window", partOf(mining.part)],
                ["Shares found since it started", count(mining.shares_found)],
                ["Blocks found since it started", count(mining.blocks_found)],
                ["Paid today, locked 7 to 8 days", `${brief(mining.paid_today)} straw`],
              ]}
            />
          )}
          {!waits && <RateChart running={mining.running} />}
        </Panel>
        <Panel title="Settings" className="narrow">
          <Threads cores={view.cores} />
          <FindFastest />
          <PauseOnBattery />
          {view.away && <OnlyWhenAway />}
          <div className="pair">
            <strong>Paying to</strong>
            {status.address && <ShortId id={status.address} />}
            <a href="#receive">Change address</a>
          </div>
          <p className="hint">
            Mining needs about 2.5 GB of free memory.{" "}
            {node.enough_memory_to_mine === true && "This computer has enough."}
            {node.enough_memory_to_mine === false &&
              "This computer does not have enough free, so it cannot mine now."}
          </p>
        </Panel>
      </div>
    </>
  );
}

function Threads({ cores }: { cores: number }) {
  const { view, change } = useWallet();
  const chosen = view.settings.threads ?? Math.max(1, Math.floor(cores / 2));
  const [threads, setThreads] = useState(chosen);
  useEffect(() => setThreads(chosen), [chosen]);
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  return (
    <div className="field">
      <label htmlFor="threads">
        Threads: {threads} of {cores}
      </label>
      <input
        id="threads"
        type="range"
        min={1}
        max={cores}
        value={threads}
        aria-describedby="threads-hint"
        onChange={(event) => {
          const now = Number(event.target.value);
          setThreads(now);
          // The miner starts anew with each change, so it waits for the last.
          clearTimeout(waiting.current);
          waiting.current = setTimeout(() => change({ threads: now }), 500);
        }}
      />
      <span id="threads-hint" className="hint">
        More threads mine faster and leave less for everything else. Half the cores is a
        good start.
      </span>
    </div>
  );
}

/** Tries a few numbers of threads and says which hashes most. Only the
 * person's choice changes the setting. */
function FindFastest() {
  const { status, view, change } = useWallet();
  const task = useTask();
  const trial = status.mining.trial;
  // Once used or put aside, a finished search is not shown again. The status
  // comes anew with each change, so it is told by what it holds.
  const [seen, setSeen] = useState("");
  const shown = trial && JSON.stringify(trial) !== seen ? trial : null;
  const chosen = view.settings.threads ?? Math.max(1, Math.floor(view.cores / 2));
  const done = shown && !shown.busy && shown.rates.length === shown.tries.length;
  const best = done ? Math.max(...shown.rates) : 0;
  const fastest = done ? (shown.tries[shown.rates.indexOf(best)] ?? 1) : 0;
  const top = shown ? Math.max(1, ...shown.rates) : 1;
  return (
    <div className="best">
      {shown && (
        <ul className="shares-of" aria-label="Threads tried">
          {shown.tries.map((threads, index) => {
            const rate = shown.rates[index];
            const isBest = done && threads === fastest;
            return (
              <li key={threads} className={isBest ? "is-best" : undefined}>
                <span>
                  {many(threads, "thread")}
                  {isBest && ", the fastest"}
                </span>
                <span>
                  {rate !== undefined
                    ? hashrate(rate)
                    : shown.busy && index === shown.rates.length
                      ? "…"
                      : ""}
                </span>
                <i style={{ width: `${((rate ?? 0) / top) * 100}%` }} />
              </li>
            );
          })}
        </ul>
      )}
      {shown?.trouble && <p className="hint">{shown.trouble}</p>}
      {done && best > 0 ? (
        <div className="buttons">
          <button
            type="button"
            className="main small"
            onClick={() => {
              change({ threads: fastest });
              setSeen(JSON.stringify(shown));
            }}
          >
            Use {many(fastest, "thread")}
          </button>
          <button
            type="button"
            className="small"
            onClick={() => setSeen(JSON.stringify(shown))}
          >
            Keep {many(chosen, "thread")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="small"
          disabled={task.busy || !!shown?.busy}
          onClick={() => task.run(() => native.findFastest())}
        >
          {shown?.busy ? "Trying, a few minutes…" : "Find the fastest setting"}
        </button>
      )}
      <Trouble of={task} />
    </div>
  );
}

function PauseOnBattery() {
  const { view, change } = useWallet();
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={view.settings.pause_on_battery}
        onChange={(event) => change({ pause_on_battery: event.target.checked })}
      />
      <span>
        <strong>Pause on battery</strong>
        <span className="hint">Mining drains a laptop quickly and runs it hot.</span>
      </span>
    </label>
  );
}

/** Only where the system tells how long nobody has used the computer. */
function OnlyWhenAway() {
  const { view, change } = useWallet();
  return (
    <Check
      title="Only when I'm away"
      hint="It mines after 5 minutes without mouse or keys, and stops when you come back."
      checked={view.settings.only_when_away}
      onChange={(now) => change({ only_when_away: now })}
    />
  );
}

const WIDTH = 600;
const HEIGHT = 150;
const LEFT = 58;
const TOP = 10;
const FOOT = 24;
const INNER = HEIGHT - TOP - FOOT;

function RateChart({ running }: { running: boolean }) {
  const [points, setPoints] = useState<{ time: number; hash_rate: number }[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: starting and stopping is worth a look.
  useEffect(() => {
    const read = () => native.hashRates().then(setPoints);
    read();
    const timer = setInterval(read, 20_000);
    return () => clearInterval(timer);
  }, [running]);
  const first = points[0];
  const last = points.at(-1);
  const most = Math.max(...points.map((point) => point.hash_rate), 0);
  if (!first || !last || points.length < 2 || most === 0) {
    return (
      <p className="muted">
        The hashrate of the last hours is drawn here once the miner has run for a few
        minutes.
      </p>
    );
  }
  const top = roundUp(most);
  const x = (time: number) =>
    LEFT + ((time - first.time) / (last.time - first.time)) * (WIDTH - LEFT);
  const y = (rate: number) => TOP + (1 - rate / top) * INNER;
  const line = points
    .map(({ time, hash_rate }) => `${x(time).toFixed(1)},${y(hash_rate).toFixed(1)}`)
    .join(" ");
  const clock = (time: number) => moment(time).slice(11);
  return (
    <figure>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="chart"
        role="img"
        aria-label={`Hashrate from ${clock(first.time)} to ${clock(last.time)}, at most ${hashrate(most)}, now ${hashrate(last.hash_rate)}`}
      >
        {[0, 0.5, 1].map((part) => (
          <g key={part}>
            <line
              className="grid"
              x1={LEFT}
              x2={WIDTH}
              y1={y(top * part)}
              y2={y(top * part)}
            />
            <text x={LEFT - 6} y={y(top * part) + 4} textAnchor="end">
              {hashrate(top * part)}
            </text>
          </g>
        ))}
        <polygon className="area" points={`${LEFT},${y(0)} ${line} ${WIDTH},${y(0)}`} />
        <polyline className="line" points={line} />
        <text x={LEFT} y={HEIGHT - 6}>
          {clock(first.time)}
        </text>
        <text x={WIDTH} y={HEIGHT - 6} textAnchor="end">
          {clock(last.time)}
        </text>
        {points.map(({ time, hash_rate }) => (
          <rect
            key={time}
            className="point"
            x={x(time) - (WIDTH - LEFT) / points.length / 2}
            y={TOP}
            width={(WIDTH - LEFT) / points.length}
            height={INNER}
          >
            <title>{`${hashrate(hash_rate)} at ${clock(time)}`}</title>
          </rect>
        ))}
      </svg>
      <figcaption className="hint">
        The last hours, while the wallet ran. At most 6.
      </figcaption>
    </figure>
  );
}
