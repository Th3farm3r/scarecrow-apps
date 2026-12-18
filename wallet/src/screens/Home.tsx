import { TestNetworkBadge } from "@scarecrow/ui";
import { hashrate, span, straw } from "@scarecrow/ui/words";
import { EntryList, useActivity } from "../entries";
import type { Balance, Status } from "../native";
import { native } from "../native";
import { Facts, Panel, Title } from "../parts";
import { startWords } from "../start";
import { useWallet } from "../state";
import {
  brief,
  count,
  PAUSES,
  partOf,
  pauseOf,
  progress,
  SHORT_PAUSES,
  secondsUntil,
  shortSpan,
  weekday,
} from "../words";

export function Home() {
  const { status, unlock } = useWallet();
  return (
    <>
      <div className="title-row">
        <Title>Home</Title>
        {status.wallet === "locked" ? (
          <button type="button" onClick={unlock}>
            Unlock wallet
          </button>
        ) : (
          <button type="button" onClick={native.lock}>
            Lock wallet
          </button>
        )}
      </div>
      <NodeNotice status={status} />
      <div className="columns">
        <BalancePanel status={status} />
        <MiningPanel status={status} />
      </div>
      <Recent />
    </>
  );
}

/** What stands in the way, or how far it is. Nothing when all is well. */
export function NodeNotice({ status }: { status: Status }) {
  const { node } = status;
  const words = progress(status);
  return (
    <>
      {node.state === "failed" && node.advice && (
        <p role="alert" className="notice is-loud">
          {node.advice}
        </p>
      )}
      {node.clock_warning && (
        <p role="alert" className="notice is-loud">
          This computer's clock does not agree with the rest of the network. Set the time,
          or the node will refuse good blocks.
        </p>
      )}
      {words && <p className="notice">{words}</p>}
    </>
  );
}

function BalancePanel({ status }: { status: Status }) {
  const { balance, node } = status;
  return (
    <section aria-labelledby="balance" className="panel wide">
      <div className="over">
        <h2 id="balance">Spendable</h2>
        <TestNetworkBadge />
      </div>
      {balance ? (
        <p className="amount">
          <span className="figure" title={`${straw(balance.spendable)} straw`}>
            {brief(balance.spendable)}
          </span>
          <span>straw</span>
        </p>
      ) : (
        <p className="muted">
          Not known yet. The node tells the balance once it has started.
        </p>
      )}
      {balance && balance.waiting !== "0" && (
        <p>
          <strong>{brief(balance.waiting)} straw</strong> is on its way out and waits for
          a block.
        </p>
      )}
      {balance && balance.unlocks.length > 0 ? (
        <Locked balance={balance} height={node.height} />
      ) : (
        balance && (
          <p className="muted">
            Nothing is locked. Mining rewards wait 7 days before you can spend them.
          </p>
        )
      )}
      <div className="buttons">
        <a className="button main" href="#send">
          Send
        </a>
        <a className="button" href="#receive">
          Receive
        </a>
      </div>
    </section>
  );
}

/** What unlocks when: a bar for each day's payouts. */
function Locked({ balance, height }: { balance: Balance; height: number }) {
  const most = balance.unlocks.reduce(
    (most, { amount }) => (BigInt(amount) > most ? BigInt(amount) : most),
    1n,
  );
  const first = balance.unlocks[0];
  if (!first) return null;
  const until = (from: number) => secondsUntil(from, height);
  const all = balance.unlocks
    .map(
      ({ amount, spendable_from }) =>
        `${brief(amount)} in ${span(until(spendable_from))}`,
    )
    .join(", ");
  return (
    <div className="locked">
      <p>
        <strong title={`${straw(balance.locked)} straw`}>
          {brief(balance.locked)} straw
        </strong>{" "}
        is locked. Mining rewards wait 7 days before you can spend them.
      </p>
      <div role="img" aria-label={`Locked straw by when it unlocks: ${all}`}>
        {balance.unlocks.map(({ amount, spendable_from }, index) => (
          <div key={spendable_from} title={`${straw(amount)} straw`}>
            <div
              className="bar"
              style={{
                height: `${Math.max(3, Number((BigInt(amount) * 44n) / most))}px`,
              }}
            />
            <span>
              {index === 0
                ? shortSpan(until(spendable_from))
                : weekday(until(spendable_from))}
            </span>
          </div>
        ))}
      </div>
      <p className="muted">
        {brief(first.amount)} straw unlocks in about {span(until(first.spendable_from))},
        and can be spent from height {count(first.spendable_from)}.
      </p>
    </div>
  );
}

function MiningPanel({ status }: { status: Status }) {
  const { mining } = status;
  const { view } = useWallet();
  const pause = pauseOf(mining);
  const waits = mining.on && !pause && !mining.error ? mining.begins_at : null;
  const short = pause ? SHORT_PAUSES[pause] : undefined;
  return (
    <Panel
      title="Mining"
      className="narrow"
      aside={
        <span className={mining.on ? "flag is-on" : "flag"}>
          {mining.on ? (mining.running && !waits && !pause ? "On" : "Waiting") : "Off"}
        </span>
      }
    >
      {waits ? (
        <p>Begins by itself when the test network starts: {startWords(waits)}.</p>
      ) : short ? (
        <p>{short}</p>
      ) : (
        <Facts
          className="facts big"
          facts={[
            ["Hashrate", hashrate(mining.hash_rate)],
            ["Threads", `${mining.threads} of ${view.cores}`],
            ["Part of next block", partOf(mining.part)],
            ["Paid today", brief(mining.paid_today)],
          ]}
        />
      )}
      {pause && !short && <p>{PAUSES[pause]}</p>}
      <MiningSwitch status={status} />
      <a href="#mining">Mining settings</a>
    </Panel>
  );
}

export function MiningSwitch({ status }: { status: Status }) {
  const { mining } = status;
  return (
    <button type="button" className="switch" onClick={() => native.setMining(!mining.on)}>
      {mining.on ? "Stop mining" : "Start mining"}
    </button>
  );
}

function Recent() {
  const { entries } = useActivity();
  return (
    <Panel title="Recent activity" aside={<a href="#activity">All activity</a>}>
      <EntryList entries={entries?.slice(0, 4)} />
    </Panel>
  );
}
