// Who the node talks to, whom it refuses, and what that costs the line.

import { span } from "@scarecrow/ui/words";
import { useState } from "react";
import { useReading } from "../every";
import { Ask } from "../help";
import {
  type Ban,
  type Both,
  native,
  type Peer,
  type TrafficBytes,
  wordsOf,
} from "../native";
import { Panel, Trouble, useTask } from "../parts";
import { size } from "../words";

const rate = (bytes: number) => `${size(bytes)}/s`;

const NO_PEERS: Peer[] = [];
const NO_BANS: Ban[] = [];

export function Peers() {
  const peers = useReading(native.peers, 3000, NO_PEERS);
  const bans = useReading(native.bans, 3000, NO_BANS);
  const [open, setOpen] = useState<string>();
  const task = useTask();
  const act = (work: () => Promise<void>) =>
    task.run(async () => {
      try {
        await work();
      } finally {
        await Promise.all([peers.again(), bans.again()]);
      }
      setOpen(undefined);
    });
  const called = peers.value.filter((peer) => !peer.outbound).length;
  return (
    <>
      {peers.trouble !== undefined && (
        <p className="notice is-bad">{wordsOf(peers.trouble)}</p>
      )}
      <p className="notice">
        {called > 0 ? (
          <>
            <strong>Others can reach you.</strong> {called} of {peers.value.length} peers
            called this node.
          </>
        ) : (
          <>
            <strong>Nobody has called this node yet.</strong> It works, but others can't
            find it. Opening port 28280 in your router helps the network.
          </>
        )}{" "}
        <Ask page="troubleshooting">
          A node that others can reach makes the network stronger.
        </Ask>
      </p>
      <Panel title={peers.value.length === 1 ? "1 peer" : `${peers.value.length} peers`}>
        <Trouble of={task} />
        {peers.value.length === 0 ? (
          <p className="muted">None yet. The node looks for peers on its own.</p>
        ) : (
          <ul className="peers">
            {peers.value.map((peer) => (
              <PeerRow
                key={peer.id}
                peer={peer}
                open={open === peer.id}
                toggle={() => setOpen(open === peer.id ? undefined : peer.id)}
                drop={() => act(() => native.disconnectPeer(peer.id))}
                ban={() => act(() => native.banPeer(peer.id))}
              />
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Refused">
        {bans.value.length === 0 ? (
          <p className="muted">
            Nobody. The node refuses a peer for a day when it sends work that isn't real.
          </p>
        ) : (
          <ul className="entries">
            {bans.value.map((ban) => (
              <li key={ban.target}>
                <span>
                  <code>{ban.target}</code>
                  <span className="muted under">
                    {KIND[ban.kind]}.{" "}
                    {ban.by_hand
                      ? "You refused it"
                      : "It sent a share whose work was not real"}
                    . Over in {span(ban.ends_in)}.
                  </span>
                </span>
                <button
                  type="button"
                  className="small"
                  onClick={() => act(() => native.liftBan(ban.target))}
                >
                  Let it back in
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

const KIND: Record<Ban["kind"], string> = {
  address: "An address",
  network: "A network",
  peer: "A node, by its ID",
};

function height(peer: Peer) {
  if (peer.behind === null || peer.ahead === null) return "Hasn't said";
  if (peer.ahead > 0) return `${peer.ahead} ahead`;
  if (peer.behind > 0) return `${peer.behind} behind`;
  return "Same block";
}

function PeerRow({
  peer,
  open,
  toggle,
  drop,
  ban,
}: {
  peer: Peer;
  open: boolean;
  toggle: () => void;
  drop: () => void;
  ban: () => void;
}) {
  // A seed is refused only when asked twice: without the seeds, a node may
  // find nobody else.
  const [asking, setAsking] = useState(false);
  return (
    <li>
      <button type="button" className="peer" aria-expanded={open} onClick={toggle}>
        <span>
          <code>{peer.address}</code>
          <span className="muted under">
            {peer.seed ? "A seed. " : ""}
            {peer.outbound ? "You called it" : "It called you"} {span(peer.connected_for)}{" "}
            ago
          </span>
        </span>
        <span>
          {peer.answer_ms === null ? "Not yet" : `${peer.answer_ms} ms`}
          <small>Answers in</small>
        </span>
        <span>
          ↓ {rate(peer.received_per_second)}
          <small>↑ {rate(peer.sent_per_second)}</small>
        </span>
        <span>
          {height(peer)}
          <small>{peer.agent ?? "Hasn't said what it runs"}</small>
        </span>
      </button>
      {open && asking && (
        <div className="buttons peer-more">
          <span>
            This is one of the seeds. Without them, this node may not find others.
          </span>
          <button
            type="button"
            className="small"
            onClick={() => {
              setAsking(false);
              ban();
            }}
          >
            Refuse it all the same
          </button>
          <button type="button" className="small" onClick={() => setAsking(false)}>
            Keep it
          </button>
        </div>
      )}
      {open && !asking && (
        <div className="buttons peer-more">
          <button type="button" className="small" onClick={drop}>
            Disconnect
          </button>
          <button
            type="button"
            className="small"
            onClick={() => (peer.seed ? setAsking(true) : ban())}
          >
            Refuse for a day
          </button>
          <span className="muted">
            {peer.offences === 0
              ? "No bad messages from it."
              : `${peer.offences} bad ${peer.offences === 1 ? "message" : "messages"} from it. At 5 the node hangs up.`}
          </span>
        </div>
      )}
    </li>
  );
}

const LIMITS: [number, string][] = [
  [0, "No limit"],
  [1_000_000, "1 MB/s"],
  [250_000, "250 kB/s"],
  [50_000, "50 kB/s"],
];

const both = ({ received, sent }: Both) => received + sent;

/** What each kind carried today, and the rest of the wire. */
function kinds(today: TrafficBytes): [string, number][] {
  const named: [string, number][] = [
    ["New shares", both(today.shares)],
    ["New blocks", both(today.blocks)],
    ["Transfers", both(today.transfers)],
    ["Catching up, its own and others'", both(today.catch_up)],
  ];
  const counted = named.reduce((sum, [, bytes]) => sum + bytes, 0);
  return [
    ...named,
    ["The rest: peers and encryption", Math.max(0, both(today.wire) - counted)],
  ];
}

export function Traffic() {
  const traffic = useReading(native.traffic, 2000, null);
  const task = useTask();
  if (traffic.value === null)
    return traffic.trouble === undefined ? null : (
      <p className="notice is-bad">{wordsOf(traffic.trouble)}</p>
    );
  const { now, hour, today, upload_limit } = traffic.value;
  const end = hour.at(-1)?.time ?? 0;
  const most = Math.max(...hour.flatMap(({ received, sent }) => [received, sent]), 1);
  const line = (of: "received" | "sent") =>
    hour
      .map(
        (point) =>
          `${(1 - (end - point.time) / 3600) * 1000},${148 - (point[of] / most) * 136}`,
      )
      .join(" ");
  const first = hour[0]?.time ?? end;
  const rows = kinds(today);
  const all = rows.reduce((sum, [, bytes]) => sum + bytes, 0);
  const limit = upload_limit ?? 0;
  const choices = LIMITS.some(([bytes]) => bytes === limit)
    ? LIMITS
    : [...LIMITS, [limit, rate(limit)] as [number, string]];
  return (
    <div className="columns">
      <Panel title="The last hour" className="wide">
        {traffic.trouble !== undefined && (
          <p className="notice is-bad">{wordsOf(traffic.trouble)}</p>
        )}
        <dl className="facts big">
          <div>
            <dt>
              <i className="key is-down" /> Down now
            </dt>
            <dd>{rate(now.received)}</dd>
          </div>
          <div>
            <dt>
              <i className="key is-up" /> Up now
            </dt>
            <dd>{rate(now.sent)}</dd>
          </div>
          <div>
            <dt>Down today</dt>
            <dd>{size(today.wire.received)}</dd>
          </div>
          <div>
            <dt>Up today</dt>
            <dd>{size(today.wire.sent)}</dd>
          </div>
        </dl>
        {hour.length < 2 ? (
          <p className="muted">
            The line fills while the wallet runs: a point every 10 seconds.
          </p>
        ) : (
          <svg
            viewBox="0 0 1000 150"
            className="chart traffic"
            preserveAspectRatio="none"
            role="img"
            aria-label={`Traffic of the last ${span(end - first)}, at most ${rate(most)}`}
          >
            <polygon
              className="area"
              points={`${(1 - (end - first) / 3600) * 1000},148 ${line("received")} 1000,148`}
            />
            <polyline className="line is-up" points={line("sent")} />
          </svg>
        )}
        {hour.length > 0 && end - first < 3540 && (
          <p className="muted">
            The line began when the wallet started, {span(end - first)} ago.
          </p>
        )}
      </Panel>
      <div className="narrow stack">
        <Panel title="What it was today">
          <ul className="shares-of">
            {rows.map(([name, bytes]) => (
              <li key={name}>
                <span>{name}</span>
                <span>{size(bytes)}</span>
                <i style={{ width: `${all ? Math.max(1, (bytes / all) * 100) : 1}%` }} />
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Upload limit">
          <div className="field">
            <select
              aria-label="Upload limit"
              value={limit}
              disabled={task.busy}
              onChange={(event) => {
                const chosen = Number(event.target.value);
                task.run(async () => {
                  await native.setUploadLimit(chosen || null);
                  await traffic.again();
                });
              }}
            >
              {choices.map(([bytes, name]) => (
                <option key={bytes} value={bytes}>
                  {name}
                </option>
              ))}
            </select>
            <span className="hint">
              It is shared fairly among the nodes that ask you for shares and blocks, on
              average: one large answer may still go out at full speed, and the next ones
              wait. Each node gets at most 256 KiB a second of answers in any case. Your
              own shares and blocks, and new ones passed on, are never held back.
            </span>
            <Trouble of={task} />
          </div>
        </Panel>
      </div>
    </div>
  );
}
