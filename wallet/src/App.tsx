import { type ComponentType, useEffect, useState } from "react";
import { native, onClosing } from "./native";
import { Dialog, Mark } from "./parts";
import { About } from "./screens/About";
import { Activity } from "./screens/Activity";
import { FirstRun } from "./screens/FirstRun";
import { Home } from "./screens/Home";
import { MiningScreen } from "./screens/Mining";
import { NodeScreen } from "./screens/Node";
import { Receive } from "./screens/Receive";
import { Send } from "./screens/Send";
import { SettingsScreen } from "./screens/Settings";
import { useWallet } from "./state";
import { count, many, stateOf } from "./words";

const SCREENS: [string, ComponentType][] = [
  ["Home", Home],
  ["Send", Send],
  ["Receive", Receive],
  ["Activity", Activity],
  ["Mining", MiningScreen],
  ["Node", NodeScreen],
  ["Settings", SettingsScreen],
  ["About", About],
];

const named = () => location.hash.slice(1);

/** The screen that the address bar, which nobody sees, names. */
function useScreen() {
  const [name, setName] = useState(named);
  useEffect(() => {
    const changed = () => setName(named());
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  return SCREENS.find(([screen]) => screen.toLowerCase() === name) ?? SCREENS[0];
}

export function App() {
  const { status } = useWallet();
  return (
    <>
      {status.wallet === "none" ? <FirstRun /> : <Shell />}
      <Closing />
    </>
  );
}

function Shell() {
  const [name, Screen] = useScreen() as [string, ComponentType];
  return (
    <div className="shell">
      <Sidebar current={name} />
      <main key={name}>
        <Screen />
      </main>
    </div>
  );
}

function Sidebar({ current }: { current: string }) {
  const { status } = useWallet();
  const { node } = status;
  return (
    <nav aria-label="Wallet" className="side">
      <div className="name">
        <Mark />
        <span>Scarecrow</span>
      </div>
      <span className="network">Test network</span>
      <div className="screens">
        {SCREENS.map(([name]) => (
          <a
            key={name}
            href={`#${name.toLowerCase()}`}
            aria-current={name === current ? "page" : undefined}
          >
            {name}
          </a>
        ))}
      </div>
      <div className="side-foot">
        <span className={node.state === "synced" ? "state is-good" : "state"}>
          {stateOf(node)}
        </span>
        {(node.state === "synced" || node.state === "syncing") && (
          <span>
            Height {count(node.height)}, {many(node.peers, "peer")}
          </span>
        )}
        <ThemeButton />
      </div>
    </nav>
  );
}

export function ThemeButton() {
  const { view, change } = useWallet();
  const other = view.settings.theme === "dark" ? "light" : "dark";
  return (
    <button type="button" className="theme" onClick={() => change({ theme: other })}>
      {other === "light" ? "Light theme" : "Dark theme"}
    </button>
  );
}

/** The question when the window is closed. Stopping is the default. */
function Closing() {
  const [asked, setAsked] = useState<{ tray: boolean }>();
  const [remember, setRemember] = useState(false);
  const { status } = useWallet();
  useEffect(() => {
    const heard = onClosing((tray) => setAsked({ tray }));
    return () => {
      heard.then((stop) => stop());
    };
  }, []);
  if (!asked) return null;
  const answer = (what: "stop" | "keep" | "stay") => {
    setAsked(undefined);
    setRemember(false);
    native.answerClosing(what, remember && what !== "stay");
  };
  const running = status.mining.running ? "node and miner" : "node";
  return (
    <Dialog title={`Stop the ${running} too?`} onClose={() => answer("stay")}>
      <p>
        {asked.tray
          ? `The ${running} can go on without the window. The icon in the system tray brings it back, and so does starting Scarecrow again.`
          : `This desktop has no system tray, so the ${running} cannot go on without the window.`}
      </p>
      {asked.tray && (
        <label className="check">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
          />
          <span>Do the same the next time. You can change it under Settings.</span>
        </label>
      )}
      <div className="buttons">
        <button type="button" className="main" onClick={() => answer("stop")}>
          Stop and close
        </button>
        {asked.tray && (
          <button type="button" onClick={() => answer("keep")}>
            Keep running
          </button>
        )}
        <button type="button" onClick={() => answer("stay")}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
