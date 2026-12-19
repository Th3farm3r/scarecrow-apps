import { useEffect, useState } from "react";
import { native, type Settings, type Tell as TellSwitches } from "../native";
import { Field, Panel, Title, Trouble, usePassphrase, useTask, Words } from "../parts";
import { useWallet } from "../state";
import { Check, Tabs } from "../tabs";
import { many } from "../words";
import { Backup } from "./Backup";

const TABS = [
  ["app", "This app"],
  ["backup", "Backup"],
  ["safety", "Passphrase and words"],
] as const;

export function SettingsScreen() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("app");
  return (
    <>
      <div className="title-row">
        <Title>Settings</Title>
        <Tabs label="Settings" tabs={TABS} now={tab} go={setTab} />
      </div>
      {tab === "app" && (
        <div className="settings">
          <General />
          <Tell />
          <OwnNode />
        </div>
      )}
      {tab === "backup" && <Backup />}
      {tab === "safety" && (
        <div className="settings">
          <Passphrase />
          <Phrase />
        </div>
      )}
    </>
  );
}

const NEWS: [keyof TellSwitches, string, string?][] = [
  ["straw_arrives", "Straw arrives"],
  ["block_found", "This computer finds a block"],
  ["batch_unlocks", "A day's batch unlocks"],
  ["mining_stops", "Mining stops by itself"],
  [
    "majority",
    "Somebody has more than half of the mining",
    "The Barn calls this an alert.",
  ],
];

/** What the desktop tells while the window is closed, and whether the
 * wallet starts with the computer. */
function Tell() {
  const { view, change } = useWallet();
  const [works, setWorks] = useState<boolean>();
  useEffect(() => {
    native.notificationsWork().then(setWorks, () => setWorks(false));
  }, []);
  const tell = view.settings.tell;
  return (
    <Panel title="Tell me when">
      {works === false && (
        <p className="hint" role="status">
          This desktop doesn't show notifications, so these can't reach you.
        </p>
      )}
      {NEWS.map(([key, title, hint]) => (
        <Check
          key={key}
          title={title}
          hint={hint}
          checked={tell[key]}
          onChange={(now) => change({ tell: { ...tell, [key]: now } })}
        />
      ))}
      <h2>When the computer starts</h2>
      <StartWithComputer />
    </Panel>
  );
}

/** The switch shows what the system will do: its own entry is read again
 * each time the window comes back, since it can be changed elsewhere. */
function StartWithComputer() {
  const [on, setOn] = useState<boolean>();
  const task = useTask();
  useEffect(() => {
    const read = () => {
      native.startWithComputer().then(setOn, () => setOn(undefined));
    };
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);
  return (
    <>
      <Check
        title="Start Scarecrow in the background"
        hint="Mining goes on as you left it. The wallet stays locked."
        checked={on ?? false}
        onChange={(now) =>
          task.run(async () => setOn(await native.setStartWithComputer(now)))
        }
      />
      <Trouble of={task} />
    </>
  );
}

function Choice<T extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset>
      <legend>{legend}</legend>
      {options.map(([option, name]) => (
        <label key={option}>
          <input
            type="radio"
            name={legend}
            checked={option === value}
            onChange={() => onChange(option)}
          />
          {name}
        </label>
      ))}
    </fieldset>
  );
}

const LOCK_MINUTES = [1, 5, 15, 30, 60, 240];

function General() {
  const { view, change } = useWallet();
  const { settings, tray } = view;
  const minutes = [...new Set([...LOCK_MINUTES, settings.auto_lock_minutes])].sort(
    (a, b) => a - b,
  );
  const closing: [Settings["on_close"], string][] = [
    ["ask", "Ask me"],
    ["stop", "Stop the node and the miner"],
  ];
  if (tray) closing.push(["keep", "Keep them running in the system tray"]);
  return (
    <Panel title="This app">
      <Choice
        legend="Theme"
        value={settings.theme}
        options={[
          ["dark", "Dark"],
          ["light", "Light"],
        ]}
        onChange={(theme) => change({ theme })}
      />
      <div className="field">
        <label htmlFor="auto-lock">Lock the wallet after</label>
        <select
          id="auto-lock"
          value={settings.auto_lock_minutes}
          onChange={(event) => change({ auto_lock_minutes: Number(event.target.value) })}
        >
          {minutes.map((minute) => (
            <option key={minute} value={minute}>
              {many(minute, "minute")} without use
            </option>
          ))}
        </select>
        <span className="hint">
          It also locks when the computer sleeps. A locked wallet still shows its balance
          and mines, but cannot send.
        </span>
      </div>
      <Choice
        legend="When I close the window"
        value={settings.on_close}
        options={closing}
        onChange={(on_close) => change({ on_close })}
      />
    </Panel>
  );
}

