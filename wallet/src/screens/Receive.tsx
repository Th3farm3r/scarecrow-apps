import { ShortId, TestNetworkBadge } from "@scarecrow/ui";
import { useCallback, useEffect, useState } from "react";
import { native, type OwnAddress } from "../native";
import { Field, Panel, Title, Trouble, useTask } from "../parts";
import { useWallet } from "../state";
import { addressName } from "../words";

export function Receive() {
  const { status, withKey } = useWallet();
  const [addresses, setAddresses] = useState<OwnAddress[]>([]);
  const task = useTask();
  const read = useCallback(async () => setAddresses(await native.addresses()), []);
  const current = status.address;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new current address changes the list.
  useEffect(() => {
    read();
  }, [read, current]);
  return (
    <>
      <div className="title-row">
        <Title>Receive</Title>
        <TestNetworkBadge />
      </div>
      {current && (
        <Panel title="Your address">
          <div className="receive">
            <QrCode address={current} />
            <div className="form">
              <code className="whole">{current}</code>
              <p className="muted">
                Give this to whoever sends you test straw. Mining pays to it too.
              </p>
              <div className="buttons">
                <CopyButton text={current} />
                <button
                  type="button"
                  disabled={task.busy}
                  onClick={() => task.run(() => withKey(native.newAddress))}
                >
                  New address
                </button>
              </div>
              <Trouble of={task} />
            </div>
          </div>
        </Panel>
      )}
      <Panel title="All your addresses">
        <p className="muted">
          The older ones go on working. Labels are for you: they stay on this computer.
        </p>
        <ul className="entries">
          {addresses.toReversed().map((own) => (
            <AddressRow key={own.address} own={own} read={read} />
          ))}
        </ul>
      </Panel>
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="main"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? "Copied" : "Copy address"}
    </button>
  );
}

function AddressRow({ own, read }: { own: OwnAddress; read: () => Promise<void> }) {
  const [label, setLabel] = useState<string>();
  const task = useTask();
  if (label === undefined) {
    return (
      <li>
        <span>
          <strong>{addressName(own)}</strong> <ShortId id={own.address} />
        </span>
        <button
          type="button"
          className="small"
          aria-label={`Change the label of ${addressName(own)}`}
          onClick={() => setLabel(own.label)}
        >
          Label
        </button>
      </li>
    );
  }
  return (
    <li>
      <form
        className="inline"
        onSubmit={(event) => {
          event.preventDefault();
          task.run(async () => {
            await native.setLabel(own.number, label);
            await read();
            setLabel(undefined);
          });
        }}
      >
        <Field
          label={`Label of address ${own.number}`}
          value={label}
          onChange={setLabel}
          autoFocus
        />
        <button type="submit" className="main small">
          Save
        </button>
        <button type="button" className="small" onClick={() => setLabel(undefined)}>
          Cancel
        </button>
        <Trouble of={task} />
      </form>
    </li>
  );
}

/** Dark on light in both themes: many cameras need it so. */
function QrCode({ address }: { address: string }) {
  const [code, setCode] = useState<{ side: number; path: string }>();
  useEffect(() => {
    let current = true;
    native.qrCode(address).then((code) => current && setCode(code));
    return () => {
      current = false;
    };
  }, [address]);
  if (!code) return <div className="qr" />;
  const quiet = 4;
  const whole = code.side + 2 * quiet;
  return (
    <svg
      className="qr"
      viewBox={`${-quiet} ${-quiet} ${whole} ${whole}`}
      role="img"
      aria-label="Your address as a QR code"
      shapeRendering="crispEdges"
    >
      <path d={code.path} />
    </svg>
  );
}
