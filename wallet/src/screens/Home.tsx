import { hashrate, span } from "@scarecrow/ui/words";
import { EntryList, useActivity } from "../entries";
import { Ask } from "../help";
import { Icon } from "../icons";
import type { Balance, Status } from "../native";
import { native } from "../native";
import { Facts, Panel, Title } from "../parts";
import { startWords } from "../start";
import { useWallet } from "../state";
import {
  amount,
  amountsHidden,
  brief,
  count,
  MAYBE_OUTDATED,
  OUTDATED,
  OUTDATED_FROM,
  PAUSES,
  partOf,
  pauseOf,
  progress,
  SHORT_PAUSES,
  secondsUntil,
  shortSpan,
  weekday,
} from "../words";
import { paperDue } from "./Backup";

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
      <PaperLine />
      <div className="columns">
        <BalancePanel status={status} />
        <MiningPanel status={status} />
      </div>
      <Recent />
    </>
  );
}

/** Twice a year, one quiet line: paper gets lost, wet and thrown away. */
function PaperLine() {
  const { view } = useWallet();
  if (!paperDue(view.settings.paper_checked)) return null;
  return (
    <p className="notice">
      It has been six months since you looked at your 24 words. Check the paper in{" "}
      <a href="#settings">Settings</a>, under Backup.
    </p>
  );
}

/** For when somebody looks over your shoulder. It is remembered. */
function HideAmounts() {
  const { view, change } = useWallet();
  const hidden = view.settings.hide_amounts;
  const setHidden = (hide: boolean) => change({ hide_amounts: hide });
  return (
    <button
      type="button"
      className="plain eye"
      aria-pressed={hidden}
      aria-label={hidden ? "Show the amounts" : "Hide the amounts"}
      title={hidden ? "Show the amounts" : "Hide the amounts"}
      onClick={() => setHidden(!hidden)}
    >
      <Icon name="eye" />
    </button>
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
      {node.outdated && (
        <div role="alert" className="notice is-loud">
          <p>{OUTDATED}</p>
          <p>{OUTDATED_FROM}</p>
        </div>
      )}
      {node.maybe_outdated && !node.outdated && (
        <div role="status" className="notice">
          <p>{MAYBE_OUTDATED}</p>
          <p>{OUTDATED_FROM}</p>
        </div>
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
        <Ask page="reward-lock">
          What you can send right now. Mining rewards join it when they unlock.
        </Ask>
        <HideAmounts />
      </div>
      {balance ? (
        <p className="amount">
          <span className="figure" title={`${amount(balance.spendable)} straw`}>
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
            Nothing is locked. Mining rewards wait 7 to 8 days before you can spend them.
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

/** An amount over a bar: one place is enough there. */
const glance = (wisps: string) => {
  if (amountsHidden()) return "•••";
  const tenths = Number(BigInt(wisps) / 10_000_000n) / 10;
  return tenths === 0 ? "<0.1" : tenths.toLocaleString("en-US");
};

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
      ({ amount: wisps, spendable_from }) =>
        `${brief(wisps)} in ${span(until(spendable_from))}`,
    )
    .join(", ");
  return (
    <div className="locked">
      <div className="over">
        <h3>Locked</h3>
        <Ask page="reward-lock" at="how-it-works">
          Mining rewards wait 7 to 8 days before you can spend them. One day's batch
          unlocks at a time.
        </Ask>
      </div>
      <p className="locked-sum">
        <strong title={`${amount(balance.locked)} straw`}>{brief(balance.locked)}</strong>{" "}
        straw, and {brief(first.amount)} of it unlocks in about{" "}
        {span(until(first.spendable_from))}
      </p>
      <div role="img" aria-label={`Locked straw by when it unlocks: ${all}`}>
        {balance.unlocks.map(({ amount: wisps, spendable_from }, index) => (
          <div
            key={spendable_from}
            title={`${amount(wisps)} straw, can be spent from height ${count(spendable_from)}`}
          >
            <b>{glance(wisps)}</b>
            <div
              className="bar"
              style={{
                // Hidden amounts give no heights away either.
                height: amountsHidden()
                  ? "24px"
                  : `${Math.max(3, Number((BigInt(wisps) * 52n) / most))}px`,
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
            ["Next block pays you", brief(mining.next_block_payout)],
            ["Your part of it", partOf(mining.part)],
            ["Paid today", brief(mining.paid_today)],
            ["Blocks you found", count(mining.blocks_found)],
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