function Passphrase() {
  const [old, setOld] = useState("");
  const [done, setDone] = useState(false);
  const passphrase = usePassphrase("New passphrase");
  const task = useTask();
  return (
    <Panel title="Change the passphrase">
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          setDone(false);
          const { ok } = passphrase;
          if (!ok) {
            task.setTrouble("Type the same new passphrase twice.");
            return;
          }
          task.run(async () => {
            await native.changePassphrase(old, ok);
            setOld("");
            passphrase.clear();
            setDone(true);
          });
        }}
      >
        <Field label="Passphrase now" type="password" value={old} onChange={setOld} />
        {passphrase.fields}
        <Trouble of={task} />
        <div role="status">
          {done && <p className="good">The passphrase is changed.</p>}
        </div>
        <div className="buttons">
          <button type="submit" disabled={task.busy}>
            {task.busy ? "Changing…" : "Change it"}
          </button>
        </div>
      </form>
    </Panel>
  );
}

function Phrase() {
  const { status } = useWallet();
  const [passphrase, setPassphrase] = useState("");
  const [words, setWords] = useState<string[]>();
  const task = useTask();
  // The words go from the screen when the wallet locks.
  const locked = status.wallet === "locked";
  useEffect(() => {
    if (locked) setWords(undefined);
  }, [locked]);
  return (
    <Panel title="Recovery phrase">
      {words ? (
        <>
          <Words words={words} />
          <div className="buttons">
            <button type="button" onClick={() => setWords(undefined)}>
              Done
            </button>
          </div>
        </>
      ) : (
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            task.run(async () => {
              // Unlocked, so that the words go again with the lock.
              if (locked) await native.unlock(passphrase);
              setWords(await native.recoveryPhrase(passphrase));
              setPassphrase("");
            });
          }}
        >
          <p className="muted">
            Anyone who sees the 24 words can spend your straw. Show them only when you are
            alone.
          </p>
          <Field
            label="Passphrase"
            type="password"
            value={passphrase}
            onChange={setPassphrase}
          />
          <Trouble of={task} />
          <div className="buttons">
            <button type="submit" disabled={task.busy}>
              Show the words
            </button>
          </div>
        </form>
      )}
    </Panel>
  );
}

function OwnNode() {
  const { view, change } = useWallet();
  const own = view.settings.own_node;
  const [folder, setFolder] = useState(own?.data_dir ?? "");
  const [rpc, setRpc] = useState(own?.rpc ?? "127.0.0.1:28281");
  const task = useTask();
  return (
    <details className="panel" open={own !== null}>
      <summary>Advanced: use a node I already run</summary>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          task.run(async () => {
            if (folder.trim() === "") throw { message: "Type the node's data folder." };
            await change({ own_node: { data_dir: folder.trim(), rpc: rpc.trim() } });
          });
        }}
      >
        <p className="muted">
          The wallet stops its own node and talks to yours. Yours must run on this
          computer.
        </p>
        <Field label="Its data folder" value={folder} onChange={setFolder} code />
        <Field label="Its RPC address" value={rpc} onChange={setRpc} code />
        <Trouble of={task} />
        <div className="buttons">
          <button type="submit" disabled={task.busy}>
            Use my node
          </button>
          {own && (
            <button
              type="button"
              disabled={task.busy}
              onClick={() => task.run(() => change({ own_node: null }))}
            >
              Use the wallet's node again
            </button>
          )}
        </div>
      </form>
    </details>
  );
}
